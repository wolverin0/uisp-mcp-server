import { z } from 'zod';
import { BaseTool, ToolMetadata } from '../base-tool';
import { crmClient } from '../../utils/api-client';
import { Client, Service } from '../../types';

const inputSchema = z.object({
  clientId: z.number().positive(),
  includeServices: z.boolean().default(false),
});

type Input = z.infer<typeof inputSchema>;

interface Output {
  success: boolean;
  client?: Client & {
    services?: Service[];
  };
  error?: {
    message: string;
    code: string;
  };
}

export class GetClientTool extends BaseTool<Input, Output> {
  metadata: ToolMetadata = {
    name: 'uisp_get_client',
    description: 'Get detailed information about a specific client by ID',
    category: 'crm',
  };

  inputSchema = inputSchema;

  protected async run(params: Input): Promise<Output> {
    try {
      // Get client details
      const client = await crmClient.get<Client>(`/clients/${params.clientId}`);

      // Optionally fetch services
      if (params.includeServices) {
        const services = await crmClient.get<Service[]>(`/clients/${params.clientId}/services`);
        return {
          success: true,
          client: {
            ...client,
            services,
          },
        };
      }

      return {
        success: true,
        client,
      };
    } catch (error: any) {
      // Handle 404 specifically
      if (error.code === 'CRM_404') {
        return {
          success: false,
          error: {
            message: `Client with ID ${params.clientId} not found`,
            code: 'CLIENT_NOT_FOUND',
          },
        };
      }

      return {
        success: false,
        error: {
          message: error.message || 'Failed to get client',
          code: error.code || 'GET_CLIENT_ERROR',
        },
      };
    }
  }
}