import { z } from 'zod';
import { BaseTool, ToolMetadata } from '../base-tool';
import { nmsClient } from '../../utils/api-client';

const inputSchema = z.object({
  deviceId: z.string(),
  level: z.enum(['debug', 'info', 'warning', 'error', 'critical', 'all']).default('all'),
  startTime: z.string().optional(), // ISO date
  endTime: z.string().optional(), // ISO date
  search: z.string().optional(), // Search in log messages
  count: z.number().min(1).max(1000).default(100),
  page: z.number().min(1).default(1),
});

type Input = z.infer<typeof inputSchema>;

interface DeviceLog {
  id: string;
  timestamp: string;
  level: 'debug' | 'info' | 'warning' | 'error' | 'critical';
  facility: string; // syslog facility
  process?: string;
  message: string;
  raw?: string; // Original log line
}

interface Output {
  success: boolean;
  logs?: DeviceLog[];
  pagination?: {
    total: number;
    page: number;
    count: number;
  };
  error?: {
    message: string;
    code: string;
  };
}

export class GetDeviceLogsTool extends BaseTool<Input, Output> {
  metadata: ToolMetadata = {
    name: 'uisp_get_device_logs',
    description: 'Retrieve system logs from a network device',
    category: 'nms',
  };

  inputSchema = inputSchema;

  protected async run(params: Input): Promise<Output> {
    try {
      const queryParams: any = {
        count: params.count,
        page: params.page,
      };

      if (params.level !== 'all') {
        queryParams.level = params.level;
      }
      if (params.startTime) {
        queryParams.startTime = params.startTime;
      }
      if (params.endTime) {
        queryParams.endTime = params.endTime;
      }
      if (params.search) {
        queryParams.search = params.search;
      }

      // Get device logs - UISP NMS API v2.1 uses count/page pagination
      const response = await nmsClient.get<{
        items: DeviceLog[];
        total: number;
      }>(`/devices/${params.deviceId}/logs`, queryParams);

      return {
        success: true,
        logs: response.items,
        pagination: {
          total: response.total,
          page: params.page,
          count: params.count,
        },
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

      if (error.code === 'NMS_403') {
        return {
          success: false,
          error: {
            message: 'Device does not support log retrieval or access denied',
            code: 'LOGS_NOT_AVAILABLE',
          },
        };
      }

      return {
        success: false,
        error: {
          message: error.message || 'Failed to get device logs',
          code: error.code || 'GET_LOGS_ERROR',
        },
      };
    }
  }
}