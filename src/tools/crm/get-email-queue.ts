import { z } from 'zod';
import { BaseTool, ToolMetadata } from '../base-tool';
import { crmClient } from '../../utils/api-client';

const inputSchema = z.object({
  status: z.enum(['all', 'queued', 'sending', 'sent', 'failed', 'bounced']).default('all'),
  clientId: z.string().optional(),
  startDate: z.string().optional(), // ISO date
  endDate: z.string().optional(), // ISO date
  search: z.string().optional(), // Search in subject/recipient
  limit: z.number().min(1).max(100).default(50),
  offset: z.number().min(0).default(0),
});

type Input = z.infer<typeof inputSchema>;

interface QueuedEmail {
  id: string;
  clientId?: string;
  clientName?: string;
  to: string[];
  cc?: string[];
  bcc?: string[];
  subject: string;
  status: 'queued' | 'sending' | 'sent' | 'failed' | 'bounced';
  queuedAt: string;
  scheduledFor?: string;
  sentAt?: string;
  failedAt?: string;
  bouncedAt?: string;
  errorMessage?: string;
  bounceReason?: string;
  attempts: number;
  nextRetry?: string;
  template?: string;
  hasAttachments: boolean;
  size: number; // bytes
}

interface EmailStatistics {
  total: number;
  queued: number;
  sending: number;
  sent: number;
  failed: number;
  bounced: number;
  deliveryRate: number; // percentage
}

interface Output {
  success: boolean;
  emails?: QueuedEmail[];
  statistics?: EmailStatistics;
  pagination?: {
    total: number;
    offset: number;
    limit: number;
  };
  error?: {
    message: string;
    code: string;
  };
}

export class GetEmailQueueTool extends BaseTool<Input, Output> {
  metadata: ToolMetadata = {
    name: 'uisp_get_email_queue',
    description: 'Get email queue status and history',
    category: 'crm',
  };

  inputSchema = inputSchema;

  protected async run(params: Input): Promise<Output> {
    try {
      const queryParams: any = {
        limit: params.limit,
        offset: params.offset,
      };

      if (params.status !== 'all') {
        queryParams.status = params.status;
      }
      if (params.clientId) {
        queryParams.clientId = params.clientId;
      }
      if (params.startDate) {
        queryParams.startDate = params.startDate;
      }
      if (params.endDate) {
        queryParams.endDate = params.endDate;
      }
      if (params.search) {
        queryParams.search = params.search;
      }

      // Get email queue
      const response = await crmClient.get<{
        items: QueuedEmail[];
        total: number;
        statistics: EmailStatistics;
      }>('/emails/queue', queryParams);

      return {
        success: true,
        emails: response.items,
        statistics: response.statistics,
        pagination: {
          total: response.total,
          offset: params.offset,
          limit: params.limit,
        },
      };
    } catch (error: any) {
      return {
        success: false,
        error: {
          message: error.message || 'Failed to get email queue',
          code: error.code || 'GET_EMAIL_QUEUE_ERROR',
        },
      };
    }
  }
}