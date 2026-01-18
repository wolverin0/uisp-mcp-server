/**
 * uisp_diagnostics - Unified Network Diagnostics Tool
 *
 * Consolidates: run_speed_test, trace_route, get_outages, get_dhcp_leases,
 * get_link_quality, get_traffic_flow, run_cable_test
 *
 * Actions:
 * - speed_test: Run speed test on a device
 * - trace_route: Trace route to a host
 * - cable_test: Run cable test on a port
 * - get_outages: Get current/recent outages
 * - get_link_quality: Get link quality metrics
 */

import { z } from 'zod';
import { BaseTool, ToolMetadata } from '../base-tool.js';
import { nmsClient } from '../../utils/api-client.js';
import { SpeedTest } from '../../types/index.js';
import { coerceBool } from '../../utils/zodCoerce.js';

const inputSchema = z.object({
  action: z.enum(['speed_test', 'trace_route', 'cable_test', 'get_outages', 'get_link_quality'])
    .describe('Diagnostic operation to perform'),

  // Device ID (for most operations)
  deviceId: z.string().optional().describe('Device ID'),

  // Speed test options
  duration: z.coerce.number().min(5).max(60).optional().default(10)
    .describe('Speed test duration in seconds'),
  direction: z.enum(['download', 'upload', 'both']).optional().default('both'),

  // Trace route options
  targetHost: z.string().optional().describe('Target host for trace route'),
  maxHops: z.coerce.number().min(1).max(64).optional().default(30),

  // Cable test options
  port: z.string().optional().describe('Port name for cable test'),

  // Outage options
  siteId: z.string().optional().describe('Filter outages by site'),
  includeResolved: coerceBool.optional().default(false),
  limit: z.coerce.number().min(1).max(100).optional().default(20),

  // Output format
  format: z.enum(['json', 'markdown', 'concise']).default('json'),
});

type Input = z.infer<typeof inputSchema>;

interface Outage {
  id: string;
  deviceId?: string;
  deviceName?: string;
  siteId?: string;
  siteName?: string;
  startTime: string;
  endTime?: string;
  duration?: number;
  resolved: boolean;
  type: string;
}

interface LinkQuality {
  signalStrength: number;
  noiseFloor: number;
  snr: number;
  txRate: number;
  rxRate: number;
  ccq?: number;
  distance?: number;
  frequency?: number;
}

interface Output {
  success: boolean;
  action: string;
  // For speed_test
  speedTest?: SpeedTest;
  // For trace_route
  traceRoute?: {
    target: string;
    hops: Array<{
      hop: number;
      ip?: string;
      hostname?: string;
      latency?: number;
      status: 'success' | 'timeout' | 'unreachable';
    }>;
    reachable: boolean;
  };
  // For cable_test
  cableTest?: {
    port: string;
    status: 'ok' | 'open' | 'short' | 'error';
    length?: number;
    pairs?: Array<{
      pair: string;
      status: string;
      length?: number;
    }>;
  };
  // For get_outages
  outages?: Outage[];
  total?: number;
  // For get_link_quality
  linkQuality?: LinkQuality;
  // Error
  error?: {
    message: string;
    code: string;
  };
}

export class DiagnosticsTool extends BaseTool<Input, Output> {
  metadata: ToolMetadata = {
    name: 'uisp_diagnostics',
    description: `Network diagnostics: speed tests, trace routes, cable tests, outages.

ACTIONS:
- speed_test: Run bandwidth test on a device (requires deviceId)
- trace_route: Trace route to a host (requires deviceId, targetHost)
- cable_test: Test cable on a port (requires deviceId, port)
- get_outages: Get current/recent network outages
- get_link_quality: Get wireless link quality (requires deviceId)

EXAMPLES:
- Speed test: { action: "speed_test", deviceId: "abc123", duration: 15, direction: "both" }
- Trace route: { action: "trace_route", deviceId: "abc123", targetHost: "8.8.8.8" }
- Get outages: { action: "get_outages", includeResolved: false, limit: 10 }
- Link quality: { action: "get_link_quality", deviceId: "abc123" }`,
    category: 'nms',
  };

  inputSchema = inputSchema;

