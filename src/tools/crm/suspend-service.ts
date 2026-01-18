import { z } from 'zod';
import { BaseTool, ToolMetadata } from '../base-tool';
import { crmClient } from '../../utils/api-client';

const inputSchema = z.object({
  clientId: z.number().positive(),
  serviceId: z.number().positive().optional(),
  reason: z.string().optional(),
  suspendAllServices: z.boolean().default(false),
});

type Input = z.infer<typeof inputSchema>;

interface Output {
  success: boolean;
  message?: string;
  suspendedServices?: number[];
  error?: {
    message: string;
    code: string;
  };
}

export class SuspendServiceTool extends BaseTool<Input, Output> {
  metadata: ToolMetadata = {
    name: 'uisp_suspend_service',
    description: 'Suspend client service(s)',
    category: 'crm',
  };

  inputSchema = inputSchema;

  protected async run(params: Input): Promise<Output> {
    try {
      const suspendedServices: number[] = [];

      if (params.suspendAllServices || !params.serviceId) {
        // Get all active services for the client
        const services = await crmClient.get<any[]>(`/clients/${params.clientId}/services`, {
          statuses: [1], // Active services only
        });

        // Suspend each service
        for (const service of services) {
          try {
            await crmClient.patch(`/clients/services/${service.id}/suspend`, {
              reason: params.reason || 'Suspended via API',
            });
            suspendedServices.push(service.id);
          } catch (error) {
            console.error(`Failed to suspend service ${service.id}:`, error);
          }
        }
      } else {
        // Suspend specific service
        await crmClient.patch(`/clients/services/${params.serviceId}/suspend`, {
          reason: params.reason || 'Suspended via API',
        });
        suspendedServices.push(params.serviceId);
      }

      return {
        success: true,
        message: `Successfully suspended ${suspendedServices.length} service(s)`,
        suspendedServices,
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
          message: error.message || 'Failed to suspend service',
          code: error.code || 'SUSPEND_SERVICE_ERROR',
        },
      };
    }
  }
}