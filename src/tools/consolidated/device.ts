/**
 * uisp_device - Unified Device Operations Tool
 *
 * Consolidates: get_devices, get_device_details, get_device_statistics,
 * get_device_status, get_device_interfaces, get_device_logs, restart_device
 *
 * Actions:
 * - list: Get all devices (with optional filters)
 * - get: Get device details with optional includes
 * - restart: Restart a device
 * - get_stats: Get device statistics (historical)
 */

import { z } from 'zod';
import { BaseTool, ToolMetadata } from '../base-tool.js';
import { nmsClient } from '../../utils/api-client.js';
import { Device, DeviceStatistics } from '../../types/index.js';

const inputSchema = z.object({
  action: z.enum(['list', 'get', 'restart', 'get_stats'])
    .describe('Operation to perform'),

  // Device ID
  deviceId: z.string().optional().describe('Device ID'),

  // Site filter
  siteId: z.string().optional().describe('Filter by site ID'),

  // List filters
  status: z.enum(['active', 'inactive', 'all']).optional().default('all'),
  model: z.string().optional().describe('Filter by model name'),

  // Include options for get
  include: z.preprocess((val) => {
    if (typeof val === 'string') {
      try { return JSON.parse(val); } catch { return val.split(',').map(s => s.trim()); }
    }
    return val;
  }, z.array(z.enum(['interfaces', 'statistics', 'alerts', 'logs', 'performance'])).optional())
    .describe('Data to include'),

  // Stats options
  interval: z.enum(['hour', 'day', 'week', 'month']).optional().default('hour'),
  startTime: z.string().optional().describe('Start time (ISO)'),
  endTime: z.string().optional().describe('End time (ISO)'),

  // Output format
  format: z.enum(['json', 'markdown', 'concise']).default('json'),
});

type Input = z.infer<typeof inputSchema>;

interface DeviceInterface {
  name: string;
  status: 'up' | 'down';
  speed?: number;
  rxRate: number;
  txRate: number;
  errors: number;
}

interface EnrichedDevice extends Device {
  interfaces?: DeviceInterface[];
  statistics?: DeviceStatistics;
  alerts?: Array<{
    type: string;
    severity: string;
    message: string;
    timestamp: string;
  }>;
  logs?: Array<{
    level: string;
    message: string;
    timestamp: string;
  }>;
  performance?: {
    cpu: number;
    memory: number;
    temperature?: number;
    ping: number;
    packetLoss: number;
  };
  health?: 'healthy' | 'warning' | 'critical';
}

interface Output {
  success: boolean;
  action: string;
  // For list
  devices?: EnrichedDevice[];
  total?: number;
  // For get
  device?: EnrichedDevice;
  // For restart
  restarted?: boolean;
  message?: string;
  // For get_stats
  statistics?: DeviceStatistics;
  // Error
  error?: {
    message: string;
    code: string;
  };
}

export class DeviceTool extends BaseTool<Input, Output> {
  metadata: ToolMetadata = {
    name: 'uisp_device',
    description: `Device operations: list devices, get details, restart, or get statistics.

ACTIONS:
- list: Get all devices with optional filters
- get: Get device details with optional includes (interfaces, statistics, alerts, logs, performance)
- restart: Restart a device
- get_stats: Get historical statistics

DEVICE STATUS:
- active: Device is online and responding
- inactive: Device is offline or unreachable

EXAMPLES:
- List active devices: { action: "list", status: "active" }
- Get device with interfaces: { action: "get", deviceId: "abc123", include: ["interfaces", "performance"] }
- Restart device: { action: "restart", deviceId: "abc123" }
- Get hourly stats: { action: "get_stats", deviceId: "abc123", interval: "hour" }`,
    category: 'nms',
  };

  inputSchema = inputSchema;

  protected async run(params: Input): Promise<Output> {
    try {
      switch (params.action) {
        case 'list':
          return await this.handleList(params);
        case 'get':
          return await this.handleGet(params);
        case 'restart':
          return await this.handleRestart(params);
        case 'get_stats':
          return await this.handleGetStats(params);
        default:
          throw new Error(`Unknown action: ${params.action}`);
      }
    } catch (error: any) {
      return {
        success: false,
        action: params.action,
        error: {
          message: error.message || 'Operation failed',
          code: error.code || 'DEVICE_ERROR',
        },
      };
    }
  }

