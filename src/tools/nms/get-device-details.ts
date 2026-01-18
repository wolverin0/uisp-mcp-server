import { z } from 'zod';
import { BaseTool, ToolMetadata } from '../base-tool';
import { nmsClient } from '../../utils/api-client';

const inputSchema = z.object({
  deviceId: z.string(),
  includeInterfaces: z.boolean().default(true),
  includeStatistics: z.boolean().default(true),
});

type Input = z.infer<typeof inputSchema>;

interface DeviceDetail {
  id: string;
  name: string;
  modelName: string;
  mac: string;
  ip: string;
  status: string;
  firmwareVersion: string;
  uptime: number;
  lastSeen: string;
  cpu: number;
  ram: number;
  site: {
    id: string;
    name: string;
  };
  interfaces?: any[];
  statistics?: {
    signal?: number;
    noise?: number;
    txRate?: number;
    rxRate?: number;
    throughput?: {
      download: number;
      upload: number;
    };
    latency?: number;
    packetLoss?: number;
  };
  configuration?: any;
}

interface Output {
  success: boolean;
  device?: DeviceDetail;
  error?: {
    message: string;
    code: string;
  };
}

export class GetDeviceDetailsTool extends BaseTool<Input, Output> {
  metadata: ToolMetadata = {
    name: 'uisp_get_device_details',
    description: 'Get detailed information about a specific device',
    category: 'nms',
  };

  inputSchema = inputSchema;

  protected async run(params: Input): Promise<Output> {
    try {
      const queryParams: any = {};
      
      if (params.includeInterfaces) {
        queryParams.withInterfaces = true;
      }
      
      if (params.includeStatistics) {
        queryParams.withStatistics = true;
      }

      // Get device details
      const device = await nmsClient.get<DeviceDetail>(
        `/devices/${params.deviceId}/detail`,
        queryParams
      );

      return {
        success: true,
        device,
      };
    } catch (error: any) {
      if (error.code === 'NMS_404') {
        return {
          success: false,
          error: {
            message: `Device with ID ${params.deviceId} not found`,
            code: 'DEVICE_NOT_FOUND',
          },
        };
      }

      return {
        success: false,
        error: {
          message: error.message || 'Failed to get device details',
          code: error.code || 'GET_DEVICE_DETAILS_ERROR',
        },
      };
    }
  }
}