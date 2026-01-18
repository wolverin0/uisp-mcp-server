import { z } from 'zod';
import { BaseTool, ToolMetadata } from '../base-tool';
import { crmClient } from '../../utils/api-client';
import { Payment } from '../../types';

const inputSchema = z.object({
  clientId: z.number().positive().optional(),
  startDate: z.string().optional(), // ISO date string
  endDate: z.string().optional(),   // ISO date string
  limit: z.number().min(1).max(100).default(50),
  offset: z.number().min(0).default(0),
});

type Input = z.infer<typeof inputSchema>;

interface Output {
  success: boolean;
  payments?: Payment[];
  total?: number;
  error?: {
    message: string;
    code: string;
  };
}

export class GetPaymentsTool extends BaseTool<Input, Output> {
  metadata: ToolMetadata = {
    name: 'uisp_get_payments',
    description: 'Get payment history with optional filters',
    category: 'crm',
  };

  inputSchema = inputSchema;

  protected async run(params: Input): Promise<Output> {
    try {
      const queryParams: any = {
        limit: params.limit,
        offset: params.offset,
      };

      // Add filters
      if (params.clientId) {
        queryParams.clientId = params.clientId;
      }
      if (params.startDate) {
        queryParams.createdDateFrom = params.startDate;
      }
      if (params.endDate) {
        queryParams.createdDateTo = params.endDate;
      }

      // Get payments
      const payments = await crmClient.get<Payment[]>('/payments', queryParams);

      return {
        success: true,
        payments,
        total: payments.length,
      };
    } catch (error: any) {
      return {
        success: false,
        error: {
          message: error.message || 'Failed to get payments',
          code: error.code || 'GET_PAYMENTS_ERROR',
        },
      };
    }
  }
}