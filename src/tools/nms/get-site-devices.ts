import { z } from 'zod';
import { BaseTool, ToolMetadata } from '../base-tool';
import { nmsClient } from '../../utils/api-client';

const inputSchema = z.object({
  siteId: z.string(),
  includeStatistics: z.boolean().default(false),
});

type Input = z.infer<typeof inputSchema>;

interface SiteDevice {
  id: string;
  name: string;
  type: string;
  model: string;
  role: string;
  status: 'active' | 'inactive' | 'disconnected';
  ipAddress: string;
  macAddress: string;
  firmware: string;
  uptime?: number; // seconds
  lastSeen?: string;
  statistics?: {
    cpu: number; // percentage
    memory: number; // percentage
    temperature?: number; // celsius
    voltage?: number;
    ping: number; // ms
    signal?: number; // dBm for wireless
    txRate?: number; // Mbps
    rxRate?: number; // Mbps
  };
  interfaces?: Array<{
    name: string;
    type: string;
    status: 'up' | 'down';
    speed?: number; // Mbps
    rxBytes: number;
    txBytes: number;
  }>;
  connections?: Array<{
    remoteDeviceId: string;
    remoteDeviceName: string;
    localInterface: string;
    remoteInterface: string;
    type: 'ethernet' | 'wireless';
    quality?: number; // percentage
  }>;
}

interface Output {
  success: boolean;
  devices?: SiteDevice[];
  summary?: {
    total: number;
    active: number;
    inactive: number;
    disconnected: number;
    byType: Record<string, number>;
    byRole: Record<string, number>;
  };
  error?: {
    message: string;
    code: string;
  };
}

export class GetSiteDevicesTool extends BaseTool<Input, Output> {
  metadata: ToolMetadata = {
    name: 'uisp_get_site_devices',
    description: 'Get all devices at a specific site with detailed information',
    category: 'nms',
  };

  inputSchema = inputSchema;

  protected async run(params: Input): Promise<Output> {
    try {
      // Build query parameters - only siteId supported for /devices endpoint
      const queryParams: any = {
        siteId: params.siteId,
      };

      // Get devices at site
      const devices = await nmsClient.get<SiteDevice[]>(
        '/devices',
        queryParams
      );

      // Calculate summary
      const summary = {
        total: devices.length,
        active: devices.filter(d => d.status === 'active').length,
        inactive: devices.filter(d => d.status === 'inactive').length,
        disconnected: devices.filter(d => d.status === 'disconnected').length,
        byType: {} as Record<string, number>,
        byRole: {} as Record<string, number>,
      };

      // Count by type and role if available
      devices.forEach(device => {
        if (device.type) {
          summary.byType[device.type] = (summary.byType[device.type] || 0) + 1;
        }
        if (device.role) {
          summary.byRole[device.role] = (summary.byRole[device.role] || 0) + 1;
        }
      });

      return {
        success: true,
        devices,
        summary,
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
          message: error.message || 'Failed to get site devices',
          code: error.code || 'GET_SITE_DEVICES_ERROR',
        },
      };
    }
  }
}