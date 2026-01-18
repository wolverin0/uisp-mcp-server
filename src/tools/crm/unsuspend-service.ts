import { z } from 'zod';
import { BaseTool, ToolMetadata } from '../base-tool';
import { crmClient } from '../../utils/api-client';

const inputSchema = z.object({
  clientId: z.number().positive(),
  serviceId: z.number().positive().optional(),
  unsuspendAllServices: z.boolean().default(false),
});

type Input = z.infer<typeof inputSchema>;

interface Output {
  success: boolean;
  message?: string;
  unsuspendedServices?: number[];
  error?: {
    message: string;
    code: string;
  };
}

export class UnsuspendServiceTool extends BaseTool<Input, Output> {
  metadata: ToolMetadata = {
    name: 'uisp_unsuspend_service',
    description: 'Restore suspended client service(s)',
    category: 'crm',
  };

  inputSchema = inputSchema;

  protected async run(params: Input): Promise<Output> {
    try {
      const unsuspendedServices: number[] = [];

      if (params.unsuspendAllServices || !params.serviceId) {
        // Get all suspended services for the client
        const services = await crmClient.get<any[]>(`/clients/${params.clientId}/services`, {
          statuses: [3], // Suspended services only
        });

        // Unsuspend each service
        for (const service of services) {
          try {
            await crmClient.patch(`/clients/services/${service.id}/unsuspend`, {});
            unsuspendedServices.push(service.id);
          } catch (error) {
            console.error(`Failed to unsuspend service ${service.id}:`, error);
          }
        }
      } else {
        // Unsuspend specific service
        await crmClient.patch(`/clients/services/${params.serviceId}/unsuspend`, {});
        unsuspendedServices.push(params.serviceId);
      }

      return {
        success: true,
        message: `Successfully restored ${unsuspendedServices.length} service(s)`,
        unsuspendedServices,
      };
    } catch (error: any) {
      if (error.code === 'CRM_404') {
        return {
          success: false,
          error: {
            message: `Client or service not found`,
            code: 'NOT_FOUND',
          },
        };
      }

      return {
        success: false,
        error: {
          message: error.message || 'Failed to unsuspend service',
          code: error.code || 'UNSUSPEND_SERVICE_ERROR',
        },
      };
    }
  }
}