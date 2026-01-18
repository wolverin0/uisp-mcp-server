import { z } from 'zod';
import { BaseTool, ToolMetadata } from '../base-tool';
import { crmClient } from '../../utils/api-client';
import { Service } from '../../types';

const inputSchema = z.object({
  clientId: z.union([z.string(), z.number()]).transform((val) => typeof val === 'string' ? parseInt(val, 10) : val).pipe(z.number().positive()),
  status: z.enum(['active', 'ended', 'suspended', 'all']).default('active'),
});

type Input = z.infer<typeof inputSchema>;

interface Output {
  success: boolean;
  services?: Service[];
  total?: number;
  error?: {
    message: string;
    code: string;
  };
}

export class GetClientServicesTool extends BaseTool<Input, Output> {
  metadata: ToolMetadata = {
    name: 'uisp_get_client_services',
    description: 'Get all services for a specific client',
    category: 'crm',
  };

  inputSchema = inputSchema;

  protected async run(params: Input): Promise<Output> {
    try {
      // Get all services from the bulk endpoint and filter by client
      const allServices = await crmClient.get<Service[]>('/clients/services');
      const clientServices = allServices.filter(service => service.clientId === params.clientId);

      // Filter by status if needed
      let filteredServices = clientServices;
      if (params.status !== 'all') {
        const statusMap = {
          active: 1,
          ended: 2,
          suspended: 3,
        };
        const statusValue = statusMap[params.status as keyof typeof statusMap];
        
        // For active status, also check that activeTo is null
        if (params.status === 'active') {
          filteredServices = clientServices.filter(service => 
            service.status === statusValue && !service.activeTo
          );
        } else {
          filteredServices = clientServices.filter(service => service.status === statusValue);
        }
      }

      return {
        success: true,
        services: filteredServices,
        total: filteredServices.length,
      };
    } catch (error: any) {
      return {
        success: false,
        error: {
          message: error.message || 'Failed to get client services',
          code: error.code || 'GET_SERVICES_ERROR',
        },
      };
    }
  }
}