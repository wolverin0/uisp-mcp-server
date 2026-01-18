/**
 * uisp_client - Unified Client Operations Tool
 *
 * Consolidates: search_clients, get_client, get_client_services,
 * get_client_balance, get_client_contacts, get_client_tags, update_client
 *
 * Actions:
 * - search: Find clients by phone, email, or query
 * - get: Get client details with optional includes
 * - update: Update client information
 */

import { z } from 'zod';
import { BaseTool, ToolMetadata } from '../base-tool.js';
import { crmClient } from '../../utils/api-client.js';
import { Client, Service, Invoice, Payment, Tag } from '../../types/index.js';

// Input schema with all possible parameters
const inputSchema = z.object({
  action: z.enum(['search', 'get', 'update']).describe('Operation to perform'),

  // Search parameters
  query: z.string().optional().describe('Search query for name/email/phone'),
  phone: z.string().optional().describe('Phone number to search'),
  email: z.string().optional().describe('Email to search'),
  limit: z.coerce.number().min(1).max(100).default(10).optional().describe('Max results for search'),

  // Get/Update parameters
  clientId: z.coerce.number().optional()
    .describe('Client ID for get/update actions'),

  // Include options for get action
  include: z.preprocess((val) => {
    if (typeof val === 'string') {
      try { return JSON.parse(val); } catch { return val.split(',').map(s => s.trim()); }
    }
    return val;
  }, z.array(z.enum(['services', 'balance', 'invoices', 'contacts', 'tags', 'payments'])).optional())
    .describe('Data to include: services, balance, invoices, contacts, tags, payments'),

  // Update data
  updateData: z.preprocess((val) => {
    if (typeof val === 'string') {
      try { return JSON.parse(val); } catch { return val; }
    }
    return val;
  }, z.object({
    firstName: z.string().optional(),
    lastName: z.string().optional(),
    email: z.string().email().optional(),
    phone: z.string().optional(),
    companyName: z.string().optional(),
    note: z.string().optional(),
  }).optional()).describe('Fields to update (for update action)'),

  // Output format
  format: z.enum(['json', 'markdown', 'concise']).default('json')
    .describe('Output format: json (full), markdown (readable), concise (minimal)'),
});

type Input = z.infer<typeof inputSchema>;

interface ClientContact {
  id: number;
  phone?: string;
  email?: string;
  name?: string;
  type?: string;
}

interface EnrichedClient extends Client {
  services?: Service[];
  invoices?: Invoice[];
  payments?: Payment[];
  contacts?: ClientContact[];
  balance?: {
    accountBalance: number;
    accountCredit: number;
    accountOutstanding: number;
    currency: string;
    hasOverdueInvoices: boolean;
  };
  // Computed fields
  realIsActive?: boolean;
  activeServiceCount?: number;
  totalServiceCount?: number;
  fullAddress?: string;
}

interface Output {
  success: boolean;
  action: string;
  // For search
  clients?: EnrichedClient[];
  total?: number;
  // For get
  client?: EnrichedClient;
  // For update
  updated?: boolean;
  // Error
  error?: {
    message: string;
    code: string;
  };
}

export class ClientTool extends BaseTool<Input, Output> {
  metadata: ToolMetadata = {
    name: 'uisp_client',
    description: `Unified client operations: search, get details, or update clients.

ACTIONS:
- search: Find clients by phone, email, or text query
- get: Get client details with optional includes (services, balance, invoices, contacts, tags, payments)
- update: Update client information

EXAMPLES:
- Search by phone: { action: "search", phone: "5491155551234" }
- Get client with services: { action: "get", clientId: 123, include: ["services", "balance"] }
- Update client: { action: "update", clientId: 123, updateData: { phone: "..." } }

OUTPUT FORMATS:
- json: Full structured data
- markdown: Human-readable format
- concise: Minimal essential fields only`,
    category: 'crm',
  };

  inputSchema = inputSchema;

  protected async run(params: Input): Promise<Output> {
    try {
      switch (params.action) {
        case 'search':
          return await this.handleSearch(params);
        case 'get':
          return await this.handleGet(params);
        case 'update':
          return await this.handleUpdate(params);
        default:
          throw new Error(`Unknown action: ${params.action}`);
      }
    } catch (error: any) {
      return {
        success: false,
        action: params.action,
        error: {
          message: error.message || 'Operation failed',
          code: error.code || 'CLIENT_ERROR',
        },
      };
    }
  }

