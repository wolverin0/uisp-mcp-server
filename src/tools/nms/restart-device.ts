import { z } from 'zod';
import { BaseTool, ToolMetadata } from '../base-tool';
import { nmsClient } from '../../utils/api-client';

const inputSchema = z.object({
  deviceId: z.string(),
  force: z.boolean().default(false),
});

type Input = z.infer<typeof inputSchema>;

interface Output {
  success: boolean;
  message?: string;
  taskId?: string;
  error?: {
    message: string;
    code: string;
  };
}

export class RestartDeviceTool extends BaseTool<Input, Output> {
  metadata: ToolMetadata = {
    name: 'uisp_restart_device',
    description: 'Restart (reboot) a network device',
    category: 'nms',
  };

  inputSchema = inputSchema;

  protected async run(params: Input): Promise<Output> {
    try {
      // Send restart command
      const response = await nmsClient.post<{ taskId?: string }>(
        `/devices/${params.deviceId}/restart`,
        {
          force: params.force,
        }
      );

      return {
        success: true,
        message: `Device ${params.deviceId} restart initiated`,
        taskId: response.taskId,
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

      if (error.code === 'NMS_409') {
        return {
          success: false,
          error: {
            message: 'Device is already restarting or offline',
            code: 'DEVICE_BUSY',
          },
        };
      }

      return {
        success: false,
        error: {
          message: error.message || 'Failed to restart device',
          code: error.code || 'RESTART_DEVICE_ERROR',
        },
      };
    }
  }
}