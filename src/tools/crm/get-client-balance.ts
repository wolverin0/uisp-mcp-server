import { z } from 'zod';
import { BaseTool, ToolMetadata } from '../base-tool';
import { crmClient } from '../../utils/api-client';
import { Client } from '../../types';

const inputSchema = z.object({
  clientId: z.number().positive(),
});

type Input = z.infer<typeof inputSchema>;

interface Output {
  success: boolean;
  balance?: {
    accountBalance: number;
    accountCredit: number;
    accountOutstanding: number;
    currency: string;
    hasOverdueInvoices?: boolean;
  };
  error?: {
    message: string;
    code: string;
  };
}

export class GetClientBalanceTool extends BaseTool<Input, Output> {
  metadata: ToolMetadata = {
    name: 'uisp_get_client_balance',
    description: 'Get client account balance and credit information',
    category: 'crm',
  };

  inputSchema = inputSchema;

  protected async run(params: Input): Promise<Output> {
    try {
      // Get client details which includes balance information
      const client = await crmClient.get<Client>(`/clients/${params.clientId}`);

      // Get invoices to check for overdue
      const invoices = await crmClient.get<any[]>(`/clients/${params.clientId}/invoices`, {
        statuses: [1, 2, 3], // Unpaid, Partially paid, Overdue
      });

      const hasOverdueInvoices = invoices.some(invoice => invoice.status === 3);

      return {
        success: true,
        balance: {
          accountBalance: client.accountBalance,
          accountCredit: client.accountCredit,
          accountOutstanding: client.accountOutstanding,
          currency: client.currencyCode,
          hasOverdueInvoices,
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

      return {
        success: false,
        error: {
          message: error.message || 'Failed to get client balance',
          code: error.code || 'GET_BALANCE_ERROR',
        },
      };
    }
  }
}