  protected async run(params: Input): Promise<Output> {
    try {
      switch (params.action) {
        case 'speed_test':
          return await this.handleSpeedTest(params);
        case 'trace_route':
          return await this.handleTraceRoute(params);
        case 'cable_test':
          return await this.handleCableTest(params);
        case 'get_outages':
          return await this.handleGetOutages(params);
        case 'get_link_quality':
          return await this.handleGetLinkQuality(params);
        default:
          throw new Error(`Unknown action: ${params.action}`);
      }
    } catch (error: any) {
      return {
        success: false,
        action: params.action,
        error: {
          message: error.message || 'Operation failed',
          code: error.code || 'DIAGNOSTICS_ERROR',
        },
      };
    }
  }

  private async handleSpeedTest(params: Input): Promise<Output> {
    if (!params.deviceId) {
      throw new Error('deviceId is required for speed_test action');
    }

    const result = await nmsClient.post<SpeedTest>(`/devices/${params.deviceId}/speedtest`, {
      duration: params.duration || 10,
      direction: params.direction || 'both',
    });

    return {
      success: true,
      action: 'speed_test',
      speedTest: result,
    };
  }

  private async handleTraceRoute(params: Input): Promise<Output> {
    if (!params.deviceId) {
      throw new Error('deviceId is required for trace_route action');
    }
    if (!params.targetHost) {
      throw new Error('targetHost is required for trace_route action');
    }

    const result = await nmsClient.post<any>(`/devices/${params.deviceId}/traceroute`, {
      target: params.targetHost,
      maxHops: params.maxHops || 30,
    });

    const hops = (result.hops || []).map((hop: any, index: number) => ({
      hop: index + 1,
      ip: hop.ip,
      hostname: hop.hostname,
      latency: hop.rtt,
      status: hop.ip ? 'success' : (hop.timeout ? 'timeout' : 'unreachable'),
    }));

    return {
      success: true,
      action: 'trace_route',
      traceRoute: {
        target: params.targetHost,
        hops,
        reachable: result.reachable ?? (hops.length > 0 && hops[hops.length - 1].status === 'success'),
      },
    };
  }

  private async handleCableTest(params: Input): Promise<Output> {
    if (!params.deviceId) {
      throw new Error('deviceId is required for cable_test action');
    }
    if (!params.port) {
      throw new Error('port is required for cable_test action');
    }

    const result = await nmsClient.post<any>(`/devices/${params.deviceId}/cable-test`, {
      port: params.port,
    });

    return {
      success: true,
      action: 'cable_test',
      cableTest: {
        port: params.port,
        status: result.status || 'unknown',
        length: result.length,
        pairs: result.pairs,
      },
    };
  }

  private async handleGetOutages(params: Input): Promise<Output> {
    const queryParams: any = {
      count: params.limit || 20,  // NMS API uses 'count' not 'limit'
      page: 1,  // Required by NMS API
    };

    if (params.siteId) {
      queryParams.siteId = params.siteId;
    }
    // Note: 'resolved' filter not supported by NMS API - filter client-side if needed

    const response = await nmsClient.get<any>('/outages', queryParams);
    // NMS returns { items: [...], pagination: {...} }
    const outages = Array.isArray(response) ? response : (response.items || []);

    let enrichedOutages: Outage[] = outages.map(o => ({
      id: o.id,
      deviceId: o.deviceId,
      deviceName: o.deviceName,
      siteId: o.siteId,
      siteName: o.siteName,
      startTime: o.startTime,
      endTime: o.endTime,
      duration: o.endTime
        ? Math.floor((new Date(o.endTime).getTime() - new Date(o.startTime).getTime()) / 1000 / 60)
        : undefined,
      resolved: !!o.endTime,
      type: o.type || 'unknown',
    }));

    // Client-side filter for resolved flag
    if (!params.includeResolved) {
      enrichedOutages = enrichedOutages.filter(o => !o.resolved);
    }

    return {
      success: true,
      action: 'get_outages',
      outages: enrichedOutages,
      total: enrichedOutages.length,
    };
  }

  private async handleGetLinkQuality(params: Input): Promise<Output> {
    if (!params.deviceId) {
      throw new Error('deviceId is required for get_link_quality action');
    }

    const result = await nmsClient.get<any>(`/devices/${params.deviceId}/link-quality`);

    return {
      success: true,
      action: 'get_link_quality',
      linkQuality: {
        signalStrength: result.signal || 0,
        noiseFloor: result.noise || 0,
        snr: result.snr || (result.signal - result.noise) || 0,
        txRate: result.txRate || 0,
        rxRate: result.rxRate || 0,
        ccq: result.ccq,
        distance: result.distance,
        frequency: result.frequency,
      },
    };
  }
}