  private async handleList(params: Input): Promise<Output> {
    const queryParams: any = {};

    if (params.siteId) {
      queryParams.siteId = params.siteId;
    }
    if (params.model) {
      queryParams.model = params.model;
    }

    let devices = await nmsClient.get<Device[]>('/devices', queryParams);

    // Filter by status
    if (params.status && params.status !== 'all') {
      devices = devices.filter(d => d.status === params.status);
    }

    return {
      success: true,
      action: 'list',
      devices,
      total: devices.length,
    };
  }

  private async handleGet(params: Input): Promise<Output> {
    if (!params.deviceId) {
      throw new Error('deviceId is required for get action');
    }

    const device = await nmsClient.get<Device>(`/devices/${params.deviceId}`);
    const enriched: EnrichedDevice = { ...device };

    const includes = params.include || [];

    // Include interfaces
    if (includes.includes('interfaces')) {
      try {
        const interfaces = await nmsClient.get<any[]>(`/devices/${params.deviceId}/interfaces`);
        enriched.interfaces = interfaces.map(iface => ({
          name: iface.name,
          status: iface.status || 'up',
          speed: iface.speed,
          rxRate: iface.rxRate || 0,
          txRate: iface.txRate || 0,
          errors: (iface.rxErrors || 0) + (iface.txErrors || 0),
        }));
      } catch (e) {
        // Interface data may not be available for all devices
      }
    }

    // Include statistics
    if (includes.includes('statistics')) {
      try {
        const stats = await nmsClient.get<DeviceStatistics>(
          `/devices/${params.deviceId}/statistics`,
          { interval: 'hour' }
        );
        enriched.statistics = stats;
      } catch (e) {
        // Stats may not be available
      }
    }

    // Include alerts
    if (includes.includes('alerts')) {
      try {
        const alerts = await nmsClient.get<any[]>(`/devices/${params.deviceId}/alerts?active=true`);
        enriched.alerts = alerts.map(a => ({
          type: a.type,
          severity: a.severity,
          message: a.message,
          timestamp: a.timestamp,
        }));
      } catch (e) {
        enriched.alerts = [];
      }
    }

    // Include logs
    if (includes.includes('logs')) {
      try {
        const logs = await nmsClient.get<any[]>(`/devices/${params.deviceId}/log?limit=50`);
        enriched.logs = logs.map(l => ({
          level: l.level || 'info',
          message: l.message,
          timestamp: l.timestamp,
        }));
      } catch (e) {
        enriched.logs = [];
      }
    }

    // Include performance
    if (includes.includes('performance')) {
      try {
        const perf = await nmsClient.get<any>(`/devices/${params.deviceId}/status`);
        enriched.performance = {
          cpu: perf.cpu || 0,
          memory: perf.memory || 0,
          temperature: perf.temperature,
          ping: perf.ping || 0,
          packetLoss: perf.packetLoss || 0,
        };

        // Determine health
        if (device.status !== 'active' || (enriched.alerts && enriched.alerts.some(a => a.severity === 'critical'))) {
          enriched.health = 'critical';
        } else if (perf.cpu > 90 || perf.memory > 90 || (enriched.alerts && enriched.alerts.length > 0)) {
          enriched.health = 'warning';
        } else {
          enriched.health = 'healthy';
        }
      } catch (e) {
        // Performance data may not be available
      }
    }

    return {
      success: true,
      action: 'get',
      device: enriched,
    };
  }

  private async handleRestart(params: Input): Promise<Output> {
    if (!params.deviceId) {
      throw new Error('deviceId is required for restart action');
    }

    await nmsClient.post(`/devices/${params.deviceId}/restart`, {});

    return {
      success: true,
      action: 'restart',
      restarted: true,
      message: `Device ${params.deviceId} restart initiated. Device will be back online in 1-3 minutes.`,
    };
  }

  private async handleGetStats(params: Input): Promise<Output> {
    if (!params.deviceId) {
      throw new Error('deviceId is required for get_stats action');
    }

    const queryParams: any = {
      interval: params.interval || 'hour',
    };

    if (params.startTime) {
      queryParams.start = params.startTime;
    }
    if (params.endTime) {
      queryParams.end = params.endTime;
    }

    const statistics = await nmsClient.get<DeviceStatistics>(
      `/devices/${params.deviceId}/statistics`,
      queryParams
    );

    return {
      success: true,
      action: 'get_stats',
      statistics,
    };
  }
}
