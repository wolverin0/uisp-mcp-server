import { z } from 'zod';
import { BaseTool, ToolMetadata } from '../base-tool';
import { nmsClient } from '../../utils/api-client';

const inputSchema = z.object({
  deviceId: z.string(),
  includeInterfaces: z.boolean().default(true),
  includeAlerts: z.boolean().default(true),
  includePerformance: z.boolean().default(true),
});

type Input = z.infer<typeof inputSchema>;

interface InterfaceStatus {
  name: string;
  status: 'up' | 'down' | 'unknown';
  speed?: number; // Mbps
  rxRate: number; // Mbps
  txRate: number; // Mbps
  errors: number;
  drops: number;
}

interface Alert {
  id: string;
  type: string;
  severity: 'critical' | 'warning' | 'info';
  message: string;
  timestamp: string;
  acknowledged: boolean;
}

interface PerformanceMetrics {
  cpu: {
    usage: number; // percentage
    temperature?: number; // Celsius
    cores?: number;
  };
  memory: {
    total: number; // MB
    used: number; // MB
    free: number; // MB
    usage: number; // percentage
  };
  disk?: {
    total: number; // GB
    used: number; // GB
    free: number; // GB
    usage: number; // percentage
  };
  uptime: number; // seconds
  loadAverage?: number[];
  processes?: number;
}

interface DeviceStatus {
  deviceId: string;
  name: string;
  model: string;
  status: 'online' | 'offline' | 'degraded' | 'unknown';
  health: 'healthy' | 'warning' | 'critical';
  lastSeen: string;
  uptime?: number; // seconds
  restartRequired: boolean;
  firmwareUpdate?: {
    available: boolean;
    currentVersion: string;
    latestVersion?: string;
  };
  connection: {
    ping: number; // ms
    packetLoss: number; // percentage
    jitter?: number; // ms
  };
  interfaces?: InterfaceStatus[];
  alerts?: Alert[];
  performance?: PerformanceMetrics;
  services?: Array<{
    name: string;
    status: 'running' | 'stopped' | 'error';
    uptime?: number;
  }>;
  timestamp: string;
}

interface Output {
  success: boolean;
  status?: DeviceStatus;
  error?: {
    message: string;
    code: string;
  };
}

export class GetDeviceStatusTool extends BaseTool<Input, Output> {
  metadata: ToolMetadata = {
    name: 'uisp_get_device_status',
    description: 'Get real-time status and health information for a device',
    category: 'nms',
  };

  inputSchema = inputSchema;

  protected async run(params: Input): Promise<Output> {
    try {
      // Get device basic info
      const device = await nmsClient.get<any>(`/devices/${params.deviceId}`);

      // Get real-time status
      const status = await nmsClient.get<any>(`/devices/${params.deviceId}/status`);

      // Build device status object
      const deviceStatus: DeviceStatus = {
        deviceId: params.deviceId,
        name: device.name,
        model: device.model,
        status: status.status || 'unknown',
        health: status.health || 'healthy',
        lastSeen: status.lastSeen || new Date().toISOString(),
        uptime: status.uptime,
        restartRequired: status.restartRequired || false,
        firmwareUpdate: status.firmwareUpdate,
        connection: {
          ping: status.ping || 0,
          packetLoss: status.packetLoss || 0,
          jitter: status.jitter,
        },
        services: status.services,
        timestamp: new Date().toISOString(),
      };

      // Get interface status if requested
      if (params.includeInterfaces) {
        const interfaces = await nmsClient.get<any[]>(
          `/devices/${params.deviceId}/interfaces/status`
        );
        deviceStatus.interfaces = interfaces.map(iface => ({
          name: iface.name,
          status: iface.status,
          speed: iface.speed,
          rxRate: iface.rxRate || 0,
          txRate: iface.txRate || 0,
          errors: (iface.rxErrors || 0) + (iface.txErrors || 0),
          drops: (iface.rxDropped || 0) + (iface.txDropped || 0),
        }));
      }

      // Get alerts if requested
      if (params.includeAlerts) {
        const alerts = await nmsClient.get<Alert[]>(
          `/devices/${params.deviceId}/alerts?active=true`
        );
        deviceStatus.alerts = alerts;
      }

      // Get performance metrics if requested
      if (params.includePerformance) {
        const performance = await nmsClient.get<any>(
          `/devices/${params.deviceId}/performance/current`
        );
        deviceStatus.performance = {
          cpu: {
            usage: performance.cpu?.usage || 0,
            temperature: performance.cpu?.temperature,
            cores: performance.cpu?.cores,
          },
          memory: {
            total: performance.memory?.total || 0,
            used: performance.memory?.used || 0,
            free: performance.memory?.free || 0,
            usage: performance.memory?.usage || 0,
          },
          disk: performance.disk,
          uptime: performance.uptime || status.uptime || 0,
          loadAverage: performance.loadAverage,
          processes: performance.processes,
        };
      }

      // Determine overall health based on various factors
      if (deviceStatus.status === 'offline') {
        deviceStatus.health = 'critical';
      } else if (deviceStatus.alerts?.some(a => a.severity === 'critical')) {
        deviceStatus.health = 'critical';
      } else if (deviceStatus.alerts?.some(a => a.severity === 'warning')) {
        deviceStatus.health = 'warning';
      } else if (deviceStatus.performance) {
        if (deviceStatus.performance.cpu.usage > 90 || 
            deviceStatus.performance.memory.usage > 90) {
          deviceStatus.health = 'warning';
        }
      }

      return {
        success: true,
        status: deviceStatus,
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
          message: error.message || 'Failed to get device status',
          code: error.code || 'GET_STATUS_ERROR',
        },
      };
    }
  }
}