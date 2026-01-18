import { z } from 'zod';
import { BaseTool } from '../base-tool.js';
import { ToolMetadata } from '../../types/index.js';
import { apiClient } from '../../utils/api-client.js';
import { logger } from '../../utils/logger.js';

export const batchPaymentsSchema = z.object({
  payments: z.array(z.object({
    clientId: z.string().describe('Client ID'),
    amount: z.number().positive().describe('Payment amount'),
    method: z.string().describe('Payment method'),
    note: z.string().optional().describe('Payment note'),
    invoiceIds: z.array(z.string()).optional().describe('Invoice IDs to apply payment to'),
  })).min(1).max(100).describe('Array of payments to create (max 100)'),
  stopOnError: z.boolean().default(false).describe('Stop processing on first error'),
});

type BatchPaymentsInput = z.infer<typeof batchPaymentsSchema>;

interface PaymentResult {
  clientId: string;
  success: boolean;
  payment?: any;
  error?: string;
}

export class BatchPaymentsTool extends BaseTool<BatchPaymentsInput> {
  metadata: ToolMetadata = {
    name: 'uisp_batch_create_payments',
    description: 'Create multiple payments in batch with automatic invoice application',
  };

  inputSchema = batchPaymentsSchema;

  protected async run(params: BatchPaymentsInput): Promise<any> {
    logger.info('Processing batch payments', { count: params.payments.length });
    
    const results: PaymentResult[] = [];
    let processed = 0;
    let successful = 0;
    let failed = 0;

    for (const paymentData of params.payments) {
      try {
        // Create the payment
        const payment = await apiClient.request('POST', '/payments', {
          clientId: paymentData.clientId,
          amount: paymentData.amount,
          method: paymentData.method,
          note: paymentData.note,
          currencyCode: 'ARS',
        });

        // Apply to invoices if specified
        if (paymentData.invoiceIds && paymentData.invoiceIds.length > 0) {
          for (const invoiceId of paymentData.invoiceIds) {
            try {
              await apiClient.request('POST', `/payments/${payment.id}/invoices/${invoiceId}`);
            } catch (error) {
              logger.warn(`Failed to apply payment to invoice ${invoiceId}`, error);
            }
          }
        }

        results.push({
          clientId: paymentData.clientId,
          success: true,
          payment: {
            id: payment.id,
            amount: payment.amount,
            method: payment.method,
            createdDate: payment.createdDate,
          },
        });
        
        successful++;
      } catch (error: any) {
        logger.error(`Failed to create payment for client ${paymentData.clientId}`, error);
        
        results.push({
          clientId: paymentData.clientId,
          success: false,
          error: error.message,
        });
        
        failed++;
        
        if (params.stopOnError) {
          logger.info('Stopping batch processing due to error');
          break;
        }
      }
      
      processed++;
      
      // Add small delay to avoid overwhelming the API
      if (processed < params.payments.length) {
        await new Promise(resolve => setTimeout(resolve, 100));
      }
    }

    return {
      success: failed === 0,
      summary: {
        total: params.payments.length,
        processed,
        successful,
        failed,
      },
      results,
    };
  }
}