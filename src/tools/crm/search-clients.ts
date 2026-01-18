import { z } from 'zod';
import { BaseTool, ToolMetadata } from '../base-tool';
import { crmClient } from '../../utils/api-client';
import { Client, ClientSearchParams, Service } from '../../types';

const inputSchema = z.object({
  phone: z.string().optional(),
  email: z.string().email().optional(),
  userIdent: z.string().optional(),
  query: z.string().optional(),
  limit: z.union([z.string(), z.number()]).transform((val) => typeof val === 'string' ? parseInt(val, 10) : val).pipe(z.number().min(1).max(100)).default(10),
  offset: z.union([z.string(), z.number()]).transform((val) => typeof val === 'string' ? parseInt(val, 10) : val).pipe(z.number().min(0)).default(0),
  includeServiceStatus: z.boolean().default(true),
});

type Input = z.infer<typeof inputSchema>;

interface ClientWithRealStatus extends Client {
  realIsActive?: boolean;
  activeServiceCount?: number;
  totalServiceCount?: number;
}

interface Output {
  success: boolean;
  clients?: ClientWithRealStatus[];
  total?: number;
  error?: {
    message: string;
    code: string;
  };
}

export class SearchClientsTool extends BaseTool<Input, Output> {
  metadata: ToolMetadata = {
    name: 'uisp_search_clients',
    description: 'Search for clients by phone, email, userIdent, or general query. Now includes real active status based on services.',
    category: 'crm',
  };

  inputSchema = inputSchema;

  /**
   * Get real active status for a client based on their services
   */
  private async getRealActiveStatus(clientId: number): Promise<{
    realIsActive: boolean;
    activeServiceCount: number;
    totalServiceCount: number;
  }> {
    try {
      // Get all services from the bulk endpoint
      const allServices = await crmClient.get<Service[]>('/clients/services');
      
      // Filter services for this client
      const clientServices = allServices.filter(service => service.clientId === clientId);
      
      // Count active services (status = 1 and activeTo is null)
      const activeServices = clientServices.filter(service => 
        service.status === 1 && !service.activeTo
      );

      return {
        realIsActive: activeServices.length > 0,
        activeServiceCount: activeServices.length,
        totalServiceCount: clientServices.length,
      };
    } catch (error) {
      // If we can't get services, fall back to the original isActive field
      console.warn(`Could not fetch services for client ${clientId}:`, error);
      return {
        realIsActive: false,
        activeServiceCount: 0,
        totalServiceCount: 0,
      };
    }
  }

  protected async run(params: Input): Promise<Output> {
    try {
      // Build search parameters
      const searchParams: ClientSearchParams = {
        limit: params.limit,
        offset: params.offset,
      };

      // Add search criteria
      if (params.phone) {
        searchParams.phone = params.phone;
      }
      if (params.email) {
        searchParams.email = params.email;
      }
      if (params.userIdent) {
        searchParams.userIdent = params.userIdent;
      }
      if (params.query) {
        searchParams.query = params.query;
      }

      // Perform search
      const clients = await crmClient.get<Client[]>('/clients', searchParams);

      // If includeServiceStatus is true, get real active status for each client
      let enrichedClients: ClientWithRealStatus[] = clients;
      
      if (params.includeServiceStatus) {
        // Get all services once to avoid multiple API calls
        const allServices = await crmClient.get<Service[]>('/clients/services');
        
        enrichedClients = clients.map(client => {
          // Filter services for this client
          const clientServices = allServices.filter(service => service.clientId === client.id);
          
          // Count active services (status = 1 and activeTo is null)
          const activeServices = clientServices.filter(service => 
            service.status === 1 && !service.activeTo
          );

          return {
            ...client,
            realIsActive: activeServices.length > 0,
            activeServiceCount: activeServices.length,
            totalServiceCount: clientServices.length,
          };
        });
      }

      return {
        success: true,
        clients: enrichedClients,
        total: enrichedClients.length,
      };
    } catch (error: any) {
      return {
        success: false,
        error: {
          message: error.message || 'Failed to search clients',
          code: error.code || 'SEARCH_ERROR',
        },
      };
    }
  }
}