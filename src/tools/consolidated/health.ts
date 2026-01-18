/**
 * uisp_health_check - Unified Health Check Tool
 *
 * Consolidates: test_connection, service_health_monitor, network_alert_manager
 *
 * Actions:
 * - test_connection: Test CRM and NMS API connectivity
 * - service_health: Get overall service health status
 * - get_alerts: Get active network alerts
 * - get_outage_summary: Get outage summary statistics
 */

import { z } from 'zod';
import { BaseTool, ToolMetadata } from '../base-tool.js';
import { crmClient, nmsClient } from '../../utils/api-client.js';
import { coerceBool } from '../../utils/zodCoerce.js';

const inputSchema = z.object({
  action: z.enum(['test_connection', 'service_health', 'get_alerts', 'get_outage_summary'])
    .describe('Health check operation to perform'),

  // Connection test options
  checkCrm: coerceBool.optional().default(true),
  checkNms: coerceBool.optional().default(true),

  // Alert options
  severity: z.enum(['info', 'warning', 'critical', 'all']).optional().default('all'),
  acknowledged: coerceBool.optional().default(false),
  limit: z.coerce.number().min(1).max(100).optional().default(50),

  // Outage options
  period: z.enum(['hour', 'day', 'week', 'month']).optional().default('day'),

  // Output format
  format: z.enum(['json', 'markdown', 'concise']).default('json'),
});

type Input = z.infer<typeof inputSchema>;

interface ConnectionStatus {
  service: string;
  connected: boolean;
  latency?: number;
  version?: string;
  error?: string;
}

interface Alert {
  id: string;
  deviceId?: string;
  deviceName?: string;
  siteId?: string;
  siteName?: string;
  type: string;
  severity: 'info' | 'warning' | 'critical';
  message: string;
  timestamp: string;
  acknowledged: boolean;
}

interface HealthSummary {
  overall: 'healthy' | 'degraded' | 'critical';
  crm: {
    status: 'up' | 'down';
    clientCount?: number;
    activeServices?: number;
  };
  nms: {
    status: 'up' | 'down';
    deviceCount?: number;
    activeDevices?: number;
    offlineDevices?: number;
  };
  alerts: {
    critical: number;
    warning: number;
    info: number;
  };
}

interface OutageSummary {
  period: string;
  totalOutages: number;
  resolvedOutages: number;
  activeOutages: number;
  averageDuration: number;
  affectedDevices: number;
  affectedClients: number;
}

interface Output {
  success: boolean;
  action: string;
  // For test_connection
  connections?: ConnectionStatus[];
  allConnected?: boolean;
  // For service_health
  health?: HealthSummary;
  // For get_alerts
  alerts?: Alert[];
  total?: number;
  // For get_outage_summary
  outageSummary?: OutageSummary;
  // Error
  error?: {
    message: string;
    code: string;
  };
}

export class HealthCheckTool extends BaseTool<Input, Output> {
  metadata: ToolMetadata = {
    name: 'uisp_health_check',
    description: `Health checks: test connections, service health, alerts, outage summary.

ACTIONS:
- test_connection: Test CRM and NMS API connectivity
- service_health: Get overall service health status
- get_alerts: Get active network alerts
- get_outage_summary: Get outage statistics

EXAMPLES:
- Test connection: { action: "test_connection", checkCrm: true, checkNms: true }
- Service health: { action: "service_health" }
- Get alerts: { action: "get_alerts", severity: "critical", limit: 10 }
- Outage summary: { action: "get_outage_summary", period: "week" }`,
    category: 'utility',
  };

  inputSchema = inputSchema;

  protected async run(params: Input): Promise<Output> {
    try {
      switch (params.action) {
        case 'test_connection':
          return await this.handleTestConnection(params);
        case 'service_health':
          return await this.handleServiceHealth(params);
        case 'get_alerts':
          return await this.handleGetAlerts(params);
        case 'get_outage_summary':
          return await this.handleGetOutageSummary(params);
        default:
          throw new Error(`Unknown action: ${params.action}`);
      }
    } catch (error: any) {
      return {
        success: false,
        action: params.action,
        error: {
          message: error.message || 'Operation failed',
          code: error.code || 'HEALTH_CHECK_ERROR',
        },
      };
    }
  }

  private async handleTestConnection(params: Input): Promise<Output> {
    const connections: ConnectionStatus[] = [];

    if (params.checkCrm !== false) {
      const start = Date.now();
      try {
        const result = await crmClient.get<any>('/version');
        connections.push({
          service: 'CRM',
          connected: true,
          latency: Date.now() - start,
          version: result.version,
        });
      } catch (error: any) {
        connections.push({
          service: 'CRM',
          connected: false,
          error: error.message,
        });
      }
    }

    if (params.checkNms !== false) {
      const start = Date.now();
      try {
        const result = await nmsClient.get<any>('/nms/version');
        connections.push({
          service: 'NMS',
          connected: true,
          latency: Date.now() - start,
          version: result.version,
        });
      } catch (error: any) {
        connections.push({
          service: 'NMS',
          connected: false,
          error: error.message,
        });
      }
    }

    return {
      success: true,
      action: 'test_connection',
      connections,
      allConnected: connections.every(c => c.connected),
    };
  }

