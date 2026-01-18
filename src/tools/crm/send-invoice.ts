import { z } from 'zod';
import { BaseTool, ToolMetadata } from '../base-tool';
import { crmClient } from '../../utils/api-client';

const inputSchema = z.object({
  invoiceId: z.number().positive(),
  to: z.array(z.string().email()).optional(),
  subject: z.string().optional(),
  body: z.string().optional(),
});

type Input = z.infer<typeof inputSchema>;

interface Output {
  success: boolean;
  message?: string;
  error?: {
    message: string;
    code: string;
  };
}

export class SendInvoiceTool extends BaseTool<Input, Output> {
  metadata: ToolMetadata = {
    name: 'uisp_send_invoice',
    description: 'Send an invoice to client via email',
    category: 'crm',
  };

  inputSchema = inputSchema;

  protected async run(params: Input): Promise<Output> {
    try {
      // Prepare email data
      const emailData: any = {};
      if (params.to && params.to.length > 0) {
        emailData.to = params.to;
      }
      if (params.subject) {
        emailData.subject = params.subject;
      }
      if (params.body) {
        emailData.body = params.body;
      }

      // Send invoice
      await crmClient.patch(`/invoices/${params.invoiceId}/send`, emailData);

      return {
        success: true,
        message: `Invoice ${params.invoiceId} sent successfully`,
      };
    } catch (error: any) {
      if (error.code === 'CRM_404') {
        return {
          success: false,
          error: {
            message: `Invoice with ID ${params.invoiceId} not found`,
            code: 'INVOICE_NOT_FOUND',
          },
        };
      }

      if (error.code === 'CRM_422') {
        return {
          success: false,
          error: {
            message: 'Invalid email data: ' + (error.details?.message || 'Check email addresses'),
            code: 'VALIDATION_ERROR',
          },
        };
      }

      return {
        success: false,
        error: {
          message: error.message || 'Failed to send invoice',
          code: error.code || 'SEND_INVOICE_ERROR',
        },
      };
    }
  }
}