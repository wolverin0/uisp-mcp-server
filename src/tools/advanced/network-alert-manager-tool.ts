import { z } from 'zod';
import { BaseTool } from '../base-tool.js';
import { ToolMetadata } from '../../types/index.js';
import { apiClient } from '../../utils/api-client.js';
import { logger } from '../../utils/logger.js';

export const networkAlertManagerSchema = z.object({
  action: z.enum(['get', 'create', 'update', 'delete', 'test']).describe('Alert action'),
  alertId: z.string().optional().describe('Alert ID (for update/delete)'),
  alertConfig: z.object({
    name: z.string().describe('Alert name'),
    type: z.enum(['device_down', 'high_latency', 'packet_loss', 'bandwidth', 'wireless_signal']),
    enabled: z.boolean().default(true),
    thresholds: z.object({
      critical: z.number().optional(),
      warning: z.number().optional(),
      duration: z.number().optional().describe('Duration in minutes before triggering'),
    }).optional(),
    targets: z.object({
      deviceIds: z.array(z.string()).optional(),
      siteIds: z.array(z.string()).optional(),
      tags: z.array(z.string()).optional(),
    }).optional(),
    notifications: z.object({
      email: z.array(z.string()).optional(),
      webhook: z.string().optional(),
      sms: z.array(z.string()).optional(),
    }).optional(),
  }).optional(),
  testData: z.object({
    deviceId: z.string(),
    value: z.number(),
  }).optional().describe('Test data for alert testing'),
});

type NetworkAlertManagerInput = z.infer<typeof networkAlertManagerSchema>;

interface Alert {
  id: string;
  name: string;
  type: string;
  enabled: boolean;
  thresholds: any;
  targets: any;
  notifications: any;
  createdAt: string;
  lastTriggered?: string;
  triggerCount: number;
}

interface AlertEvent {
  alertId: string;
  alertName: string;
  severity: 'critical' | 'warning';
  deviceId?: string;
  deviceName?: string;
  siteId?: string;
  siteName?: string;
  value: number;
  threshold: number;
  message: string;
  timestamp: string;
}

export class NetworkAlertManagerTool extends BaseTool<NetworkAlertManagerInput> {
  metadata: ToolMetadata = {
    name: 'uisp_network_alert_manager',
    description: 'Manage network monitoring alerts for devices, sites, and performance metrics',
  };

  inputSchema = networkAlertManagerSchema;

  // In-memory alert storage (in production, this would be in a database)
  private static alerts: Map<string, Alert> = new Map();
  private static alertEvents: AlertEvent[] = [];

  protected async run(params: NetworkAlertManagerInput): Promise<any> {
    logger.info('Network alert manager action', { action: params.action });
    
    try {
      switch (params.action) {
        case 'get':
          return this.getAlerts();
          
        case 'create':
          if (!params.alertConfig) {
            throw new Error('alertConfig is required for create action');
          }
          return this.createAlert(params.alertConfig);
          
        case 'update':
          if (!params.alertId || !params.alertConfig) {
            throw new Error('alertId and alertConfig are required for update action');
          }
          return this.updateAlert(params.alertId, params.alertConfig);
          
        case 'delete':
          if (!params.alertId) {
            throw new Error('alertId is required for delete action');
          }
          return this.deleteAlert(params.alertId);
          
        case 'test':
          if (!params.alertId || !params.testData) {
            throw new Error('alertId and testData are required for test action');
          }
          return this.testAlert(params.alertId, params.testData);
          
        default:
          throw new Error(`Unknown action: ${params.action}`);
      }
    } catch (error: any) {
      logger.error('Network alert manager failed', error);
      return {
        success: false,
        error: {
          message: error.message,
          code: error.response?.status,
        },
      };
    }
  }

  private getAlerts(): any {
    const alerts = Array.from(NetworkAlertManagerTool.alerts.values());
    const recentEvents = NetworkAlertManagerTool.alertEvents.slice(-50); // Last 50 events
    
    return {
      success: true,
      alerts,
      summary: {
        total: alerts.length,
        enabled: alerts.filter(a => a.enabled).length,
        disabled: alerts.filter(a => !a.enabled).length,
        byType: this.groupByType(alerts),
      },
      recentEvents,
    };
  }

  private createAlert(config: any): any {
    const alertId = `alert_${Date.now()}`;
    const alert: Alert = {
      id: alertId,
      name: config.name,
      type: config.type,
      enabled: config.enabled,
      thresholds: config.thresholds || this.getDefaultThresholds(config.type),
      targets: config.targets || {},
      notifications: config.notifications || {},
      createdAt: new Date().toISOString(),
      triggerCount: 0,
    };
    
    NetworkAlertManagerTool.alerts.set(alertId, alert);
    
    // If enabled, start monitoring
    if (alert.enabled) {
      this.startMonitoring(alert);
    }
    
    return {
      success: true,
      alert,
      message: `Alert '${alert.name}' created successfully`,
    };
  }

  private updateAlert(alertId: string, config: any): any {
    const alert = NetworkAlertManagerTool.alerts.get(alertId);
    if (!alert) {
      throw new Error(`Alert ${alertId} not found`);
    }
    
    // Update alert properties
    Object.assign(alert, {
      ...config,
      id: alertId, // Preserve ID
      createdAt: alert.createdAt, // Preserve creation date
    });
    
    NetworkAlertManagerTool.alerts.set(alertId, alert);
    
    return {
      success: true,
      alert,
      message: `Alert '${alert.name}' updated successfully`,
    };
  }

