import { z } from 'zod';
import { BaseTool, ToolMetadata } from '../base-tool';
import { crmClient } from '../../utils/api-client';

const inputSchema = z.object({
  clientId: z.string().optional(),
  to: z.array(z.string().email()).optional(), // Email addresses
  subject: z.string(),
  body: z.string(),
  template: z.string().optional(), // Template name
  attachments: z.array(z.object({
    filename: z.string(),
    content: z.string(), // Base64 encoded
    contentType: z.string(),
  })).optional(),
  cc: z.array(z.string().email()).optional(),
  bcc: z.array(z.string().email()).optional(),
  replyTo: z.string().email().optional(),
  sendAt: z.string().optional(), // ISO date for scheduled send
});

type Input = z.infer<typeof inputSchema>;

interface EmailResponse {
  id: string;
  status: 'queued' | 'sent' | 'failed';
  queuedAt: string;
  sentAt?: string;
  failedAt?: string;
  errorMessage?: string;
  recipients: string[];
}

interface Output {
  success: boolean;
  email?: EmailResponse;
  error?: {
    message: string;
    code: string;
  };
}

export class SendEmailTool extends BaseTool<Input, Output> {
  metadata: ToolMetadata = {
    name: 'uisp_send_email',
    description: 'Send email to clients through CRM email system',
    category: 'crm',
  };

  inputSchema = inputSchema;

  protected async run(params: Input): Promise<Output> {
    try {
      // Validate that we have either clientId or to addresses
      if (!params.clientId && (!params.to || params.to.length === 0)) {
        return {
          success: false,
          error: {
            message: 'Either clientId or to addresses must be provided',
            code: 'INVALID_RECIPIENTS',
          },
        };
      }

      // If clientId is provided, get client email
      let recipients = params.to || [];
      if (params.clientId) {
        const client = await crmClient.get<any>(`/clients/${params.clientId}`);
        if (client.contacts && client.contacts.length > 0) {
          const emails = client.contacts
            .filter((c: any) => c.email)
            .map((c: any) => c.email);
          recipients = [...recipients, ...emails];
        }
      }

      if (recipients.length === 0) {
        return {
          success: false,
          error: {
            message: 'No valid email addresses found',
            code: 'NO_RECIPIENTS',
          },
        };
      }

      // Prepare email data
      const emailData: any = {
        to: recipients,
        subject: params.subject,
        body: params.body,
      };

      if (params.template) {
        emailData.template = params.template;
      }
      if (params.attachments) {
        emailData.attachments = params.attachments;
      }
      if (params.cc) {
        emailData.cc = params.cc;
      }
      if (params.bcc) {
        emailData.bcc = params.bcc;
      }
      if (params.replyTo) {
        emailData.replyTo = params.replyTo;
      }
      if (params.sendAt) {
        emailData.sendAt = params.sendAt;
      }
      if (params.clientId) {
        emailData.clientId = params.clientId;
      }

      // Send email
      const response = await crmClient.post<EmailResponse>('/emails/send', emailData);

      return {
        success: true,
        email: response,
      };
    } catch (error: any) {
      if (error.code === 'CRM_404' && params.clientId) {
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
          message: error.message || 'Failed to send email',
          code: error.code || 'SEND_EMAIL_ERROR',
        },
      };
    }
  }
}