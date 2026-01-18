import { z } from 'zod';
import { BaseTool } from '../base-tool.js';
import { ToolMetadata } from '../../types/index.js';
import { apiClient } from '../../utils/api-client.js';
import { logger } from '../../utils/logger.js';

export const serviceHealthMonitorSchema = z.object({
  clientId: z.string().optional().describe('Monitor specific client services'),
  servicePlanId: z.string().optional().describe('Monitor specific service plan'),
  checkType: z.enum(['all', 'connectivity', 'performance', 'billing']).default('all'),
  includeHistory: z.boolean().default(true).describe('Include historical data'),
  historyDays: z.number().min(1).max(90).default(7).describe('Days of history to include'),
});

type ServiceHealthMonitorInput = z.infer<typeof serviceHealthMonitorSchema>;

interface HealthStatus {
  serviceId: string;
  clientId: string;
  clientName: string;
  serviceName: string;
  overallHealth: 'healthy' | 'degraded' | 'critical' | 'unknown';
  connectivity: {
    status: 'online' | 'offline' | 'intermittent';
    lastSeen?: string;
    uptime?: number;
    outages?: number;
  };
  performance: {
    latency?: number;
    packetLoss?: number;
    jitter?: number;
    throughput?: {
      download: number;
      upload: number;
    };
  };
  billing: {
    status: 'current' | 'overdue' | 'suspended';
    balance: number;
    lastPayment?: string;
    daysOverdue?: number;
  };
  alerts: Array<{
    type: string;
    severity: 'info' | 'warning' | 'critical';
    message: string;
    timestamp: string;
  }>;
}

export class ServiceHealthMonitorTool extends BaseTool<ServiceHealthMonitorInput> {
  metadata: ToolMetadata = {
    name: 'uisp_service_health_monitor',
    description: 'Monitor health status of client services including connectivity, performance, and billing',
  };

  inputSchema = serviceHealthMonitorSchema;

  protected async run(params: ServiceHealthMonitorInput): Promise<any> {
    logger.info('Running service health monitor', params);
    
    try {
      // Get services to monitor
      let services: any[] = [];
      
      if (params.clientId) {
        services = await apiClient.request('GET', `/clients/${params.clientId}/services`);
      } else {
        // Get all active services
        const allServices = await apiClient.request('GET', '/clients/services', {
          statuses: ['active', 'suspended'],
          limit: 1000,
        });
        
        services = params.servicePlanId 
          ? allServices.filter((s: any) => s.servicePlanId === params.servicePlanId)
          : allServices;
      }

      // Monitor each service
      const healthStatuses: HealthStatus[] = [];
      const summary = {
        total: services.length,
        healthy: 0,
        degraded: 0,
        critical: 0,
        unknown: 0,
      };

      for (const service of services) {
        const healthStatus = await this.checkServiceHealth(service, params);
        healthStatuses.push(healthStatus);
        
        // Update summary
        summary[healthStatus.overallHealth]++;
      }

      // Generate alerts summary
      const alertsSummary = this.generateAlertsSummary(healthStatuses);

      return {
        success: true,
        timestamp: new Date().toISOString(),
        summary,
        alertsSummary,
        services: healthStatuses,
        recommendations: this.generateRecommendations(healthStatuses),
      };
      
    } catch (error: any) {
      logger.error('Service health monitor failed', error);
      return {
        success: false,
        error: {
          message: error.message,
          code: error.response?.status,
        },
      };
    }
  }

