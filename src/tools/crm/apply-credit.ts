import { z } from 'zod';
import { BaseTool, ToolMetadata } from '../base-tool';
import { crmClient } from '../../utils/api-client';

const inputSchema = z.object({
  clientId: z.string(),
  amount: z.number().positive(),
  description: z.string(),
  invoiceId: z.string().optional(), // Apply to specific invoice
  type: z.enum(['credit', 'discount', 'adjustment']).default('credit'),
  expiresAt: z.string().optional(), // ISO date for credit expiration
});

type Input = z.infer<typeof inputSchema>;

interface Credit {
  id: string;
  clientId: string;
  amount: number;
  remainingAmount: number;
  description: string;
  type: 'credit' | 'discount' | 'adjustment';
  status: 'active' | 'used' | 'expired';
  appliedTo: Array<{
    invoiceId: string;
    invoiceNumber: string;
    amount: number;
    appliedAt: string;
  }>;
  createdAt: string;
  expiresAt?: string;
  createdBy: string;
}

interface Output {
  success: boolean;
  credit?: Credit;
  newBalance?: number;
  error?: {
    message: string;
    code: string;
  };
}

export class ApplyCreditTool extends BaseTool<Input, Output> {
  metadata: ToolMetadata = {
    name: 'uisp_apply_credit',
    description: 'Apply credit, discount, or adjustment to client account',
    category: 'crm',
  };

  inputSchema = inputSchema;

  protected async run(params: Input): Promise<Output> {
    try {
      // Get current client balance
      const client = await crmClient.get<any>(`/clients/${params.clientId}`);
      const currentBalance = client.accountOutstanding || 0;

      // Prepare credit data
      const creditData: any = {
        clientId: params.clientId,
        amount: params.amount,
        description: params.description,
        type: params.type,
      };

      if (params.invoiceId) {
        creditData.invoiceId = params.invoiceId;
      }
      if (params.expiresAt) {
        creditData.expiresAt = params.expiresAt;
      }

      // Create credit
      const credit = await crmClient.post<Credit>('/credits', creditData);

      // If invoice was specified, apply credit immediately
      if (params.invoiceId) {
        await crmClient.post(`/credits/${credit.id}/apply`, {
          invoiceId: params.invoiceId,
          amount: params.amount,
        });
      }

      // Get updated balance
      const updatedClient = await crmClient.get<any>(`/clients/${params.clientId}`);
      const newBalance = updatedClient.accountOutstanding || 0;

      return {
        success: true,
        credit,
        newBalance,
      };
    } catch (error: any) {
      if (error.code === 'CRM_404') {
        return {
          success: false,
          error: {
            message: params.invoiceId 
              ? `Client or invoice not found`
              : `Client with ID ${params.clientId} not found`,
            code: 'NOT_FOUND',
          },
        };
      }

      if (error.code === 'CRM_400') {
        return {
          success: false,
          error: {
            message: 'Invalid credit amount or parameters',
            code: 'INVALID_CREDIT',
          },
        };
      }

      return {
        success: false,
        error: {
          message: error.message || 'Failed to apply credit',
          code: error.code || 'APPLY_CREDIT_ERROR',
        },
      };
    }
  }
}