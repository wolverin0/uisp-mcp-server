import { z } from 'zod';
import { BaseTool, ToolMetadata } from '../base-tool';
import { nmsClient } from '../../utils/api-client';
import { DeviceStatistics } from '../../types';

const inputSchema = z.object({
  deviceId: z.string(),
  interval: z.enum(['hour', 'day', 'week', 'month', 'year']).default('hour'),
  startTime: z.string().optional(), // ISO date
  endTime: z.string().optional(),   // ISO date
});

type Input = z.infer<typeof inputSchema>;

interface ExtendedStatistics extends DeviceStatistics {
  timestamps: string[];
  values: {
    cpu: number[];
    memory: number[];
    ping: number[];
    interfaces: {
      [interfaceName: string]: {
        rxBytes: number[];
        txBytes: number[];
        rxRate: number[];
        txRate: number[];
        errors: number[];
        drops: number[];
      };
    };
  };
}

interface Output {
  success: boolean;
  statistics?: ExtendedStatistics;
  error?: {
    message: string;
    code: string;
  };
}

export class GetDeviceStatisticsTool extends BaseTool<Input, Output> {
  metadata: ToolMetadata = {
    name: 'uisp_get_device_statistics',
    description: 'Get historical statistics for a device',
    category: 'nms',
  };

  inputSchema = inputSchema;

  protected async run(params: Input): Promise<Output> {
    try {
      const queryParams: any = {
        interval: params.interval,
      };

      if (params.startTime) {
        queryParams.startTime = params.startTime;
      }
      if (params.endTime) {
        queryParams.endTime = params.endTime;
      }

      // Get device statistics
      const statistics = await nmsClient.get<ExtendedStatistics>(
        `/devices/${params.deviceId}/statistics`,
        queryParams
      );

      return {
        success: true,
        statistics,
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
          message: error.message || 'Failed to get device statistics',
          code: error.code || 'GET_STATISTICS_ERROR',
        },
      };
    }
  }
}