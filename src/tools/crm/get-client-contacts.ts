import { z } from 'zod';
import { BaseTool, ToolMetadata } from '../base-tool';
import { crmClient } from '../../utils/api-client';

const inputSchema = z.object({
  clientId: z.string(),
  type: z.enum(['all', 'primary', 'billing', 'technical']).default('all'),
});

type Input = z.infer<typeof inputSchema>;

interface Contact {
  id: string;
  clientId: string;
  name?: string;
  email?: string;
  phone?: string;
  mobile?: string;
  isPrimary: boolean;
  isBilling: boolean;
  isTechnical: boolean;
  position?: string;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

interface Output {
  success: boolean;
  contacts?: Contact[];
  primary?: Contact;
  error?: {
    message: string;
    code: string;
  };
}

export class GetClientContactsTool extends BaseTool<Input, Output> {
  metadata: ToolMetadata = {
    name: 'uisp_get_client_contacts',
    description: 'Get all contacts for a client',
    category: 'crm',
  };

  inputSchema = inputSchema;

  protected async run(params: Input): Promise<Output> {
    try {
      // Get client with contacts
      const client = await crmClient.get<any>(`/clients/${params.clientId}?include=contacts`);
      
      if (!client.contacts || client.contacts.length === 0) {
        return {
          success: true,
          contacts: [],
        };
      }

      let contacts: Contact[] = client.contacts.map((contact: any) => ({
        id: contact.id,
        clientId: params.clientId,
        name: contact.name,
        email: contact.email,
        phone: contact.phone,
        mobile: contact.mobile,
        isPrimary: contact.isPrimary || false,
        isBilling: contact.isBilling || false,
        isTechnical: contact.isTechnical || false,
        position: contact.position,
        notes: contact.notes,
        createdAt: contact.createdAt,
        updatedAt: contact.updatedAt,
      }));

      // Filter by type if requested
      if (params.type !== 'all') {
        switch (params.type) {
          case 'primary':
            contacts = contacts.filter(c => c.isPrimary);
            break;
          case 'billing':
            contacts = contacts.filter(c => c.isBilling);
            break;
          case 'technical':
            contacts = contacts.filter(c => c.isTechnical);
            break;
        }
      }

      // Find primary contact
      const primary = contacts.find(c => c.isPrimary);

      return {
        success: true,
        contacts,
        primary,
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
          message: error.message || 'Failed to get client contacts',
          code: error.code || 'GET_CONTACTS_ERROR',
        },
      };
    }
  }
}