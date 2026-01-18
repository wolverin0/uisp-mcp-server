import { z } from 'zod';
import { BaseTool, ToolMetadata } from '../base-tool';
import { crmClient } from '../../utils/api-client';

const inputSchema = z.object({
  invoiceId: z.string(),
  format: z.enum(['pdf', 'html']).default('pdf'),
  includePayments: z.boolean().default(true),
  language: z.string().default('es'), // Spanish default for Argentina
});

type Input = z.infer<typeof inputSchema>;

interface InvoicePDF {
  id: string;
  invoiceId: string;
  invoiceNumber: string;
  filename: string;
  content: string; // Base64 encoded PDF
  size: number; // bytes
  generatedAt: string;
  url?: string; // Download URL if available
}

interface Output {
  success: boolean;
  pdf?: InvoicePDF;
  error?: {
    message: string;
    code: string;
  };
}

export class GenerateInvoicePDFTool extends BaseTool<Input, Output> {
  metadata: ToolMetadata = {
    name: 'uisp_generate_invoice_pdf',
    description: 'Generate PDF receipt for an invoice',
    category: 'crm',
  };

  inputSchema = inputSchema;

  protected async run(params: Input): Promise<Output> {
    try {
      // First get the invoice to verify it exists
      const invoice = await crmClient.get<any>(`/invoices/${params.invoiceId}`);
      
      // Generate PDF
      const pdfData = {
        format: params.format,
        includePayments: params.includePayments,
        language: params.language,
      };

      const response = await crmClient.post<{
        content?: string;
        url?: string;
        filename?: string;
      }>(`/invoices/${params.invoiceId}/pdf`, pdfData);

      // If URL is provided, download the PDF
      let content = response.content;
      if (!content && response.url) {
        // Download PDF from URL
        const pdfResponse = await crmClient.get(response.url, {}, {
          responseType: 'arraybuffer',
        });
        content = Buffer.from(pdfResponse).toString('base64');
      }

      if (!content) {
        return {
          success: false,
          error: {
            message: 'Failed to generate PDF content',
            code: 'PDF_GENERATION_FAILED',
          },
        };
      }

      const filename = response.filename || 
                      `invoice_${invoice.number}_${new Date().getTime()}.pdf`;

      return {
        success: true,
        pdf: {
          id: `pdf_${params.invoiceId}_${new Date().getTime()}`,
          invoiceId: params.invoiceId,
          invoiceNumber: invoice.number,
          filename,
          content,
          size: Buffer.from(content, 'base64').length,
          generatedAt: new Date().toISOString(),
          url: response.url,
        },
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

      return {
        success: false,
        error: {
          message: error.message || 'Failed to generate invoice PDF',
          code: error.code || 'GENERATE_PDF_ERROR',
        },
      };
    }
  }
}