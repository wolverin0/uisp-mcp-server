import { z } from 'zod';
import { BaseTool, ToolMetadata } from '../base-tool';
import { crmClient } from '../../utils/api-client';

const inputSchema = z.object({
  clientId: z.string().optional(),
  status: z.enum(['all', 'new', 'open', 'pending', 'resolved', 'closed']).default('all'),
  priority: z.enum(['all', 'low', 'normal', 'high', 'urgent']).default('all'),
  assignedTo: z.string().optional(), // User ID
  type: z.string().optional(),
  search: z.string().optional(), // Search in subject/description
  startDate: z.string().optional(), // ISO date
  endDate: z.string().optional(), // ISO date
  limit: z.number().min(1).max(100).default(50),
  offset: z.number().min(0).default(0),
  sortBy: z.enum(['created', 'updated', 'priority', 'status']).default('updated'),
  sortOrder: z.enum(['asc', 'desc']).default('desc'),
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
  responseTime?: number; // minutes
  resolutionTime?: number; // minutes
  tags: string[];
  lastActivity: {
    type: 'comment' | 'status_change' | 'assignment';
    by: string;
    at: string;
  };
  commentCount: number;
}

interface TicketStatistics {
  total: number;
  new: number;
  open: number;
  pending: number;
  resolved: number;
  closed: number;
  avgResponseTime: number; // minutes
  avgResolutionTime: number; // minutes
}

interface Output {
  success: boolean;
  tickets?: Ticket[];
  statistics?: TicketStatistics;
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

export class GetTicketsTool extends BaseTool<Input, Output> {
  metadata: ToolMetadata = {
    name: 'uisp_get_tickets',
    description: 'Get support tickets with filtering options',
    category: 'crm',
  };

  inputSchema = inputSchema;

  protected async run(params: Input): Promise<Output> {
    try {
      const queryParams: any = {
        limit: params.limit,
        offset: params.offset,
        sortBy: params.sortBy,
        sortOrder: params.sortOrder,
      };

      if (params.clientId) {
        queryParams.clientId = params.clientId;
      }
      if (params.status !== 'all') {
        queryParams.status = params.status;
      }
      if (params.priority !== 'all') {
        queryParams.priority = params.priority;
      }
      if (params.assignedTo) {
        queryParams.assignedTo = params.assignedTo;
      }
      if (params.type) {
        queryParams.type = params.type;
      }
      if (params.search) {
        queryParams.search = params.search;
      }
      if (params.startDate) {
        queryParams.startDate = params.startDate;
      }
      if (params.endDate) {
        queryParams.endDate = params.endDate;
      }

      // Get tickets
      const response = await crmClient.get<{
        items: Ticket[];
        total: number;
        statistics: TicketStatistics;
      }>('/tickets', queryParams);

      return {
        success: true,
        tickets: response.items,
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
          message: error.message || 'Failed to get tickets',
          code: error.code || 'GET_TICKETS_ERROR',
        },
      };
    }
  }
}