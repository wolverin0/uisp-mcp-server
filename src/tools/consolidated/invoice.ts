/**
 * uisp_invoice - Unified Invoice Operations Tool
 *
 * Consolidates: get_invoices, send_invoice, generate_invoice_pdf
 *
 * Actions:
 * - list: Get invoices for a client
 * - send: Send invoice email to client
 * - generate_pdf: Generate invoice PDF
 */

import { z } from 'zod';
import { BaseTool, ToolMetadata } from '../base-tool.js';
import { crmClient } from '../../utils/api-client.js';
import { Invoice } from '../../types/index.js';
import { coerceBool } from '../../utils/zodCoerce.js';

const inputSchema = z.object({
  action: z.enum(['list', 'send', 'generate_pdf']).describe('Operation to perform'),

  // Client ID (for list)
  clientId: z.coerce.number().optional()
    .describe('Client ID for listing invoices'),

  // Invoice ID (for send/generate_pdf)
  invoiceId: z.coerce.number().optional()
    .describe('Invoice ID for send/generate_pdf'),

  // List filters
  statuses: z.preprocess((val) => {
    if (typeof val === 'string') {
      try { return JSON.parse(val); } catch { return val.split(',').map(s => s.trim()); }
    }
    return val;
  }, z.array(z.enum(['unpaid', 'partially_paid', 'overdue', 'paid', 'void', 'all'])).optional())
    .describe('Filter by status: unpaid, partially_paid, overdue, paid, void, all'),
  limit: z.coerce.number().min(1).max(100).optional().default(20),
  startDate: z.string().optional().describe('Start date filter (ISO)'),
  endDate: z.string().optional().describe('End date filter (ISO)'),

  // PDF options
  language: z.enum(['en', 'es']).optional().default('es').describe('PDF language'),
  includePayments: coerceBool.optional().default(true),

  // Output format
  format: z.enum(['json', 'markdown', 'concise']).default('json'),
});

type Input = z.infer<typeof inputSchema>;

interface EnrichedInvoice extends Invoice {
  statusName?: string;
  isPastDue?: boolean;
  daysOverdue?: number;
}

interface Output {
  success: boolean;
  action: string;
  // For list
  invoices?: EnrichedInvoice[];
  total?: number;
  summary?: {
    totalUnpaid: number;
    totalOverdue: number;
    countUnpaid: number;
    countOverdue: number;
  };
  // For send
  sent?: boolean;
  // For generate_pdf
  pdf?: {
    url?: string;
    base64?: string;
    filename?: string;
  };
  // Error
  error?: {
    message: string;
    code: string;
  };
}

export class InvoiceTool extends BaseTool<Input, Output> {
  metadata: ToolMetadata = {
    name: 'uisp_invoice',
    description: `Invoice operations: list invoices, send to client, or generate PDF.

ACTIONS:
- list: Get invoices for a client with optional status filter
- send: Send invoice email to client
- generate_pdf: Generate downloadable PDF

STATUSES:
- unpaid (1), partially_paid (2), overdue (3), paid (4), void (5)

EXAMPLES:
- List unpaid: { action: "list", clientId: 123, statuses: ["unpaid", "overdue"] }
- Send invoice: { action: "send", invoiceId: 456 }
- Generate PDF: { action: "generate_pdf", invoiceId: 456, language: "es" }`,
    category: 'crm',
  };

  inputSchema = inputSchema;

  protected async run(params: Input): Promise<Output> {
    try {
      switch (params.action) {
        case 'list':
          return await this.handleList(params);
        case 'send':
          return await this.handleSend(params);
        case 'generate_pdf':
          return await this.handleGeneratePdf(params);
        default:
          throw new Error(`Unknown action: ${params.action}`);
      }
    } catch (error: any) {
      return {
        success: false,
        action: params.action,
        error: {
          message: error.message || 'Operation failed',
          code: error.code || 'INVOICE_ERROR',
        },
      };
    }
  }

  private async handleList(params: Input): Promise<Output> {
    if (!params.clientId) {
      throw new Error('clientId is required for list action');
    }

    // Map status names to UISP status codes
    const statusMap: Record<string, number> = {
      'unpaid': 1,
      'partially_paid': 2,
      'overdue': 3,
      'paid': 4,
      'void': 5,
    };

    const queryParams: any = {
      limit: params.limit || 20,
    };

    // Build status filter
    if (params.statuses && !params.statuses.includes('all')) {
      queryParams.statuses = params.statuses
        .map(s => statusMap[s])
        .filter(s => s !== undefined);
    }

    if (params.startDate) {
      queryParams.createdDateFrom = params.startDate;
    }
    if (params.endDate) {
      queryParams.createdDateTo = params.endDate;
    }

    // Add clientId to query params instead of URL path
    queryParams.clientId = params.clientId;

    const invoices = await crmClient.get<Invoice[]>(
      '/invoices',
      queryParams
    );

    // Enrich invoices
    const statusNames: Record<number, string> = {
      1: 'unpaid',
      2: 'partially_paid',
      3: 'overdue',
      4: 'paid',
      5: 'void',
    };

    const now = new Date();
    const enrichedInvoices: EnrichedInvoice[] = invoices.map(inv => {
      const dueDate = new Date(inv.dueDate);
      const isPastDue = dueDate < now && inv.status !== 4;
      const daysOverdue = isPastDue ? Math.floor((now.getTime() - dueDate.getTime()) / (1000 * 60 * 60 * 24)) : 0;

      return {
        ...inv,
        statusName: statusNames[inv.status] || 'unknown',
        isPastDue,
        daysOverdue,
      };
    });

    // Calculate summary
    const unpaid = enrichedInvoices.filter(i => i.status === 1 || i.status === 2);
    const overdue = enrichedInvoices.filter(i => i.status === 3 || i.isPastDue);

    return {
      success: true,
      action: 'list',
      invoices: enrichedInvoices,
      total: enrichedInvoices.length,
      summary: {
        totalUnpaid: unpaid.reduce((sum, i) => sum + i.total, 0),
        totalOverdue: overdue.reduce((sum, i) => sum + i.total, 0),
        countUnpaid: unpaid.length,
        countOverdue: overdue.length,
      },
    };
  }

  private async handleSend(params: Input): Promise<Output> {
    if (!params.invoiceId) {
      throw new Error('invoiceId is required for send action');
    }

    await crmClient.post(`/invoices/${params.invoiceId}/send`, {});

    return {
      success: true,
      action: 'send',
      sent: true,
    };
  }

  private async handleGeneratePdf(params: Input): Promise<Output> {
    if (!params.invoiceId) {
      throw new Error('invoiceId is required for generate_pdf action');
    }

    // Get PDF from UISP
    const pdfResponse = await crmClient.get<any>(`/invoices/${params.invoiceId}/pdf`, {
      language: params.language || 'es',
      includePayments: params.includePayments ?? true,
    });

    return {
      success: true,
      action: 'generate_pdf',
      pdf: {
        url: pdfResponse.url,
        base64: pdfResponse.base64,
        filename: `invoice-${params.invoiceId}.pdf`,
      },
    };
  }
}
