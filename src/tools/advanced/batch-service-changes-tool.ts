import { z } from 'zod';
import { BaseTool } from '../base-tool.js';
import { ToolMetadata } from '../../types/index.js';
import { apiClient } from '../../utils/api-client.js';
import { logger } from '../../utils/logger.js';

export const batchServiceChangesSchema = z.object({
  changes: z.array(z.object({
    serviceId: z.string().describe('Service ID'),
    action: z.enum(['suspend', 'unsuspend', 'change_plan']).describe('Action to perform'),
    reason: z.string().optional().describe('Reason for suspension'),
    newServicePlanId: z.string().optional().describe('New service plan ID (for change_plan)'),
    effectiveDate: z.string().optional().describe('Effective date (ISO 8601)'),
  })).min(1).max(50).describe('Array of service changes (max 50)'),
  notifyClients: z.boolean().default(true).describe('Send notifications to clients'),
});

type BatchServiceChangesInput = z.infer<typeof batchServiceChangesSchema>;

interface ChangeResult {
  serviceId: string;
  action: string;
  success: boolean;
  previousStatus?: string;
  newStatus?: string;
  error?: string;
}

export class BatchServiceChangesTool extends BaseTool<BatchServiceChangesInput> {
  metadata: ToolMetadata = {
    name: 'uisp_batch_service_changes',
    description: 'Perform multiple service changes in batch (suspend, unsuspend, plan changes)',
  };

  inputSchema = batchServiceChangesSchema;

  protected async run(params: BatchServiceChangesInput): Promise<any> {
    logger.info('Processing batch service changes', { count: params.changes.length });
    
    const results: ChangeResult[] = [];
    let processed = 0;
    let successful = 0;
    let failed = 0;

    for (const change of params.changes) {
      try {
        let result: ChangeResult = {
          serviceId: change.serviceId,
          action: change.action,
          success: false,
        };

        // Get current service status
        const service = await apiClient.request('GET', `/clients/services/${change.serviceId}`);
        result.previousStatus = service.status;

        switch (change.action) {
          case 'suspend':
            await apiClient.request('PATCH', `/clients/services/${change.serviceId}/suspend`, {
              reason: change.reason || 'Batch suspension',
            });
            result.newStatus = 'suspended';
            break;

          case 'unsuspend':
            await apiClient.request('PATCH', `/clients/services/${change.serviceId}/suspend`, {
              suspend: false,
            });
            result.newStatus = 'active';
            break;

          case 'change_plan':
            if (!change.newServicePlanId) {
              throw new Error('newServicePlanId is required for plan changes');
            }
            
            await apiClient.request('PATCH', `/clients/services/${change.serviceId}`, {
              servicePlanId: change.newServicePlanId,
              invoicingStart: change.effectiveDate || new Date().toISOString(),
            });
            
            result.newStatus = 'active';
            break;
        }

        result.success = true;
        results.push(result);
        successful++;

        // Send notification if enabled
        if (params.notifyClients && service.clientId) {
          try {
            const message = this.getNotificationMessage(change.action, service);
            await apiClient.request('POST', `/clients/${service.clientId}/send-email`, {
              subject: 'Service Update',
              body: message,
            });
          } catch (error) {
            logger.warn(`Failed to send notification for service ${change.serviceId}`, error);
          }
        }

      } catch (error: any) {
        logger.error(`Failed to process service change for ${change.serviceId}`, error);
        
        results.push({
          serviceId: change.serviceId,
          action: change.action,
          success: false,
          error: error.message,
        });
        
        failed++;
      }
      
      processed++;
      
      // Add delay between operations
      if (processed < params.changes.length) {
        await new Promise(resolve => setTimeout(resolve, 200));
      }
    }

    return {
      success: failed === 0,
      summary: {
        total: params.changes.length,
        processed,
        successful,
        failed,
      },
      results,
    };
  }

  private getNotificationMessage(action: string, service: any): string {
    switch (action) {
      case 'suspend':
        return `Your service ${service.name} has been suspended. Please contact support for more information.`;
      case 'unsuspend':
        return `Your service ${service.name} has been reactivated. Thank you for your payment.`;
      case 'change_plan':
        return `Your service ${service.name} plan has been updated. The changes will take effect on your next billing cycle.`;
      default:
        return `Your service ${service.name} has been updated.`;
    }
  }
}