  private async handleServiceHealth(params: Input): Promise<Output> {
    let crmStatus: 'up' | 'down' = 'down';
    let nmsStatus: 'up' | 'down' = 'down';
    let clientCount = 0;
    let activeServices = 0;
    let deviceCount = 0;
    let activeDevices = 0;
    let offlineDevices = 0;
    let criticalAlerts = 0;
    let warningAlerts = 0;
    let infoAlerts = 0;

    // Check CRM
    try {
      const clients = await crmClient.get<any[]>('/clients', { limit: 1 });
      crmStatus = 'up';

      const stats = await crmClient.get<any>('/clients/statistics');
      clientCount = stats.total || 0;
      activeServices = stats.activeServices || 0;
    } catch (error) {
      crmStatus = 'down';
    }

    // Check NMS
    try {
      const devices = await nmsClient.get<any[]>('/devices');
      nmsStatus = 'up';
      deviceCount = devices.length;
      activeDevices = devices.filter((d: any) => d.status === 'active').length;
      offlineDevices = devices.filter((d: any) => d.status !== 'active').length;
    } catch (error) {
      nmsStatus = 'down';
    }

    // Get alerts
    try {
      const alerts = await nmsClient.get<any[]>('/alerts?active=true');
      criticalAlerts = alerts.filter((a: any) => a.severity === 'critical').length;
      warningAlerts = alerts.filter((a: any) => a.severity === 'warning').length;
      infoAlerts = alerts.filter((a: any) => a.severity === 'info').length;
    } catch (error) {
      // Alerts unavailable
    }

    // Determine overall health
    let overall: 'healthy' | 'degraded' | 'critical';
    if (crmStatus === 'down' || nmsStatus === 'down' || criticalAlerts > 0) {
      overall = 'critical';
    } else if (warningAlerts > 5 || offlineDevices > deviceCount * 0.1) {
      overall = 'degraded';
    } else {
      overall = 'healthy';
    }

    return {
      success: true,
      action: 'service_health',
      health: {
        overall,
        crm: {
          status: crmStatus,
          clientCount,
          activeServices,
        },
        nms: {
          status: nmsStatus,
          deviceCount,
          activeDevices,
          offlineDevices,
        },
        alerts: {
          critical: criticalAlerts,
          warning: warningAlerts,
          info: infoAlerts,
        },
      },
    };
  }

  private async handleGetAlerts(params: Input): Promise<Output> {
    const queryParams: any = {
      limit: params.limit || 50,
    };

    if (!params.acknowledged) {
      queryParams.acknowledged = false;
    }

    const result = await nmsClient.get<any[]>('/alerts', queryParams);

    let alerts: Alert[] = result.map(a => ({
      id: a.id,
      deviceId: a.deviceId,
      deviceName: a.deviceName,
      siteId: a.siteId,
      siteName: a.siteName,
      type: a.type,
      severity: a.severity || 'info',
      message: a.message,
      timestamp: a.timestamp,
      acknowledged: a.acknowledged || false,
    }));

    // Filter by severity
    if (params.severity && params.severity !== 'all') {
      alerts = alerts.filter(a => a.severity === params.severity);
    }

    return {
      success: true,
      action: 'get_alerts',
      alerts,
      total: alerts.length,
    };
  }

  private async handleGetOutageSummary(params: Input): Promise<Output> {
    const now = new Date();
    let startTime: Date;

    switch (params.period) {
      case 'hour':
        startTime = new Date(now.getTime() - 60 * 60 * 1000);
        break;
      case 'day':
        startTime = new Date(now.getTime() - 24 * 60 * 60 * 1000);
        break;
      case 'week':
        startTime = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
        break;
      case 'month':
        startTime = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
        break;
      default:
        startTime = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    }

    const result = await nmsClient.get<any[]>('/outages', {
      start: startTime.toISOString(),
      end: now.toISOString(),
    });

    const outages = result || [];
    const resolved = outages.filter(o => o.endTime);
    const active = outages.filter(o => !o.endTime);

    const durations = resolved.map(o => {
      const start = new Date(o.startTime).getTime();
      const end = new Date(o.endTime).getTime();
      return (end - start) / 1000 / 60; // minutes
    });

    const averageDuration = durations.length > 0
      ? durations.reduce((sum, d) => sum + d, 0) / durations.length
      : 0;

    const affectedDevices = new Set(outages.map(o => o.deviceId)).size;

    return {
      success: true,
      action: 'get_outage_summary',
      outageSummary: {
        period: params.period || 'day',
        totalOutages: outages.length,
        resolvedOutages: resolved.length,
        activeOutages: active.length,
        averageDuration: Math.round(averageDuration),
        affectedDevices,
        affectedClients: 0, // Would need client mapping
      },
    };
  }
}
