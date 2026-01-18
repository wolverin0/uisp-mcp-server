import { z } from 'zod';
import { BaseTool, ToolMetadata } from '../base-tool';
import { crmClient } from '../../utils/api-client';

const inputSchema = z.object({
  clientId: z.string().optional(),
  to: z.array(z.string()).optional(), // Phone numbers
  message: z.string().max(160), // SMS character limit
  template: z.string().optional(), // Template name
  sendAt: z.string().optional(), // ISO date for scheduled send
  priority: z.enum(['normal', 'high']).default('normal'),
});

type Input = z.infer<typeof inputSchema>;

interface SMSResponse {
  id: string;
  status: 'queued' | 'sent' | 'delivered' | 'failed';
  queuedAt: string;
  sentAt?: string;
  deliveredAt?: string;
  failedAt?: string;
  errorMessage?: string;
  recipients: string[];
  messageId?: string; // Provider message ID
  cost?: number; // SMS cost
}

interface Output {
  success: boolean;
  sms?: SMSResponse;
  error?: {
    message: string;
    code: string;
  };
}

export class SendSMSTool extends BaseTool<Input, Output> {
  metadata: ToolMetadata = {
    name: 'uisp_send_sms',
    description: 'Send SMS to clients through CRM SMS gateway',
    category: 'crm',
  };

  inputSchema = inputSchema;

  protected async run(params: Input): Promise<Output> {
    try {
      // Validate that we have either clientId or to numbers
      if (!params.clientId && (!params.to || params.to.length === 0)) {
        return {
          success: false,
          error: {
            message: 'Either clientId or to phone numbers must be provided',
            code: 'INVALID_RECIPIENTS',
          },
        };
      }

      // If clientId is provided, get client phone numbers
      let recipients = params.to || [];
      if (params.clientId) {
        const client = await crmClient.get<any>(`/clients/${params.clientId}`);
        if (client.contacts && client.contacts.length > 0) {
          const phones = client.contacts
            .filter((c: any) => c.phone)
            .map((c: any) => c.phone);
          recipients = [...recipients, ...phones];
        }
      }

      if (recipients.length === 0) {
        return {
          success: false,
          error: {
            message: 'No valid phone numbers found',
            code: 'NO_RECIPIENTS',
          },
        };
      }

      // Format phone numbers (ensure they have country code)
      recipients = recipients.map(phone => {
        // Remove any non-numeric characters
        phone = phone.replace(/\D/g, '');
        // Add Argentina country code if not present
        if (!phone.startsWith('549')) {
          phone = '549' + phone;
        }
        return '+' + phone;
      });

      // Prepare SMS data
      const smsData: any = {
        to: recipients,
        message: params.message,
        priority: params.priority,
      };

      if (params.template) {
        smsData.template = params.template;
      }
      if (params.sendAt) {
        smsData.sendAt = params.sendAt;
      }
      if (params.clientId) {
        smsData.clientId = params.clientId;
      }

      // Send SMS
      const response = await crmClient.post<SMSResponse>('/sms/send', smsData);

      return {
        success: true,
        sms: response,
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

      if (error.code === 'CRM_402') {
        return {
          success: false,
          error: {
            message: 'Insufficient SMS credits',
            code: 'INSUFFICIENT_CREDITS',
          },
        };
      }

      return {
        success: false,
        error: {
          message: error.message || 'Failed to send SMS',
          code: error.code || 'SEND_SMS_ERROR',
        },
      };
    }
  }
}