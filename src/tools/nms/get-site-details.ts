import { z } from 'zod';
import { BaseTool, ToolMetadata } from '../base-tool';
import { nmsClient } from '../../utils/api-client';

const inputSchema = z.object({
  siteId: z.string(),
  includeDevices: z.boolean().default(true),
  includeStatistics: z.boolean().default(true),
  includeEndpoints: z.boolean().default(true),
});

type Input = z.infer<typeof inputSchema>;

interface SiteEndpoint {
  id: string;
  name: string;
  type: string;
  ipAddress?: string;
  macAddress?: string;
  status: 'active' | 'inactive' | 'unknown';
  downloadSpeed?: number; // Mbps
  uploadSpeed?: number; // Mbps
  device?: {
    id: string;
    name: string;
    type: string;
  };
}

interface SiteDetails {
  id: string;
  identification: {
    name: string;
    status: 'active' | 'inactive' | 'planned';
    type: 'endpoint' | 'tower' | 'pop';
  };
  description?: string;
  address?: {
    street: string;
    city: string;
    state: string;
    country: string;
    zip: string;
  };
  location?: {
    latitude: number;
    longitude: number;
    altitude?: number;
  };
  contact?: {
    name: string;
    phone: string;
    email: string;
  };
  parent?: {
    id: string;
    name: string;
  };
  children?: Array<{
    id: string;
    name: string;
    type: string;
  }>;
  devices?: Array<{
    id: string;
    name: string;
    type: string;
    status: 'active' | 'inactive' | 'disconnected';
    role: string;
    ipAddress: string;
  }>;
  endpoints?: SiteEndpoint[];
  statistics?: {
    deviceCount: number;
    endpointCount: number;
    activeEndpoints: number;
    totalDownload: number; // Mbps
    totalUpload: number; // Mbps
    avgSignal?: number; // dBm
    uptime: number; // percentage
  };
  notes?: string;
  tags?: string[];
  createdAt: string;
  updatedAt: string;
}

interface Output {
  success: boolean;
  site?: SiteDetails;
  error?: {
    message: string;
    code: string;
  };
}

export class GetSiteDetailsTool extends BaseTool<Input, Output> {
  metadata: ToolMetadata = {
    name: 'uisp_get_site_details',
    description: 'Get detailed information about a network site',
    category: 'nms',
  };

  inputSchema = inputSchema;

  protected async run(params: Input): Promise<Output> {
    try {
      // Build include parameters
      const includes = [];
      if (params.includeDevices) includes.push('devices');
      if (params.includeEndpoints) includes.push('endpoints');
      if (params.includeStatistics) includes.push('statistics');

      // Get site details
      const site = await nmsClient.get<any>(
        `/sites/${params.siteId}?include=${includes.join(',')}`
      );

      // Transform to our format
      const siteDetails: SiteDetails = {
        id: site.id,
        identification: {
          name: site.name,
          status: site.status || 'active',
          type: site.type || 'endpoint',
        },
        description: site.description,
        address: site.address,
        location: site.location,
        contact: site.contact,
        parent: site.parent,
        children: site.children,
        notes: site.notes,
        tags: site.tags,
        createdAt: site.createdAt,
        updatedAt: site.updatedAt,
      };

      // Add devices if included
      if (params.includeDevices && site.devices) {
        siteDetails.devices = site.devices;
      }

      // Add endpoints if included
      if (params.includeEndpoints && site.endpoints) {
        siteDetails.endpoints = site.endpoints;
      }

      // Add statistics if included
      if (params.includeStatistics) {
        siteDetails.statistics = site.statistics || {
          deviceCount: site.devices?.length || 0,
          endpointCount: site.endpoints?.length || 0,
          activeEndpoints: site.endpoints?.filter((e: any) => e.status === 'active').length || 0,
          totalDownload: site.totalDownload || 0,
          totalUpload: site.totalUpload || 0,
          avgSignal: site.avgSignal,
          uptime: site.uptime || 100,
        };
      }

      return {
        success: true,
        site: siteDetails,
      };
    } catch (error: any) {
      if (error.code === 'NMS_404') {
        return {
          success: false,
          error: {
            message: `Site with ID ${params.siteId} not found`,
            code: 'SITE_NOT_FOUND',
          },
        };
      }

      return {
        success: false,
        error: {
          message: error.message || 'Failed to get site details',
          code: error.code || 'GET_SITE_DETAILS_ERROR',
        },
      };
    }
  }
}