  private async handleSearch(params: Input): Promise<Output> {
    // Build search params
    const searchParams: any = {
      limit: params.limit || 10,
    };

    // Determine search strategy
    if (params.phone) {
      // Phone search - use contacts endpoint
      const contacts = await crmClient.get<any[]>('/clients/contacts', {
        phone: params.phone,
      });

      if (contacts.length === 0) {
        return {
          success: true,
          action: 'search',
          clients: [],
          total: 0,
        };
      }

      // Get unique client IDs
      const clientIds = [...new Set(contacts.map(c => c.clientId))];

      // Fetch client details
      const clients = await Promise.all(
        clientIds.slice(0, params.limit || 10).map(id =>
          this.fetchClientWithEnrichment(id, ['services'])
        )
      );

      return {
        success: true,
        action: 'search',
        clients: clients.filter(c => c !== null) as EnrichedClient[],
        total: clientIds.length,
      };
    }

    if (params.email) {
      searchParams.email = params.email;
    }

    if (params.query) {
      searchParams.query = params.query;
    }

    // General search
    const clients = await crmClient.get<Client[]>('/clients', searchParams);

    // Enrich with basic computed fields
    const enrichedClients = await Promise.all(
      clients.map(async client => {
        const services = await crmClient.get<Service[]>('/clients/services');
        const clientServices = services.filter(s => s.clientId === client.id);
        const activeServices = clientServices.filter(s => s.status === 1 && !s.activeTo);

        return {
          ...client,
          realIsActive: activeServices.length > 0,
          activeServiceCount: activeServices.length,
          totalServiceCount: clientServices.length,
        } as EnrichedClient;
      })
    );

    return {
      success: true,
      action: 'search',
      clients: enrichedClients,
      total: enrichedClients.length,
    };
  }

  private async handleGet(params: Input): Promise<Output> {
    if (!params.clientId) {
      throw new Error('clientId is required for get action');
    }

    const client = await this.fetchClientWithEnrichment(
      params.clientId,
      params.include || []
    );

    if (!client) {
      return {
        success: false,
        action: 'get',
        error: {
          message: `Client with ID ${params.clientId} not found`,
          code: 'CLIENT_NOT_FOUND',
        },
      };
    }

    // Format output if needed
    if (params.format === 'concise') {
      return {
        success: true,
        action: 'get',
        client: this.toConcise(client),
      };
    }

    return {
      success: true,
      action: 'get',
      client,
    };
  }

  private async handleUpdate(params: Input): Promise<Output> {
    if (!params.clientId) {
      throw new Error('clientId is required for update action');
    }

    if (!params.updateData) {
      throw new Error('updateData is required for update action');
    }

    await crmClient.patch(`/clients/${params.clientId}`, params.updateData);

    // Fetch updated client
    const client = await this.fetchClientWithEnrichment(params.clientId, []);

    return {
      success: true,
      action: 'update',
      updated: true,
      client,
    };
  }

  private async fetchClientWithEnrichment(
    clientId: number,
    includes: string[]
  ): Promise<EnrichedClient | null> {
    try {
      // Get base client data
      const client = await crmClient.get<Client>(`/clients/${clientId}`);
      const enriched: EnrichedClient = { ...client };

      // Always compute service-based activity
      const allServices = await crmClient.get<Service[]>('/clients/services');
      const clientServices = allServices.filter(s => s.clientId === clientId);
      const activeServices = clientServices.filter(s => s.status === 1 && !s.activeTo);

      enriched.realIsActive = activeServices.length > 0;
      enriched.activeServiceCount = activeServices.length;
      enriched.totalServiceCount = clientServices.length;

      // Include services if requested
      if (includes.includes('services')) {
        enriched.services = clientServices;
      }

      // Include balance if requested
      if (includes.includes('balance')) {
        const invoices = await crmClient.get<Invoice[]>(`/clients/${clientId}/invoices`, {
          statuses: [1, 2, 3],
        });
        const hasOverdue = invoices.some(inv => inv.status === 3);

        enriched.balance = {
          accountBalance: client.accountBalance,
          accountCredit: client.accountCredit,
          accountOutstanding: client.accountOutstanding,
          currency: client.currencyCode,
          hasOverdueInvoices: hasOverdue,
        };
      }

      // Include invoices if requested
      if (includes.includes('invoices')) {
        enriched.invoices = await crmClient.get<Invoice[]>(`/clients/${clientId}/invoices`);
      }

      // Include contacts if requested
      if (includes.includes('contacts')) {
        enriched.contacts = await crmClient.get<ClientContact[]>(`/clients/${clientId}/contacts`);
      }

      // Include tags if requested
      if (includes.includes('tags')) {
        enriched.tags = await crmClient.get<Tag[]>(`/clients/${clientId}/tags`);
      }

      // Include payments if requested
      if (includes.includes('payments')) {
        enriched.payments = await crmClient.get<Payment[]>(`/clients/${clientId}/payments`);
      }

      return enriched;
    } catch (error: any) {
      if (error.code === 'CRM_404') {
        return null;
      }
      throw error;
    }
  }

  private toConcise(client: EnrichedClient): EnrichedClient {
    // Return only essential fields
    return {
      id: client.id,
      firstName: client.firstName,
      lastName: client.lastName,
      isActive: client.isActive,
      realIsActive: client.realIsActive,
      activeServiceCount: client.activeServiceCount,
      accountBalance: client.accountBalance,
      accountOutstanding: client.accountOutstanding,
    } as EnrichedClient;
  }
}
