import { z } from 'zod';
import { BaseTool, ToolMetadata } from '../base-tool';
import { nmsClient } from '../../utils/api-client';
import { Site } from '../../types';

const inputSchema = z.object({
  type: z.enum(['client', 'site', 'all']).default('all'),
});

type Input = z.infer<typeof inputSchema>;

interface NMSSite extends Site {
  type: string;
  parent?: {
    id: string;
    name: string;
  };
  children?: NMSSite[];
  statistics?: {
    deviceCount: number;
    clientCount: number;
  };
}

interface Output {
  success: boolean;
  sites?: NMSSite[];
  total?: number;
  error?: {
    message: string;
    code: string;
  };
}

export class GetSitesTool extends BaseTool<Input, Output> {
  metadata: ToolMetadata = {
    name: 'uisp_get_sites',
    description: 'Get all sites from NMS with optional filtering',
    category: 'nms',
  };

  inputSchema = inputSchema;

  protected async run(params: Input): Promise<Output> {
    try {
      const queryParams: any = {};

      if (params.type !== 'all') {
        queryParams.type = params.type;
      }

      // Get sites - UISP NMS API v2.1 returns ALL sites, no pagination
      const sites = await nmsClient.get<NMSSite[]>('/sites', queryParams);

      return {
        success: true,
        sites,
        total: sites.length,
      };
    } catch (error: any) {
      return {
        success: false,
        error: {
          message: error.message || 'Failed to get sites',
          code: error.code || 'GET_SITES_ERROR',
        },
      };
    }
  }
}