/**
 * uisp_payment - Unified Payment Operations Tool
 *
 * Consolidates: create_payment, get_payments, get_payment_methods, apply_credit
 *
 * Actions:
 * - create: Create a new payment for a client
 * - list: Get payment history for a client
 * - get_methods: Get available payment methods
 */

import { z } from 'zod';
import { BaseTool, ToolMetadata } from '../base-tool.js';
import { crmClient } from '../../utils/api-client.js';
import { Payment } from '../../types/index.js';
import { coerceBool } from '../../utils/zodCoerce.js';

const inputSchema = z.object({
  action: z.enum(['create', 'list', 'get_methods']).describe('Operation to perform'),

  // Client ID (required for create/list)
  clientId: z.coerce.number().optional()
    .describe('Client ID'),

  // Create payment params
  amount: z.coerce.number().positive().optional().describe('Payment amount'),
  method: z.string().optional().default('cash').describe('Payment method: cash, transfer, card, other'),
  note: z.string().optional().describe('Payment note'),
  invoiceIds: z.preprocess((val) => {
    if (typeof val === 'string') {
      try { return JSON.parse(val); } catch { return []; }
    }
    return val;
  }, z.array(z.number()).optional()).describe('Invoice IDs to apply payment to'),
  sendReceipt: coerceBool.optional().default(true).describe('Send receipt email'),
  applyAutomatically: coerceBool.optional().default(true).describe('Auto-apply to oldest invoices'),

  // List params
  limit: z.coerce.number().min(1).max(100).optional().default(20).describe('Max results'),
  startDate: z.string().optional().describe('Start date filter (ISO)'),
  endDate: z.string().optional().describe('End date filter (ISO)'),

  // Output format
  format: z.enum(['json', 'markdown', 'concise']).default('json'),
});

type Input = z.infer<typeof inputSchema>;

interface PaymentMethod {
  id: number;
  name: string;
  isActive: boolean;
}

interface Output {
  success: boolean;
  action: string;
  // For create
  payment?: Payment;
  // For list
  payments?: Payment[];
  total?: number;
  // For get_methods
  methods?: PaymentMethod[];
  // Error
  error?: {
    message: string;
    code: string;
  };
}

export class PaymentTool extends BaseTool<Input, Output> {
  metadata: ToolMetadata = {
    name: 'uisp_payment',
    description: `Payment operations: create payments, list history, or get payment methods.

ACTIONS:
- create: Create a new payment (requires clientId, amount)
- list: Get payment history for a client
- get_methods: Get available payment methods

EXAMPLES:
- Create payment: { action: "create", clientId: 123, amount: 5000, method: "transfer" }
- List payments: { action: "list", clientId: 123, limit: 10 }
- Get methods: { action: "get_methods" }`,
    category: 'crm',
  };

  inputSchema = inputSchema;

  protected async run(params: Input): Promise<Output> {
    try {
      switch (params.action) {
        case 'create':
          return await this.handleCreate(params);
        case 'list':
          return await this.handleList(params);
        case 'get_methods':
          return await this.handleGetMethods(params);
        default:
          throw new Error(`Unknown action: ${params.action}`);
      }
    } catch (error: any) {
      return {
        success: false,
        action: params.action,
        error: {
          message: error.message || 'Operation failed',
          code: error.code || 'PAYMENT_ERROR',
        },
      };
    }
  }

  private async handleCreate(params: Input): Promise<Output> {
    if (!params.clientId) {
      throw new Error('clientId is required for create action');
    }
    if (!params.amount) {
      throw new Error('amount is required for create action');
    }

    // Map method string to UISP method ID
    const methodMap: Record<string, number> = {
      'cash': 1,
      'transfer': 2,
      'card': 3,
      'check': 4,
      'other': 99,
    };

    const methodId = methodMap[params.method || 'cash'] || 99;

    const paymentData = {
      clientId: params.clientId,
      amount: params.amount,
      method: methodId,
      note: params.note || '',
      sendReceipt: params.sendReceipt ?? true,
      applyToInvoicesAutomatically: params.applyAutomatically ?? true,
    };

    // If specific invoices provided, apply to them
    if (params.invoiceIds && params.invoiceIds.length > 0) {
      (paymentData as any).invoiceIds = params.invoiceIds;
      (paymentData as any).applyToInvoicesAutomatically = false;
    }

    const payment = await crmClient.post<Payment>('/payments', paymentData);

    return {
      success: true,
      action: 'create',
      payment,
    };
  }

  private async handleList(params: Input): Promise<Output> {
    if (!params.clientId) {
      throw new Error('clientId is required for list action');
    }

    const queryParams: any = {
      clientId: params.clientId,
      limit: params.limit || 20,
    };

    if (params.startDate) {
      queryParams.createdDateFrom = params.startDate;
    }
    if (params.endDate) {
      queryParams.createdDateTo = params.endDate;
    }

    const payments = await crmClient.get<Payment[]>('/payments', queryParams);

    return {
      success: true,
      action: 'list',
      payments,
      total: payments.length,
    };
  }

  private async handleGetMethods(params: Input): Promise<Output> {
    const methods = await crmClient.get<PaymentMethod[]>('/payment-methods');

    // Filter to active methods only
    const activeMethods = methods.filter(m => m.isActive);

    return {
      success: true,
      action: 'get_methods',
      methods: activeMethods,
    };
  }
}
