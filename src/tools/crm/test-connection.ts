import { z } from 'zod';
import { BaseTool, ToolMetadata } from '../base-tool';
import { crmClient } from '../../utils/api-client';

const inputSchema = z.object({}).optional();

type Input = z.infer<typeof inputSchema>;

interface Output {
  success: boolean;
  serverInfo?: {
    version?: string;
    status: string;
  };
  error?: {
    message: string;
    code: string;
  };
}

export class TestConnectionTool extends BaseTool<Input, Output> {
  metadata: ToolMetadata = {
    name: 'uisp_test_connection',
    description: 'Test connectivity to UISP CRM API and verify authentication',
    category: 'crm',
  };

  inputSchema = inputSchema;

  protected async run(_params: Input): Promise<Output> {
    try {
      // Try to fetch a minimal endpoint to test connection
      // Using the organizations endpoint as it's lightweight
      const response = await crmClient.get('/organizations', { limit: 1 });
      
      return {
        success: true,
        serverInfo: {
          status: 'connected',
          version: 'CRM API v1.0',
        },
      };
    } catch (error: any) {
      return {
        success: false,
        error: {
          message: error.message || 'Failed to connect to UISP CRM',
          code: error.code || 'CONNECTION_ERROR',
        },
      };
    }
  }
}