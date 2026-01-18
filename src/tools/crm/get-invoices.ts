import { z } from 'zod';
import { BaseTool, ToolMetadata } from '../base-tool';
import { crmClient } from '../../utils/api-client';
import { Invoice } from '../../types';

const inputSchema = z.object({
  clientId: z.number().positive().optional(),
  status: z.enum(['draft', 'unpaid', 'partially_paid', 'overdue', 'paid', 'void', 'all']).default('all'),
  startDate: z.string().optional(),
  endDate: z.string().optional(),
  limit: z.number().min(1).max(100).default(50),
  offset: z.number().min(0).default(0),
});

type Input = z.infer<typeof inputSchema>;

interface Output {
  success: boolean;
  invoices?: Invoice[];
  total?: number;
  totalAmount?: number;
  error?: {
    message: string;
    code: string;
  };
}

export class GetInvoicesTool extends BaseTool<Input, Output> {
  metadata: ToolMetadata = {
    name: 'uisp_get_invoices',
    description: 'Get client invoices with various filters',
    category: 'crm',
  };

  inputSchema = inputSchema;

  private getStatusIds(status: string): number[] {
    const statusMap: Record<string, number[]> = {
      draft: [0],
      unpaid: [1],
      partially_paid: [2],
      overdue: [3],
      paid: [4],
      void: [5],
      all: [0, 1, 2, 3, 4, 5],
    };
    return statusMap[status] || [];
  }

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
      if (params.status !== 'all') {
        queryParams.statuses = this.getStatusIds(params.status);
      }
      if (params.startDate) {
        queryParams.createdDateFrom = params.startDate;
      }
      if (params.endDate) {
        queryParams.createdDateTo = params.endDate;
      }

      // Get invoices
      const invoices = await crmClient.get<Invoice[]>('/invoices', queryParams);

      // Calculate total amount
      const totalAmount = invoices.reduce((sum, invoice) => sum + invoice.total, 0);

      return {
        success: true,
        invoices,
        total: invoices.length,
        totalAmount,
      };
    } catch (error: any) {
      return {
        success: false,
        error: {
          message: error.message || 'Failed to get invoices',
          code: error.code || 'GET_INVOICES_ERROR',
        },
      };
    }
  }
}