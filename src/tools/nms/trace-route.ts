import { z } from 'zod';
import { BaseTool, ToolMetadata } from '../base-tool';
import { nmsClient } from '../../utils/api-client';

const inputSchema = z.object({
  deviceId: z.string(),
  target: z.string(), // IP address or hostname
  protocol: z.enum(['icmp', 'udp', 'tcp']).default('icmp'),
  maxHops: z.number().min(1).max(64).default(30),
  timeout: z.number().min(1).max(10).default(3), // seconds per hop
});

type Input = z.infer<typeof inputSchema>;

interface TraceRouteHop {
  hop: number;
  hostname?: string;
  ip?: string;
  rtt: number[]; // Round trip times in ms
  loss: number; // Packet loss percentage
  sent: number;
  received: number;
}

interface TraceRouteResult {
  id: string;
  deviceId: string;
  target: string;
  targetIp?: string;
  status: 'running' | 'completed' | 'failed';
  hops: TraceRouteHop[];
  summary: {
    totalHops: number;
    reachable: boolean;
    avgLatency: number; // ms
    packetLoss: number; // percentage
  };
  startTime: string;
  endTime?: string;
}

interface Output {
  success: boolean;
  traceRoute?: TraceRouteResult;
  error?: {
    message: string;
    code: string;
  };
}

export class TraceRouteTool extends BaseTool<Input, Output> {
  metadata: ToolMetadata = {
    name: 'uisp_trace_route',
    description: 'Run a trace route from a device to a target IP/hostname',
    category: 'nms',
  };

  inputSchema = inputSchema;

  protected async run(params: Input): Promise<Output> {
    try {
      // Start trace route
      const response = await nmsClient.post<{ traceId: string }>(
        `/devices/${params.deviceId}/trace-route`,
        {
          target: params.target,
          protocol: params.protocol,
          maxHops: params.maxHops,
          timeout: params.timeout,
        }
      );

      // Poll for results
      let attempts = 0;
      const maxAttempts = params.maxHops * params.timeout + 10; // Give extra time
      let result: TraceRouteResult | null = null;

      while (attempts < maxAttempts) {
        await new Promise(resolve => setTimeout(resolve, 1000)); // Wait 1 second
        
        try {
          result = await nmsClient.get<TraceRouteResult>(
            `/devices/${params.deviceId}/trace-routes/${response.traceId}`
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
            message: 'Trace route timed out',
            code: 'TRACE_ROUTE_TIMEOUT',
          },
        };
      }

      if (result.status === 'failed') {
        return {
          success: false,
          error: {
            message: 'Trace route failed to complete',
            code: 'TRACE_ROUTE_FAILED',
          },
        };
      }

      return {
        success: true,
        traceRoute: result,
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
          message: error.message || 'Failed to run trace route',
          code: error.code || 'TRACE_ROUTE_ERROR',
        },
      };
    }
  }
}