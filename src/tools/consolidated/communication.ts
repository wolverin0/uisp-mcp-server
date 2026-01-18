/**
 * uisp_communication - Unified Communication Tool
 *
 * Consolidates: send_email, send_sms, create_ticket, get_tickets, get_email_queue
 *
 * Actions:
 * - send_email: Send email to client
 * - send_sms: Send SMS to client
 * - create_ticket: Create support ticket
 * - get_tickets: Get tickets for client
 * - get_email_queue: Get pending emails
 */

import { z } from 'zod';
import { BaseTool, ToolMetadata } from '../base-tool.js';
import { crmClient } from '../../utils/api-client.js';

const inputSchema = z.object({
  action: z.enum(['send_email', 'send_sms', 'create_ticket', 'get_tickets', 'get_email_queue'])
    .describe('Communication operation to perform'),

  // Client ID (for most operations)
  clientId: z.coerce.number().optional().describe('Client ID'),

  // Email options
  to: z.string().optional().describe('Email address or phone number'),
  subject: z.string().optional().describe('Email subject'),
  body: z.string().optional().describe('Email/SMS body content'),
  templateId: z.coerce.number().optional().describe('Email template ID'),

  // Ticket options
  ticketSubject: z.string().optional().describe('Ticket subject'),
  ticketMessage: z.string().optional().describe('Ticket message'),
  priority: z.enum(['low', 'normal', 'high', 'critical']).optional().default('normal'),
  assignedUserId: z.coerce.number().optional().describe('Assigned staff user ID'),

  // List options
  status: z.enum(['open', 'closed', 'all']).optional().default('all'),
  limit: z.coerce.number().min(1).max(100).optional().default(20),

  // Output format
  format: z.enum(['json', 'markdown', 'concise']).default('json'),
});

type Input = z.infer<typeof inputSchema>;

interface Email {
  id: number;
  to: string;
  subject: string;
  status: string;
  createdAt: string;
  sentAt?: string;
}

interface Ticket {
  id: number;
  clientId: number;
  subject: string;
  status: string;
  priority: string;
  assignedUser?: string;
  createdAt: string;
  lastActivityAt: string;
  messageCount: number;
}

interface Output {
  success: boolean;
  action: string;
  // For send_email/send_sms
  sent?: boolean;
  messageId?: number;
  // For create_ticket
  ticket?: Ticket;
  // For get_tickets
  tickets?: Ticket[];
  total?: number;
  // For get_email_queue
  emails?: Email[];
  // Error
  error?: {
    message: string;
    code: string;
  };
}

export class CommunicationTool extends BaseTool<Input, Output> {
  metadata: ToolMetadata = {
    name: 'uisp_communication',
    description: `Communication: send emails, SMS, manage support tickets.

ACTIONS:
- send_email: Send email to client (requires clientId or to, subject, body)
- send_sms: Send SMS to client (requires clientId or to, body)
- create_ticket: Create support ticket (requires clientId, ticketSubject, ticketMessage)
- get_tickets: Get tickets for a client
- get_email_queue: Get pending outgoing emails

EXAMPLES:
- Send email: { action: "send_email", clientId: 123, subject: "Invoice", body: "Your invoice is ready" }
- Send SMS: { action: "send_sms", clientId: 123, body: "Payment received" }
- Create ticket: { action: "create_ticket", clientId: 123, ticketSubject: "Support", ticketMessage: "Help needed", priority: "high" }
- Get tickets: { action: "get_tickets", clientId: 123, status: "open" }`,
    category: 'crm',
  };

  inputSchema = inputSchema;

  protected async run(params: Input): Promise<Output> {
    try {
      switch (params.action) {
        case 'send_email':
          return await this.handleSendEmail(params);
        case 'send_sms':
          return await this.handleSendSms(params);
        case 'create_ticket':
          return await this.handleCreateTicket(params);
        case 'get_tickets':
          return await this.handleGetTickets(params);
        case 'get_email_queue':
          return await this.handleGetEmailQueue(params);
        default:
          throw new Error(`Unknown action: ${params.action}`);
      }
    } catch (error: any) {
      return {
        success: false,
        action: params.action,
        error: {
          message: error.message || 'Operation failed',
          code: error.code || 'COMMUNICATION_ERROR',
        },
      };
    }
  }

