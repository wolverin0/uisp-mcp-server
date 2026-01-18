import { z } from 'zod';
import { BaseTool, ToolMetadata } from '../base-tool';
import { nmsClient } from '../../utils/api-client';
import { Device } from '../../types';

const inputSchema = z.object({
  siteId: z.string().optional(),
  type: z.string().optional(), // e.g., 'airmax', 'edgerouter', etc.
  status: z.enum(['active', 'inactive', 'disconnected', 'all']).default('all'),
  withInterfaces: z.boolean().default(false),
});

type Input = z.infer<typeof inputSchema>;

interface ExtendedDevice extends Device {
  type: string;
  role: string;
  mode?: string;
  cpu?: number;
  ram?: number;
  interfaces?: any[];
  statistics?: {
    signal?: number;
    throughput?: {
      download: number;
      upload: number;
    };
    latency?: number;
  };
}

interface Output {
  success: boolean;
  devices?: ExtendedDevice[];
  total?: number;
  error?: {
    message: string;
    code: string;
  };
}

export class GetDevicesTool extends BaseTool<Input, Output> {
  metadata: ToolMetadata = {
    name: 'uisp_get_devices',
    description: 'Get all devices from NMS with various filters',
    category: 'nms',
  };

  inputSchema = inputSchema;

  protected async run(params: Input): Promise<Output> {
    try {
      const queryParams: any = {};

      if (params.siteId) {
        queryParams.siteId = params.siteId;
      }

      if (params.type) {
        queryParams.type = params.type;
      }

      if (params.withInterfaces) {
        queryParams.withInterfaces = true;
      }

      // Get devices - UISP NMS API v2.1 returns ALL devices, no pagination
      const devices = await nmsClient.get<ExtendedDevice[]>('/devices', queryParams);

      // Filter by status if needed
      let filteredDevices = devices;
      if (params.status !== 'all') {
        filteredDevices = devices.filter(device => {
          switch (params.status) {
            case 'active':
              return device.status === 'active';
            case 'inactive':
              return device.status === 'inactive';
            case 'disconnected':
              return device.status === 'disconnected';
            default:
              return true;
          }
        });
      }

      return {
        success: true,
        devices: filteredDevices,
        total: filteredDevices.length,
      };
    } catch (error: any) {
      return {
        success: false,
        error: {
          message: error.message || 'Failed to get devices',
          code: error.code || 'GET_DEVICES_ERROR',
        },
      };
    }
  }
}