  private async checkServiceHealth(service: any, params: ServiceHealthMonitorInput): Promise<HealthStatus> {
    const healthStatus: HealthStatus = {
      serviceId: service.id,
      clientId: service.clientId,
      clientName: `${service.client?.firstName || ''} ${service.client?.lastName || ''}`.trim(),
      serviceName: service.name || service.servicePlan?.name || 'Unknown',
      overallHealth: 'unknown',
      connectivity: { status: 'unknown' },
      performance: {},
      billing: { status: 'current', balance: 0 },
      alerts: [],
    };

    // Check connectivity (if enabled)
    if (params.checkType === 'all' || params.checkType === 'connectivity') {
      await this.checkConnectivity(service, healthStatus, params);
    }

    // Check performance (if enabled)
    if (params.checkType === 'all' || params.checkType === 'performance') {
      await this.checkPerformance(service, healthStatus);
    }

    // Check billing (if enabled)
    if (params.checkType === 'all' || params.checkType === 'billing') {
      await this.checkBilling(service, healthStatus);
    }

    // Determine overall health
    healthStatus.overallHealth = this.calculateOverallHealth(healthStatus);

    return healthStatus;
  }

  private async checkConnectivity(service: any, status: HealthStatus, params: ServiceHealthMonitorInput): Promise<void> {
    try {
      // Try to get device associated with the service
      if (service.unmsClientSiteId) {
        const devices = await apiClient.request('GET', `/sites/${service.unmsClientSiteId}/devices`, {}, {}, false);
        
        if (devices && devices.length > 0) {
          const device = devices[0];
          const deviceStatus = await apiClient.request('GET', `/devices/${device.id}/status`, {}, {}, false);
          
          status.connectivity.status = deviceStatus.status === 'active' ? 'online' : 'offline';
          status.connectivity.lastSeen = deviceStatus.lastSeen;
          status.connectivity.uptime = deviceStatus.uptime;
          
          // Check for recent outages
          if (params.includeHistory) {
            const outages = await apiClient.request('GET', '/outages', {
              deviceId: device.id,
              from: new Date(Date.now() - params.historyDays * 24 * 60 * 60 * 1000).toISOString(),
            }, {}, false);
            
            status.connectivity.outages = outages.length;
            
            if (outages.length > 5) {
              status.alerts.push({
                type: 'connectivity',
                severity: 'warning',
                message: `${outages.length} outages in the last ${params.historyDays} days`,
                timestamp: new Date().toISOString(),
              });
            }
          }
        }
      }
    } catch (error) {
      logger.warn(`Failed to check connectivity for service ${service.id}`, error);
    }
  }

  private async checkPerformance(service: any, status: HealthStatus): Promise<void> {
    try {
      if (service.unmsClientSiteId) {
        const devices = await apiClient.request('GET', `/sites/${service.unmsClientSiteId}/devices`, {}, {}, false);
        
        if (devices && devices.length > 0) {
          const stats = await apiClient.request('GET', `/devices/${devices[0].id}/statistics`, {
            interval: 'hour',
          }, {}, false);
          
          if (stats && stats.length > 0) {
            const latestStats = stats[stats.length - 1];
            
            status.performance.latency = latestStats.latency;
            status.performance.packetLoss = latestStats.packetLoss;
            status.performance.jitter = latestStats.jitter;
            status.performance.throughput = {
              download: latestStats.downloadSpeed || 0,
              upload: latestStats.uploadSpeed || 0,
            };
            
            // Generate performance alerts
            if (latestStats.packetLoss > 5) {
              status.alerts.push({
                type: 'performance',
                severity: 'critical',
                message: `High packet loss: ${latestStats.packetLoss}%`,
                timestamp: new Date().toISOString(),
              });
            }
            
            if (latestStats.latency > 100) {
              status.alerts.push({
                type: 'performance',
                severity: 'warning',
                message: `High latency: ${latestStats.latency}ms`,
                timestamp: new Date().toISOString(),
              });
            }
          }
        }
      }
    } catch (error) {
      logger.warn(`Failed to check performance for service ${service.id}`, error);
    }
  }

