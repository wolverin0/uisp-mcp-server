import { z } from 'zod';
import { BaseTool, ToolMetadata } from '../base-tool';
import { crmClient } from '../../utils/api-client';

const inputSchema = z.object({}).optional();

type Input = z.infer<typeof inputSchema>;

interface PaymentMethod {
  id: number;
  name: string;
  type: string;
  isActive: boolean;
}

interface Output {
  success: boolean;
  paymentMethods?: PaymentMethod[];
  error?: {
    message: string;
    code: string;
  };
}

export class GetPaymentMethodsTool extends BaseTool<Input, Output> {
  metadata: ToolMetadata = {
    name: 'uisp_get_payment_methods',
    description: 'Get available payment methods configured in UISP',
    category: 'crm',
  };

  inputSchema = inputSchema;

  protected async run(_params: Input): Promise<Output> {
    try {
      // Get payment methods
      const methods = await crmClient.get<PaymentMethod[]>('/payment-methods');

      // Filter only active methods
      const activeMethods = methods.filter(method => method.isActive);

      return {
        success: true,
        paymentMethods: activeMethods,
      };
    } catch (error: any) {
      return {
        success: false,
        error: {
          message: error.message || 'Failed to get payment methods',
          code: error.code || 'GET_PAYMENT_METHODS_ERROR',
        },
      };
    }
  }
}