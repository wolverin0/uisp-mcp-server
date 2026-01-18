import { z } from 'zod';
import { BaseTool, ToolMetadata } from '../base-tool';
import { crmClient } from '../../utils/api-client';

const inputSchema = z.object({
  clientId: z.string(),
  subject: z.string(),
  description: z.string(),
  priority: z.enum(['low', 'normal', 'high', 'urgent']).default('normal'),
  type: z.enum(['support', 'technical', 'billing', 'installation', 'other']).default('support'),
  assignedTo: z.string().optional(), // User ID
  tags: z.array(z.string()).optional(),
  customFields: z.record(z.any()).optional(),
  attachments: z.array(z.object({
    filename: z.string(),
    content: z.string(), // Base64 encoded
    contentType: z.string(),
  })).optional(),
});

type Input = z.infer<typeof inputSchema>;

interface Ticket {
  id: string;
  number: string;
  clientId: string;
  clientName: string;
  subject: string;
  description: string;
  priority: 'low' | 'normal' | 'high' | 'urgent';
  type: string;
  status: 'new' | 'open' | 'pending' | 'resolved' | 'closed';
  assignedTo?: string;
  assignedToName?: string;
  createdAt: string;
  updatedAt: string;
  resolvedAt?: string;
  closedAt?: string;
  tags: string[];
  customFields?: Record<string, any>;
  attachments: Array<{
    id: string;
    filename: string;
    size: number;
    uploadedAt: string;
  }>;
}

interface Output {
  success: boolean;
  ticket?: Ticket;
  error?: {
    message: string;
    code: string;
  };
}

export class CreateTicketTool extends BaseTool<Input, Output> {
  metadata: ToolMetadata = {
    name: 'uisp_create_ticket',
    description: 'Create a support ticket for a client',
    category: 'crm',
  };

  inputSchema = inputSchema;

  protected async run(params: Input): Promise<Output> {
    try {
      // Verify client exists
      await crmClient.get(`/clients/${params.clientId}`);

      // Prepare ticket data
      const ticketData: any = {
        clientId: params.clientId,
        subject: params.subject,
        description: params.description,
        priority: params.priority,
        type: params.type,
      };

      if (params.assignedTo) {
        ticketData.assignedTo = params.assignedTo;
      }
      if (params.tags) {
        ticketData.tags = params.tags;
      }
      if (params.customFields) {
        ticketData.customFields = params.customFields;
      }
      if (params.attachments) {
        ticketData.attachments = params.attachments;
      }

      // Create ticket
      const response = await crmClient.post<Ticket>('/tickets', ticketData);

      return {
        success: true,
        ticket: response,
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
          message: error.message || 'Failed to create ticket',
          code: error.code || 'CREATE_TICKET_ERROR',
        },
      };
    }
  }
}