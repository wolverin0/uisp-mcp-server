import { z } from 'zod';
import { BaseTool, ToolMetadata } from '../base-tool';
import { crmClient } from '../../utils/api-client';

const inputSchema = z.object({
  clientId: z.string().optional(),
  action: z.enum(['get', 'add', 'remove']).default('get'),
  tags: z.array(z.string()).optional(), // For add/remove actions
});

type Input = z.infer<typeof inputSchema>;

interface Tag {
  id: string;
  name: string;
  color?: string;
  description?: string;
  clientCount?: number;
}

interface Output {
  success: boolean;
  tags?: Tag[];
  clientTags?: string[]; // Tags assigned to specific client
  error?: {
    message: string;
    code: string;
  };
}

export class GetClientTagsTool extends BaseTool<Input, Output> {
  metadata: ToolMetadata = {
    name: 'uisp_get_client_tags',
    description: 'Get, add, or remove tags for clients',
    category: 'crm',
  };

  inputSchema = inputSchema;

  protected async run(params: Input): Promise<Output> {
    try {
      if (params.action === 'get') {
        if (params.clientId) {
          // Get tags for specific client
          const client = await crmClient.get<any>(`/clients/${params.clientId}?include=tags`);
          
          return {
            success: true,
            clientTags: client.tags || [],
            tags: client.tagDetails || [], // Some APIs return detailed tag info
          };
        } else {
          // Get all available tags
          const tags = await crmClient.get<Tag[]>('/tags');
          
          return {
            success: true,
            tags,
          };
        }
      } else if (params.action === 'add' && params.clientId && params.tags) {
        // Add tags to client
        const response = await crmClient.post(
          `/clients/${params.clientId}/tags`,
          { tags: params.tags }
        );
        
        // Get updated tags
        const client = await crmClient.get<any>(`/clients/${params.clientId}?include=tags`);
        
        return {
          success: true,
          clientTags: client.tags || [],
        };
      } else if (params.action === 'remove' && params.clientId && params.tags) {
        // Remove tags from client
        const response = await crmClient.delete(
          `/clients/${params.clientId}/tags`,
          { data: { tags: params.tags } }
        );
        
        // Get updated tags
        const client = await crmClient.get<any>(`/clients/${params.clientId}?include=tags`);
        
        return {
          success: true,
          clientTags: client.tags || [],
        };
      } else {
        return {
          success: false,
          error: {
            message: 'Invalid action or missing required parameters',
            code: 'INVALID_ACTION',
          },
        };
      }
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
          message: error.message || 'Failed to manage client tags',
          code: error.code || 'TAG_OPERATION_ERROR',
        },
      };
    }
  }
}