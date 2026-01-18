import { z } from 'zod';
import { BaseTool, ToolMetadata } from '../base-tool';
import { nmsClient } from '../../utils/api-client';

const inputSchema = z.object({
  type: z.enum(['client', 'site', 'all']).default('all'),
  includeInactive: z.boolean().default(false),
});

type Input = z.infer<typeof inputSchema>;

interface LightweightSite {
  id: string;
  name: string;
  status: string;
  type: string;
  parentId?: string;
  parentName?: string;
  deviceCount: number;
  deviceOutageCount: number;
  coordinates?: {
    latitude: number;
    longitude: number;
  };
  address?: string;
  lastUpdated: string;
}

interface Output {
  success: boolean;
  sites?: LightweightSite[];
  summary?: {
    total: number;
    active: number;
    inactive: number;
    disconnected: number;
    totalDevices: number;
    totalOutages: number;
    byParent: Record<string, number>;
  };
  error?: {
    message: string;
    code: string;
  };
}

export class GetSitesLightweightTool extends BaseTool<Input, Output> {
  metadata: ToolMetadata = {
    name: 'uisp_get_sites_lightweight',
    description: 'Get lightweight site summary for chunked processing - only essential metadata without device details',
    category: 'nms',
  };

  inputSchema = inputSchema;

  protected async run(params: Input): Promise<Output> {
    try {
      const queryParams: any = {};

      if (params.type !== 'all') {
        queryParams.type = params.type;
      }

      // Get sites with minimal data
      const sites = await nmsClient.get<any[]>('/sites', queryParams);

      // Transform to lightweight format
      const lightweightSites: LightweightSite[] = sites
        .filter(site => {
          // Filter inactive sites unless requested
          if (!params.includeInactive && site.identification?.status === 'inactive') {
            return false;
          }
          return true;
        })
        .map(site => ({
          id: site.identification?.id || site.id,
          name: site.identification?.name || 'Unknown',
          status: site.identification?.status || 'unknown',
          type: site.identification?.type || 'site',
          parentId: site.identification?.parent?.id || null,
          parentName: site.identification?.parent?.name || null,
          deviceCount: site.description?.deviceCount || 0,
          deviceOutageCount: site.description?.deviceOutageCount || 0,
          coordinates: site.description?.location ? {
            latitude: site.description.location.latitude,
            longitude: site.description.location.longitude,
          } : undefined,
          address: site.description?.address || null,
          lastUpdated: site.identification?.updated || new Date().toISOString(),
        }));

      // Calculate summary statistics
      const summary = {
        total: lightweightSites.length,
        active: lightweightSites.filter(s => s.status === 'active').length,
        inactive: lightweightSites.filter(s => s.status === 'inactive').length,
        disconnected: lightweightSites.filter(s => s.status === 'disconnected').length,
        totalDevices: lightweightSites.reduce((sum, site) => sum + site.deviceCount, 0),
        totalOutages: lightweightSites.reduce((sum, site) => sum + site.deviceOutageCount, 0),
        byParent: {} as Record<string, number>,
      };

      // Count sites by parent
      lightweightSites.forEach(site => {
        const parentName = site.parentName || 'Root';
        summary.byParent[parentName] = (summary.byParent[parentName] || 0) + 1;
      });

      return {
        success: true,
        sites: lightweightSites,
        summary,
      };
    } catch (error: any) {
      return {
        success: false,
        error: {
          message: error.message || 'Failed to get lightweight sites',
          code: error.code || 'GET_SITES_LIGHTWEIGHT_ERROR',
        },
      };
    }
  }
}