  private async handleSendEmail(params: Input): Promise<Output> {
    if (!params.clientId && !params.to) {
      throw new Error('Either clientId or to (email address) is required');
    }
    if (!params.subject) {
      throw new Error('subject is required for send_email action');
    }
    if (!params.body && !params.templateId) {
      throw new Error('Either body or templateId is required for send_email action');
    }

    const payload: any = {
      subject: params.subject,
    };

    if (params.clientId) {
      payload.clientId = params.clientId;
    }
    if (params.to) {
      payload.to = params.to;
    }
    if (params.body) {
      payload.body = params.body;
    }
    if (params.templateId) {
      payload.templateId = params.templateId;
    }

    const result = await crmClient.post<any>('/email/enqueue', payload);

    return {
      success: true,
      action: 'send_email',
      sent: true,
      messageId: result.id,
    };
  }

  private async handleSendSms(params: Input): Promise<Output> {
    if (!params.clientId && !params.to) {
      throw new Error('Either clientId or to (phone number) is required');
    }
    if (!params.body) {
      throw new Error('body is required for send_sms action');
    }

    const payload: any = {
      message: params.body,
    };

    if (params.clientId) {
      payload.clientId = params.clientId;
    }
    if (params.to) {
      payload.phone = params.to;
    }

    const result = await crmClient.post<any>('/mobile/sms/send', payload);

    return {
      success: true,
      action: 'send_sms',
      sent: true,
      messageId: result.id,
    };
  }

  private async handleCreateTicket(params: Input): Promise<Output> {
    if (!params.clientId) {
      throw new Error('clientId is required for create_ticket action');
    }
    if (!params.ticketSubject) {
      throw new Error('ticketSubject is required for create_ticket action');
    }
    if (!params.ticketMessage) {
      throw new Error('ticketMessage is required for create_ticket action');
    }

    const payload: any = {
      clientId: params.clientId,
      subject: params.ticketSubject,
      message: params.ticketMessage,
      priority: this.mapPriority(params.priority || 'normal'),
    };

    if (params.assignedUserId) {
      payload.assignedUserId = params.assignedUserId;
    }

    const result = await crmClient.post<any>('/tickets', payload);

    return {
      success: true,
      action: 'create_ticket',
      ticket: {
        id: result.id,
        clientId: result.clientId,
        subject: result.subject,
        status: result.status,
        priority: result.priority,
        assignedUser: result.assignedUser?.name,
        createdAt: result.createdDate,
        lastActivityAt: result.lastActivity,
        messageCount: result.messageCount || 1,
      },
    };
  }

  private async handleGetTickets(params: Input): Promise<Output> {
    const queryParams: any = {
      limit: params.limit || 20,
    };

    if (params.clientId) {
      queryParams.clientId = params.clientId;
    }
    if (params.status && params.status !== 'all') {
      queryParams.status = params.status === 'open' ? 0 : 1;
    }

    const result = await crmClient.get<any[]>('/tickets', queryParams);

    const tickets: Ticket[] = result.map(t => ({
      id: t.id,
      clientId: t.clientId,
      subject: t.subject,
      status: t.status === 0 ? 'open' : 'closed',
      priority: this.reversePriority(t.priority),
      assignedUser: t.assignedUser?.name,
      createdAt: t.createdDate,
      lastActivityAt: t.lastActivity,
      messageCount: t.messageCount || 0,
    }));

    return {
      success: true,
      action: 'get_tickets',
      tickets,
      total: tickets.length,
    };
  }

  private async handleGetEmailQueue(params: Input): Promise<Output> {
    const result = await crmClient.get<any[]>('/email/queue', {
      limit: params.limit || 20,
    });

    const emails: Email[] = result.map(e => ({
      id: e.id,
      to: e.to,
      subject: e.subject,
      status: e.status,
      createdAt: e.createdDate,
      sentAt: e.sentDate,
    }));

    return {
      success: true,
      action: 'get_email_queue',
      emails,
      total: emails.length,
    };
  }

  private mapPriority(priority: string): number {
    switch (priority) {
      case 'low': return 0;
      case 'normal': return 1;
      case 'high': return 2;
      case 'critical': return 3;
      default: return 1;
    }
  }

  private reversePriority(priority: number): string {
    switch (priority) {
      case 0: return 'low';
      case 1: return 'normal';
      case 2: return 'high';
      case 3: return 'critical';
      default: return 'normal';
    }
  }
}
