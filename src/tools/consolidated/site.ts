/**
 * uisp_site - Unified Site Operations Tool
 *
 * Consolidates: get_sites, get_sites_lightweight, get_site_details,
 * get_site_devices, get_site_traffic, get_site_qos, get_network_path
 *
 * Actions:
 * - list: Get all sites (with lightweight option)
 * - get: Get site details with optional includes
 * - get_devices: Get devices at a site
 * - get_path: Get network path to site
 */

import { z } from 'zod';
import { BaseTool, ToolMetadata } from '../base-tool.js';
import { nmsClient } from '../../utils/api-client.js';
import { Site, Device } from '../../types/index.js';
import { coerceBool, coerceStringArray } from '../../utils/zodCoerce.js';

const inputSchema = z.object({
  action: z.enum(['list', 'get', 'get_devices', 'get_path'])
    .describe('Operation to perform'),

  // Site ID
  siteId: z.string().optional().describe('Site ID'),

  // For finding client's site
  clientId: z.coerce.string().optional()
    .describe('Client ID to find associated site'),

  // List options
  lightweight: coerceBool.optional().default(false)
    .describe('Return minimal site data (for list action)'),
  type: z.enum(['client', 'network', 'all']).optional().default('all')
    .describe('Filter by site type'),

  // Include options
  include: z.preprocess((val) => {
    if (typeof val === 'string') {
      try { return JSON.parse(val); } catch { return val.split(',').map(s => s.trim()); }
    }
    return val;
  }, z.array(z.enum(['devices', 'traffic', 'qos', 'statistics'])).optional())
    .describe('Data to include with site'),

  // Device filter for get_devices
  deviceStatus: z.enum(['active', 'inactive', 'all']).optional().default('all'),

  // Output format
  format: z.enum(['json', 'markdown', 'concise']).default('json'),
});

type Input = z.infer<typeof inputSchema>;

interface EnrichedSite extends Site {
  deviceCount?: number;
  activeDeviceCount?: number;
  traffic?: {
    download: number;
    upload: number;
    timestamp: string;
  };
  qos?: {
    downloadLimit: number;
    uploadLimit: number;
    burstEnabled: boolean;
  };
}

interface Output {
  success: boolean;
  action: string;
  // For list
  sites?: EnrichedSite[];
  total?: number;
  // For get
  site?: EnrichedSite;
  // For get_devices
  devices?: Device[];
  // For get_path
  path?: {
    hops: Array<{
      device: Device;
      latency?: number;
    }>;
    totalLatency?: number;
  };
  // Error
  error?: {
    message: string;
    code: string;
  };
}

export class SiteTool extends BaseTool<Input, Output> {
  metadata: ToolMetadata = {
    name: 'uisp_site',
    description: `Site operations: list sites, get details, devices, or network path.

ACTIONS:
- list: Get all sites (use lightweight=true for minimal data)
- get: Get site details with optional includes (devices, traffic, qos)
- get_devices: Get devices at a site
- get_path: Get network path to site

SITE TYPES:
- client: Customer premises
- network: Infrastructure sites
- all: All sites

EXAMPLES:
- List all sites: { action: "list", lightweight: true }
- Get site with devices: { action: "get", siteId: "abc123", include: ["devices", "traffic"] }
- Get devices: { action: "get_devices", siteId: "abc123", deviceStatus: "active" }
- Network path: { action: "get_path", siteId: "abc123" }`,
    category: 'nms',
  };

  inputSchema = inputSchema;

  protected async run(params: Input): Promise<Output> {
    try {
      switch (params.action) {
        case 'list':
          return await this.handleList(params);
        case 'get':
          return await this.handleGet(params);
        case 'get_devices':
          return await this.handleGetDevices(params);
        case 'get_path':
          return await this.handleGetPath(params);
        default:
          throw new Error(`Unknown action: ${params.action}`);
      }
    } catch (error: any) {
      return {
        success: false,
        action: params.action,
        error: {
          message: error.message || 'Operation failed',
          code: error.code || 'SITE_ERROR',
        },
      };
    }
  }

  private async handleList(params: Input): Promise<Output> {
    const queryParams: any = {};

    if (params.type && params.type !== 'all') {
      queryParams.type = params.type;
    }

    // Get all sites from NMS
    const sites = await nmsClient.get<Site[]>('/sites', queryParams);

    // Enrich with device counts if not lightweight
    let enrichedSites: EnrichedSite[] = sites;
    if (!params.lightweight) {
      const devices = await nmsClient.get<Device[]>('/devices');
      enrichedSites = sites.map(site => {
        const siteDevices = devices.filter(d => d.site?.id === site.id);
        return {
          ...site,
          deviceCount: siteDevices.length,
          activeDeviceCount: siteDevices.filter(d => d.status === 'active').length,
        };
      });
    }

    return {
      success: true,
      action: 'list',
      sites: enrichedSites,
      total: enrichedSites.length,
    };
  }

  private async handleGet(params: Input): Promise<Output> {
    if (!params.siteId) {
      throw new Error('siteId is required for get action');
    }

    const site = await nmsClient.get<Site>(`/sites/${params.siteId}`);
    const enriched: EnrichedSite = { ...site };

    const includes = params.include || [];

    // Include devices
    if (includes.includes('devices')) {
      const devices = await nmsClient.get<Device[]>(`/sites/${params.siteId}/devices`);
      enriched.devices = devices;
      enriched.deviceCount = devices.length;
      enriched.activeDeviceCount = devices.filter(d => d.status === 'active').length;
    }

    // Include traffic
    if (includes.includes('traffic')) {
      const traffic = await nmsClient.get<any>(`/sites/${params.siteId}/traffic`);
      enriched.traffic = {
        download: traffic.download || 0,
        upload: traffic.upload || 0,
        timestamp: traffic.timestamp || new Date().toISOString(),
      };
    }

    // Include QoS
    if (includes.includes('qos')) {
      const qos = await nmsClient.get<any>(`/sites/${params.siteId}/qos`);
      enriched.qos = {
        downloadLimit: qos.downloadLimit || 0,
        uploadLimit: qos.uploadLimit || 0,
        burstEnabled: qos.burstEnabled || false,
      };
    }

    return {
      success: true,
      action: 'get',
      site: enriched,
    };
  }

  private async handleGetDevices(params: Input): Promise<Output> {
    if (!params.siteId) {
      throw new Error('siteId is required for get_devices action');
    }

    let devices = await nmsClient.get<Device[]>(`/sites/${params.siteId}/devices`);

    // Filter by status
    if (params.deviceStatus && params.deviceStatus !== 'all') {
      const statusFilter = params.deviceStatus === 'active' ? 'active' : 'inactive';
      devices = devices.filter(d => d.status === statusFilter);
    }

    return {
      success: true,
      action: 'get_devices',
      devices,
      total: devices.length,
    };
  }

  private async handleGetPath(params: Input): Promise<Output> {
    if (!params.siteId) {
      throw new Error('siteId is required for get_path action');
    }

    const pathData = await nmsClient.get<any>(`/sites/${params.siteId}/path`);

    const hops = (pathData.path || []).map((hop: any) => ({
      device: hop.device,
      latency: hop.latency,
    }));

    const totalLatency = hops.reduce((sum: number, hop: any) => sum + (hop.latency || 0), 0);

    return {
      success: true,
      action: 'get_path',
      path: {
        hops,
        totalLatency,
      },
    };
  }
}
