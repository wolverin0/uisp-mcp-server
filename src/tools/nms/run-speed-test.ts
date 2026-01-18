import { z } from 'zod';
import { BaseTool, ToolMetadata } from '../base-tool';
import { nmsClient } from '../../utils/api-client';

const inputSchema = z.object({
  deviceId: z.string(),
  targetDeviceId: z.string().optional(), // For device-to-device test
  duration: z.number().min(5).max(60).default(10), // seconds
  direction: z.enum(['download', 'upload', 'both']).default('both'),
});

type Input = z.infer<typeof inputSchema>;

interface SpeedTestResult {
  id: string;
  deviceId: string;
  targetDeviceId?: string;
  status: string;
  startTime: string;
  endTime?: string;
  results?: {
    download: {
      speed: number; // Mbps
      transferred: number; // bytes
      duration: number; // seconds
    };
    upload: {
      speed: number; // Mbps
      transferred: number; // bytes
      duration: number; // seconds
    };
    latency: {
      min: number; // ms
      avg: number; // ms
      max: number; // ms
      jitter: number; // ms
    };
    packetLoss: number; // percentage
  };
}

interface Output {
  success: boolean;
  speedTest?: SpeedTestResult;
  error?: {
    message: string;
    code: string;
  };
}

export class RunSpeedTestTool extends BaseTool<Input, Output> {
  metadata: ToolMetadata = {
    name: 'uisp_run_speed_test',
    description: 'Run a speed test from a device to internet or another device',
    category: 'nms',
  };

  inputSchema = inputSchema;

  protected async run(params: Input): Promise<Output> {
    try {
      // Start speed test
      const testData: any = {
        duration: params.duration,
        direction: params.direction,
      };

      if (params.targetDeviceId) {
        testData.targetDeviceId = params.targetDeviceId;
      }

      const response = await nmsClient.post<{ testId: string }>(
        `/devices/${params.deviceId}/speed-tests/start`,
        testData
      );

      // Poll for results (wait for test to complete)
      let attempts = 0;
      const maxAttempts = params.duration + 10; // Give extra time
      let result: SpeedTestResult | null = null;

      while (attempts < maxAttempts) {
        await new Promise(resolve => setTimeout(resolve, 1000)); // Wait 1 second
        
        try {
          result = await nmsClient.get<SpeedTestResult>(
            `/devices/${params.deviceId}/speed-tests/${response.testId}`
          );

          if (result.status === 'completed' || result.status === 'failed') {
            break;
          }
        } catch (error) {
          // Ignore errors during polling
        }
        
        attempts++;
      }

      if (!result) {
        return {
          success: false,
          error: {
            message: 'Speed test timed out',
            code: 'SPEED_TEST_TIMEOUT',
          },
        };
      }

      if (result.status === 'failed') {
        return {
          success: false,
          error: {
            message: 'Speed test failed to complete',
            code: 'SPEED_TEST_FAILED',
          },
        };
      }

      return {
        success: true,
        speedTest: result,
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
          message: error.message || 'Failed to run speed test',
          code: error.code || 'SPEED_TEST_ERROR',
        },
      };
    }
  }
}