  private async checkBilling(service: any, status: HealthStatus): Promise<void> {
    try {
      // Get client billing info
      const client = await apiClient.request('GET', `/clients/${service.clientId}`);
      
      status.billing.balance = client.accountBalance || 0;
      status.billing.status = service.status === 'suspended' ? 'suspended' : 
                              client.accountBalance < 0 ? 'overdue' : 'current';
      
      // Get last payment
      const payments = await apiClient.request('GET', `/payments`, {
        clientId: service.clientId,
        limit: 1,
      });
      
      if (payments && payments.length > 0) {
        status.billing.lastPayment = payments[0].createdDate;
      }
      
      // Calculate days overdue
      if (client.accountBalance < 0) {
        const invoices = await apiClient.request('GET', `/invoices`, {
          clientId: service.clientId,
          statuses: ['unpaid', 'partially_paid'],
        });
        
        if (invoices && invoices.length > 0) {
          const oldestUnpaid = invoices[invoices.length - 1];
          const dueDate = new Date(oldestUnpaid.dueDate);
          const now = new Date();
          status.billing.daysOverdue = Math.floor((now.getTime() - dueDate.getTime()) / (1000 * 60 * 60 * 24));
          
          if (status.billing.daysOverdue > 30) {
            status.alerts.push({
              type: 'billing',
              severity: 'critical',
              message: `Account ${status.billing.daysOverdue} days overdue`,
              timestamp: new Date().toISOString(),
            });
          }
        }
      }
    } catch (error) {
      logger.warn(`Failed to check billing for service ${service.id}`, error);
    }
  }

  private calculateOverallHealth(status: HealthStatus): 'healthy' | 'degraded' | 'critical' | 'unknown' {
    const criticalAlerts = status.alerts.filter(a => a.severity === 'critical').length;
    const warningAlerts = status.alerts.filter(a => a.severity === 'warning').length;
    
    if (criticalAlerts > 0 || status.connectivity.status === 'offline' || status.billing.status === 'suspended') {
      return 'critical';
    }
    
    if (warningAlerts > 0 || status.connectivity.status === 'intermittent' || 
        (status.performance.packetLoss && status.performance.packetLoss > 2)) {
      return 'degraded';
    }
    
    if (status.connectivity.status === 'online' && status.billing.status === 'current') {
      return 'healthy';
    }
    
    return 'unknown';
  }

  private generateAlertsSummary(statuses: HealthStatus[]): any {
    const allAlerts = statuses.flatMap(s => s.alerts);
    
    return {
      total: allAlerts.length,
      critical: allAlerts.filter(a => a.severity === 'critical').length,
      warning: allAlerts.filter(a => a.severity === 'warning').length,
      info: allAlerts.filter(a => a.severity === 'info').length,
      byType: {
        connectivity: allAlerts.filter(a => a.type === 'connectivity').length,
        performance: allAlerts.filter(a => a.type === 'performance').length,
        billing: allAlerts.filter(a => a.type === 'billing').length,
      },
    };
  }

  private generateRecommendations(statuses: HealthStatus[]): string[] {
    const recommendations: string[] = [];
    
    // Check for widespread issues
    const offlineCount = statuses.filter(s => s.connectivity.status === 'offline').length;
    const overdueCount = statuses.filter(s => s.billing.status === 'overdue').length;
    const highPacketLoss = statuses.filter(s => (s.performance.packetLoss || 0) > 5).length;
    
    if (offlineCount > statuses.length * 0.1) {
      recommendations.push(`${offlineCount} services offline - check network infrastructure`);
    }
    
    if (overdueCount > statuses.length * 0.2) {
      recommendations.push(`${overdueCount} accounts overdue - implement payment reminder campaign`);
    }
    
    if (highPacketLoss > statuses.length * 0.15) {
      recommendations.push(`${highPacketLoss} services with high packet loss - investigate network congestion`);
    }
    
    // Service-specific recommendations
    const criticalServices = statuses.filter(s => s.overallHealth === 'critical');
    if (criticalServices.length > 0) {
      recommendations.push(`${criticalServices.length} services in critical state require immediate attention`);
    }
    
    return recommendations;
  }
}