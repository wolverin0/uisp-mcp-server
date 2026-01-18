import { z } from 'zod';
import { BaseTool, ToolMetadata } from '../base-tool';
import { crmClient } from '../../utils/api-client';
import { Payment } from '../../types';

const inputSchema = z.object({
  clientId: z.number().positive(),
  amount: z.number().positive(),
  method: z.enum(['cash', 'check', 'bank_transfer', 'credit_card', 'paypal', 'other']).default('bank_transfer'),
  currency: z.string().default('ARS'),
  note: z.string().optional(),
  sendReceipt: z.boolean().default(false),
  applyToInvoicesAutomatically: z.boolean().default(true),
  invoiceIds: z.array(z.number()).optional(),
});

type Input = z.infer<typeof inputSchema>;

interface Output {
  success: boolean;
  payment?: Payment & {
    receiptUrl?: string;
  };
  error?: {
    message: string;
    code: string;
  };
}

export class CreatePaymentTool extends BaseTool<Input, Output> {
  metadata: ToolMetadata = {
    name: 'uisp_create_payment',
    description: 'Create a payment for a client with automatic invoice application',
    category: 'crm',
  };

  inputSchema = inputSchema;

  private getMethodId(method: string): number {
    const methodMap: Record<string, number> = {
      cash: 1,
      check: 2,
      bank_transfer: 3,
      credit_card: 4,
      paypal: 5,
      other: 6,
    };
    return methodMap[method] || 3;
  }

  protected async run(params: Input): Promise<Output> {
    try {
      // Prepare payment data
      const paymentData = {
        clientId: params.clientId,
        amount: params.amount,
        currencyCode: params.currency,
        method: this.getMethodId(params.method),
        note: params.note,
        applyToInvoicesAutomatically: params.applyToInvoicesAutomatically,
        invoiceIds: params.invoiceIds,
      };

      // Create payment
      const payment = await crmClient.post<Payment>('/payments', paymentData);

      // Send receipt if requested
      if (params.sendReceipt && payment.id) {
        try {
          await crmClient.patch(`/payments/${payment.id}/send-receipt`, {});
        } catch (error) {
          // Log but don't fail the payment creation
          console.error('Failed to send receipt:', error);
        }
      }

      // Get receipt URL
      const receiptUrl = payment.id 
        ? `${crmClient['client'].defaults.baseURL}/payments/${payment.id}/pdf`
        : undefined;

      return {
        success: true,
        payment: {
          ...payment,
          receiptUrl,
        },
      };
    } catch (error: any) {
      if (error.code === 'CRM_404') {
        return {
          success: false,
          error: {
            message: `Client with ID ${params.clientId} not found`,
            code: 'CLIENT_NOT_FOUND',
          },
        };
      }

      if (error.code === 'CRM_422') {
        return {
          success: false,
          error: {
            message: 'Validation error: ' + (error.details?.message || 'Invalid payment data'),
            code: 'VALIDATION_ERROR',
          },
        };
      }

      return {
        success: false,
        error: {
          message: error.message || 'Failed to create payment',
          code: error.code || 'CREATE_PAYMENT_ERROR',
        },
      };
    }
  }
}