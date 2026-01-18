import { z } from 'zod';
import { BaseTool, ToolMetadata } from '../base-tool';
import { nmsClient } from '../../utils/api-client';

const inputSchema = z.object({
  deviceId: z.string(),
  interfaceName: z.string(),
  testType: z.enum(['tdr', 'basic', 'extended']).default('tdr'), // Time Domain Reflectometry
});

type Input = z.infer<typeof inputSchema>;

interface CableTestResult {
  id: string;
  deviceId: string;
  interfaceName: string;
  testType: string;
  status: 'running' | 'completed' | 'failed';
  startTime: string;
  endTime?: string;
  results?: {
    overall: 'pass' | 'fail' | 'warning';
    cableStatus: 'ok' | 'open' | 'short' | 'mismatch' | 'unknown';
    pairs: Array<{
      pair: string; // e.g., "1-2", "3-6", "4-5", "7-8"
      status: 'ok' | 'open' | 'short' | 'crossed' | 'unknown';
      length?: number; // meters
      resistance?: number; // ohms
      impedance?: number; // ohms
      attenuation?: number; // dB
      crosstalk?: number; // dB
      fault?: {
        type: string;
        distance: number; // meters
        severity: 'critical' | 'warning' | 'info';
      };
    }>;
    cableType?: string; // e.g., "CAT5e", "CAT6", "CAT6a"
    estimatedLength?: number; // meters
    maxSpeed?: number; // Mbps
    recommendations?: string[];
  };
  error?: string;
}

interface Output {
  success: boolean;
  test?: CableTestResult;
  message?: string;
  error?: {
    message: string;
    code: string;
  };
}

export class RunCableTestTool extends BaseTool<Input, Output> {
  metadata: ToolMetadata = {
    name: 'uisp_run_cable_test',
    description: 'Run cable diagnostics test on ethernet interface',
    category: 'nms',
  };

  inputSchema = inputSchema;

  protected async run(params: Input): Promise<Output> {
    try {
      // Verify device and interface exist
      const interfaces = await nmsClient.get<any[]>(
        `/devices/${params.deviceId}/interfaces`
      );

      const iface = interfaces.find(i => i.name === params.interfaceName);
      if (!iface) {
        return {
          success: false,
          error: {
            message: `Interface ${params.interfaceName} not found on device`,
            code: 'INTERFACE_NOT_FOUND',
          },
        };
      }

      // Check if interface is ethernet
      if (iface.type !== 'ethernet') {
        return {
          success: false,
          error: {
            message: `Cable test can only be run on ethernet interfaces`,
            code: 'INVALID_INTERFACE_TYPE',
          },
        };
      }

      // Start cable test
      const testData = {
        interfaceName: params.interfaceName,
        testType: params.testType,
      };

      const response = await nmsClient.post<{ testId: string }>(
        `/devices/${params.deviceId}/cable-test`,
        testData
      );

      // Poll for results
      let attempts = 0;
      const maxAttempts = 30; // 30 seconds max
      let result: CableTestResult | null = null;

      while (attempts < maxAttempts) {
        await new Promise(resolve => setTimeout(resolve, 1000)); // Wait 1 second
        
        try {
          result = await nmsClient.get<CableTestResult>(
            `/devices/${params.deviceId}/cable-tests/${response.testId}`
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
            message: 'Cable test timed out',
            code: 'CABLE_TEST_TIMEOUT',
          },
        };
      }

      if (result.status === 'failed') {
        return {
          success: false,
          error: {
            message: result.error || 'Cable test failed to complete',
            code: 'CABLE_TEST_FAILED',
          },
        };
      }

      // Generate message based on results
      let message = `Cable test completed on ${params.interfaceName}. `;
      if (result.results) {
        message += `Status: ${result.results.cableStatus}. `;
        if (result.results.estimatedLength) {
          message += `Length: ${result.results.estimatedLength}m. `;
        }
        if (result.results.overall === 'fail') {
          message += 'Issues detected. Check detailed results.';
        } else if (result.results.overall === 'warning') {
          message += 'Minor issues detected.';
        } else {
          message += 'Cable is functioning properly.';
        }
      }

      return {
        success: true,
        test: result,
        message,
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

      if (error.code === 'NMS_501') {
        return {
          success: false,
          error: {
            message: 'Cable test not supported on this device',
            code: 'NOT_SUPPORTED',
          },
        };
      }

      return {
        success: false,
        error: {
          message: error.message || 'Failed to run cable test',
          code: error.code || 'CABLE_TEST_ERROR',
        },
      };
    }
  }
}