  private deleteAlert(alertId: string): any {
    const alert = NetworkAlertManagerTool.alerts.get(alertId);
    if (!alert) {
      throw new Error(`Alert ${alertId} not found`);
    }
    
    NetworkAlertManagerTool.alerts.delete(alertId);
    
    return {
      success: true,
      message: `Alert '${alert.name}' deleted successfully`,
    };
  }

  private async testAlert(alertId: string, testData: any): Promise<any> {
    const alert = NetworkAlertManagerTool.alerts.get(alertId);
    if (!alert) {
      throw new Error(`Alert ${alertId} not found`);
    }
    
    // Simulate alert trigger
    const severity = this.evaluateSeverity(testData.value, alert.thresholds);
    if (!severity) {
      return {
        success: true,
        triggered: false,
        message: `Test value ${testData.value} does not exceed thresholds`,
      };
    }
    
    // Get device info
    let deviceName = 'Test Device';
    try {
      const device = await apiClient.request('GET', `/devices/${testData.deviceId}`, {}, {}, false);
      deviceName = device.name || device.hostname || deviceName;
    } catch (error) {
      logger.warn('Failed to get device info for test', error);
    }
    
    const event: AlertEvent = {
      alertId: alert.id,
      alertName: alert.name,
      severity,
      deviceId: testData.deviceId,
      deviceName,
      value: testData.value,
      threshold: severity === 'critical' ? alert.thresholds.critical : alert.thresholds.warning,
      message: this.generateAlertMessage(alert, testData.value, severity),
      timestamp: new Date().toISOString(),
    };
    
    // Send test notifications
    const notificationResults = await this.sendNotifications(alert, event);
    
    return {
      success: true,
      triggered: true,
      event,
      notificationResults,
      message: `Test alert triggered successfully`,
    };
  }

  private async startMonitoring(alert: Alert): Promise<void> {
    // In a real implementation, this would set up actual monitoring
    // For now, we'll simulate monitoring with periodic checks
    logger.info(`Starting monitoring for alert: ${alert.name}`);
    
    // This is a placeholder - real implementation would:
    // 1. Subscribe to device/site metrics
    // 2. Set up periodic polling
    // 3. Evaluate thresholds
    // 4. Trigger notifications when thresholds are exceeded
  }

  private getDefaultThresholds(type: string): any {
    const defaults: Record<string, any> = {
      device_down: { duration: 5 }, // 5 minutes
      high_latency: { warning: 100, critical: 200, duration: 10 }, // ms
      packet_loss: { warning: 2, critical: 5, duration: 15 }, // percentage
      bandwidth: { warning: 80, critical: 95, duration: 5 }, // percentage
      wireless_signal: { warning: -75, critical: -85, duration: 10 }, // dBm
    };
    
    return defaults[type] || {};
  }

  private evaluateSeverity(value: number, thresholds: any): 'critical' | 'warning' | null {
    if (thresholds.critical !== undefined && value >= thresholds.critical) {
      return 'critical';
    }
    if (thresholds.warning !== undefined && value >= thresholds.warning) {
      return 'warning';
    }
    return null;
  }

  private generateAlertMessage(alert: Alert, value: number, severity: string): string {
    const messages: Record<string, string> = {
      device_down: `Device is down`,
      high_latency: `Latency is ${value}ms (${severity} threshold: ${alert.thresholds[severity]}ms)`,
      packet_loss: `Packet loss is ${value}% (${severity} threshold: ${alert.thresholds[severity]}%)`,
      bandwidth: `Bandwidth usage is ${value}% (${severity} threshold: ${alert.thresholds[severity]}%)`,
      wireless_signal: `Wireless signal is ${value}dBm (${severity} threshold: ${alert.thresholds[severity]}dBm)`,
    };
    
    return messages[alert.type] || `Alert triggered: ${value}`;
  }

  private async sendNotifications(alert: Alert, event: AlertEvent): Promise<any> {
    const results = {
      email: { sent: 0, failed: 0 },
      webhook: { sent: false, error: null },
      sms: { sent: 0, failed: 0 },
    };
    
    // Send email notifications
    if (alert.notifications.email && alert.notifications.email.length > 0) {
      for (const email of alert.notifications.email) {
        try {
          // In real implementation, would send actual email
          logger.info(`Sending alert email to ${email}`);
          results.email.sent++;
        } catch (error) {
          results.email.failed++;
        }
      }
    }
    
    // Send webhook notification
    if (alert.notifications.webhook) {
      try {
        // In real implementation, would POST to webhook
        logger.info(`Sending alert to webhook: ${alert.notifications.webhook}`);
        results.webhook.sent = true;
      } catch (error: any) {
        results.webhook.error = error.message;
      }
    }
    
    // Send SMS notifications
    if (alert.notifications.sms && alert.notifications.sms.length > 0) {
      for (const phone of alert.notifications.sms) {
        try {
          // In real implementation, would send actual SMS
          logger.info(`Sending alert SMS to ${phone}`);
          results.sms.sent++;
        } catch (error) {
          results.sms.failed++;
        }
      }
    }
    
    return results;
  }

  private groupByType(alerts: Alert[]): Record<string, number> {
    return alerts.reduce((acc, alert) => {
      acc[alert.type] = (acc[alert.type] || 0) + 1;
      return acc;
    }, {} as Record<string, number>);
  }
}