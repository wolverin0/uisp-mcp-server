import { z } from 'zod';
import { BaseTool } from '../base-tool.js';
import { ToolMetadata } from '../../types/index.js';
import { apiClient } from '../../utils/api-client.js';
import { logger } from '../../utils/logger.js';

export const networkPerformanceReportSchema = z.object({
  scope: z.enum(['network', 'site', 'device']).default('network'),
  entityId: z.string().optional().describe('Site or Device ID for specific scope'),
  timeRange: z.enum(['1hour', '24hours', '7days', '30days']).default('24hours'),
  metrics: z.array(z.enum(['latency', 'throughput', 'availability', 'packet_loss', 'wireless'])).default(['latency', 'throughput', 'availability']),
  includeComparison: z.boolean().default(true).describe('Include previous period comparison'),
  includeDeviceDetails: z.boolean().default(false).describe('Include detailed device metrics'),
  exportFormat: z.enum(['json', 'csv', 'pdf']).optional().describe('Export format for report'),
});

type NetworkPerformanceReportInput = z.infer<typeof networkPerformanceReportSchema>;

interface PerformanceMetrics {
  latency: {
    average: number;
    min: number;
    max: number;
    p95: number;
    jitter: number;
  };
  throughput: {
    download: {
      average: number;
      max: number;
      utilizationPercent: number;
    };
    upload: {
      average: number;
      max: number;
      utilizationPercent: number;
    };
  };
  availability: {
    uptime: number;
    downtime: number;
    outages: number;
    mtbf: number; // Mean Time Between Failures
    mttr: number; // Mean Time To Repair
  };
  packetLoss: {
    average: number;
    max: number;
    affectedDevices: number;
  };
  wireless?: {
    averageSignal: number;
    noiseFloor: number;
    snr: number; // Signal-to-Noise Ratio
    connectedStations: number;
    airtime: number;
  };
}

interface DevicePerformance {
  deviceId: string;
  deviceName: string;
  type: string;
  site: string;
  metrics: Partial<PerformanceMetrics>;
  issues: string[];
  score: number; // 0-100 health score
}

export class NetworkPerformanceReportTool extends BaseTool<NetworkPerformanceReportInput> {
  metadata: ToolMetadata = {
    name: 'uisp_network_performance_report',
    description: 'Generate comprehensive network performance reports with metrics and analysis',
  };

  inputSchema = networkPerformanceReportSchema;

  protected async run(params: NetworkPerformanceReportInput): Promise<any> {
    logger.info('Generating network performance report', params);
    
    try {
      // Get entities to analyze
      const entities = await this.getEntitiesToAnalyze(params);
      
      // Calculate time ranges
      const { currentRange, previousRange } = this.getTimeRanges(params.timeRange);
      
      // Collect performance data
      const performanceData = await this.collectPerformanceData(entities, currentRange, params.metrics);
      
      // Calculate aggregate metrics
      const aggregateMetrics = this.calculateAggregateMetrics(performanceData);
      
      // Get previous period data for comparison if requested
      let comparison = null;
      if (params.includeComparison) {
        const previousData = await this.collectPerformanceData(entities, previousRange, params.metrics);
        const previousMetrics = this.calculateAggregateMetrics(previousData);
        comparison = this.compareMetrics(aggregateMetrics, previousMetrics);
      }
      
      // Analyze performance issues
      const issues = this.analyzePerformanceIssues(performanceData, aggregateMetrics);
      
      // Generate device-level details if requested
      let deviceDetails = null;
      if (params.includeDeviceDetails) {
        deviceDetails = this.generateDeviceDetails(performanceData);
      }
      
      // Generate summary and insights
      const summary = this.generateSummary(aggregateMetrics, issues);
      const insights = this.generateInsights(aggregateMetrics, comparison, issues);
      const recommendations = this.generateRecommendations(issues, aggregateMetrics);
      
      const report = {
        success: true,
        reportMetadata: {
          generatedAt: new Date().toISOString(),
          scope: params.scope,
          entityId: params.entityId,
          timeRange: params.timeRange,
          period: currentRange,
        },
        summary,
        metrics: aggregateMetrics,
        comparison,
        issues,
        insights,
        recommendations,
        deviceDetails,
      };
      
      // Export if format specified
      if (params.exportFormat) {
        report.exportUrl = await this.exportReport(report, params.exportFormat);
      }
      
      return report;
      
    } catch (error: any) {
      logger.error('Network performance report generation failed', error);
      return {
        success: false,
        error: {
          message: error.message,
          code: error.response?.status,
        },
      };
    }
  }

  private async getEntitiesToAnalyze(params: NetworkPerformanceReportInput): Promise<any[]> {
    let entities: any[] = [];
    
    switch (params.scope) {
      case 'device':
        if (!params.entityId) throw new Error('entityId required for device scope');
        const device = await apiClient.request('GET', `/devices/${params.entityId}`, {}, {}, false);
        entities = [device];
        break;
        
      case 'site':
        if (!params.entityId) throw new Error('entityId required for site scope');
        const devices = await apiClient.request('GET', `/sites/${params.entityId}/devices`, {}, {}, false);
        entities = devices;
        break;
        
      case 'network':
        // Get all active devices
        const allDevices = await apiClient.request('GET', '/devices', { 
          status: 'active',
          limit: 1000,
        }, {}, false);
        entities = allDevices;
        break;
    }
    
    return entities;
  }

  private getTimeRanges(timeRange: string): { currentRange: any; previousRange: any } {
    const now = new Date();
    const currentEnd = now.toISOString();
    let currentStart: Date;
    let duration: number;
    
    switch (timeRange) {
      case '1hour':
        currentStart = new Date(now.getTime() - 60 * 60 * 1000);
        duration = 60 * 60 * 1000;
        break;
      case '24hours':
        currentStart = new Date(now.getTime() - 24 * 60 * 60 * 1000);
        duration = 24 * 60 * 60 * 1000;
        break;
      case '7days':
        currentStart = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
        duration = 7 * 24 * 60 * 60 * 1000;
        break;
      case '30days':
        currentStart = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
        duration = 30 * 24 * 60 * 60 * 1000;
        break;
      default:
        currentStart = new Date(now.getTime() - 24 * 60 * 60 * 1000);
        duration = 24 * 60 * 60 * 1000;
    }
    
    const previousEnd = currentStart.toISOString();
    const previousStart = new Date(currentStart.getTime() - duration).toISOString();
    
    return {
      currentRange: { start: currentStart.toISOString(), end: currentEnd },
      previousRange: { start: previousStart, end: previousEnd },
    };
  }

  private async collectPerformanceData(entities: any[], timeRange: any, metrics: string[]): Promise<DevicePerformance[]> {
    const performanceData: DevicePerformance[] = [];
    
    // Process devices in batches to avoid overwhelming the API
    const batchSize = 10;
    for (let i = 0; i < entities.length; i += batchSize) {
      const batch = entities.slice(i, i + batchSize);
      
      const batchPromises = batch.map(async (device) => {
        try {
          const devicePerf: DevicePerformance = {
            deviceId: device.id,
            deviceName: device.name || device.hostname || 'Unknown',
            type: device.type || 'Unknown',
            site: device.site?.name || 'Unknown',
            metrics: {},
            issues: [],
            score: 100,
          };
          
          // Get device statistics
          const stats = await apiClient.request('GET', `/devices/${device.id}/statistics`, {
            from: timeRange.start,
            to: timeRange.end,
            interval: this.getStatsInterval(timeRange),
          }, {}, false);
          
          // Process metrics based on requested types
          if (metrics.includes('latency') && stats.length > 0) {
            devicePerf.metrics.latency = this.calculateLatencyMetrics(stats);
          }
          
          if (metrics.includes('throughput') && stats.length > 0) {
            devicePerf.metrics.throughput = this.calculateThroughputMetrics(stats);
          }
          
          if (metrics.includes('availability')) {
            devicePerf.metrics.availability = await this.calculateAvailabilityMetrics(device.id, timeRange);
          }
          
          if (metrics.includes('packet_loss') && stats.length > 0) {
            devicePerf.metrics.packetLoss = this.calculatePacketLossMetrics(stats);
          }
          
          if (metrics.includes('wireless') && device.type?.includes('wireless')) {
            devicePerf.metrics.wireless = await this.calculateWirelessMetrics(device.id);
          }
          
          // Calculate health score and identify issues
          this.assessDeviceHealth(devicePerf);
          
          return devicePerf;
        } catch (error) {
          logger.warn(`Failed to get performance data for device ${device.id}`, error);
          return null;
        }
      });
      
      const batchResults = await Promise.all(batchPromises);
      performanceData.push(...batchResults.filter(r => r !== null));
    }
    
    return performanceData;
  }

  private getStatsInterval(timeRange: any): string {
    const duration = new Date(timeRange.end).getTime() - new Date(timeRange.start).getTime();
    const hours = duration / (60 * 60 * 1000);
    
    if (hours <= 1) return 'minute';
    if (hours <= 24) return 'hour';
    if (hours <= 168) return 'day';
    return 'week';
  }

  private calculateLatencyMetrics(stats: any[]): PerformanceMetrics['latency'] {
    const latencies = stats.map(s => s.latency).filter(l => l !== null && l !== undefined);
    
    if (latencies.length === 0) {
      return { average: 0, min: 0, max: 0, p95: 0, jitter: 0 };
    }
    
    latencies.sort((a, b) => a - b);
    const average = latencies.reduce((sum, l) => sum + l, 0) / latencies.length;
    const p95Index = Math.floor(latencies.length * 0.95);
    
    // Calculate jitter (variation in latency)
    let jitterSum = 0;
    for (let i = 1; i < latencies.length; i++) {
      jitterSum += Math.abs(latencies[i] - latencies[i - 1]);
    }
    const jitter = latencies.length > 1 ? jitterSum / (latencies.length - 1) : 0;
    
    return {
      average: Math.round(average),
      min: Math.round(latencies[0]),
      max: Math.round(latencies[latencies.length - 1]),
      p95: Math.round(latencies[p95Index]),
      jitter: Math.round(jitter),
    };
  }

  private calculateThroughputMetrics(stats: any[]): PerformanceMetrics['throughput'] {
    const downloads = stats.map(s => s.downloadSpeed || 0);
    const uploads = stats.map(s => s.uploadSpeed || 0);
    
    const avgDownload = downloads.reduce((sum, d) => sum + d, 0) / downloads.length;
    const avgUpload = uploads.reduce((sum, u) => sum + u, 0) / uploads.length;
    
    const maxDownload = Math.max(...downloads);
    const maxUpload = Math.max(...uploads);
    
    // Estimate utilization (would need link capacity for accurate calculation)
    const estimatedCapacity = maxDownload * 1.2; // Assume 20% headroom
    
    return {
      download: {
        average: Math.round(avgDownload),
        max: Math.round(maxDownload),
        utilizationPercent: Math.round((avgDownload / estimatedCapacity) * 100),
      },
      upload: {
        average: Math.round(avgUpload),
        max: Math.round(maxUpload),
        utilizationPercent: Math.round((avgUpload / estimatedCapacity) * 100),
      },
    };
  }

  private async calculateAvailabilityMetrics(deviceId: string, timeRange: any): Promise<PerformanceMetrics['availability']> {
    try {
      const outages = await apiClient.request('GET', '/outages', {
        deviceId,
        from: timeRange.start,
        to: timeRange.end,
      }, {}, false);
      
      const totalTime = new Date(timeRange.end).getTime() - new Date(timeRange.start).getTime();
      const downtime = outages.reduce((sum: number, o: any) => sum + (o.duration || 0), 0) * 1000; // Convert to ms
      const uptime = totalTime - downtime;
      
      const uptimePercent = (uptime / totalTime) * 100;
      const mtbf = outages.length > 0 ? totalTime / outages.length : totalTime;
      const mttr = outages.length > 0 ? downtime / outages.length : 0;
      
      return {
        uptime: uptimePercent,
        downtime: downtime / 1000, // Convert back to seconds
        outages: outages.length,
        mtbf: mtbf / (60 * 60 * 1000), // Convert to hours
        mttr: mttr / (60 * 1000), // Convert to minutes
      };
    } catch (error) {
      return {
        uptime: 100,
        downtime: 0,
        outages: 0,
        mtbf: 0,
        mttr: 0,
      };
    }
  }

  private calculatePacketLossMetrics(stats: any[]): Partial<PerformanceMetrics['packetLoss']> {
    const packetLosses = stats.map(s => s.packetLoss || 0).filter(p => p >= 0);
    
    if (packetLosses.length === 0) {
      return { average: 0, max: 0 };
    }
    
    const average = packetLosses.reduce((sum, p) => sum + p, 0) / packetLosses.length;
    const max = Math.max(...packetLosses);
    
    return {
      average: Math.round(average * 100) / 100,
      max: Math.round(max * 100) / 100,
    };
  }

  private async calculateWirelessMetrics(deviceId: string): Promise<PerformanceMetrics['wireless']> {
    try {
      const [stations, signal] = await Promise.all([
        apiClient.request('GET', `/devices/${deviceId}/stations`, {}, {}, false),
        apiClient.request('GET', `/devices/${deviceId}/signal`, {}, {}, false),
      ]);
      
      const signals = signal.map((s: any) => s.signal || -100);
      const avgSignal = signals.reduce((sum: number, s: number) => sum + s, 0) / signals.length;
      
      return {
        averageSignal: Math.round(avgSignal),
        noiseFloor: -95, // Default noise floor
        snr: Math.round(avgSignal - (-95)),
        connectedStations: stations.length,
        airtime: 0, // Would need specific API for airtime utilization
      };
    } catch (error) {
      return {
        averageSignal: 0,
        noiseFloor: 0,
        snr: 0,
        connectedStations: 0,
        airtime: 0,
      };
    }
  }

  private assessDeviceHealth(device: DevicePerformance): void {
    let score = 100;
    
    // Latency assessment
    if (device.metrics.latency) {
      if (device.metrics.latency.average > 100) {
        score -= 10;
        device.issues.push('High average latency');
      }
      if (device.metrics.latency.jitter > 50) {
        score -= 5;
        device.issues.push('High jitter');
      }
    }
    
    // Packet loss assessment
    if (device.metrics.packetLoss) {
      if (device.metrics.packetLoss.average > 2) {
        score -= 15;
        device.issues.push('Significant packet loss');
      } else if (device.metrics.packetLoss.average > 0.5) {
        score -= 5;
        device.issues.push('Minor packet loss');
      }
    }
    
    // Availability assessment
    if (device.metrics.availability) {
      if (device.metrics.availability.uptime < 99.9) {
        score -= 20;
        device.issues.push('Low availability');
      }
      if (device.metrics.availability.outages > 5) {
        score -= 10;
        device.issues.push('Frequent outages');
      }
    }
    
    // Wireless assessment
    if (device.metrics.wireless) {
      if (device.metrics.wireless.averageSignal < -75) {
        score -= 10;
        device.issues.push('Weak wireless signal');
      }
      if (device.metrics.wireless.snr < 20) {
        score -= 5;
        device.issues.push('Low signal-to-noise ratio');
      }
    }
    
    device.score = Math.max(0, score);
  }

  private calculateAggregateMetrics(performanceData: DevicePerformance[]): PerformanceMetrics {
    // Initialize aggregate structure
    const aggregate: PerformanceMetrics = {
      latency: { average: 0, min: Infinity, max: 0, p95: 0, jitter: 0 },
      throughput: {
        download: { average: 0, max: 0, utilizationPercent: 0 },
        upload: { average: 0, max: 0, utilizationPercent: 0 },
      },
      availability: { uptime: 0, downtime: 0, outages: 0, mtbf: 0, mttr: 0 },
      packetLoss: { average: 0, max: 0, affectedDevices: 0 },
    };
    
    // Collect all metrics
    const latencies: number[] = [];
    const downloads: number[] = [];
    const uploads: number[] = [];
    let totalUptime = 0;
    let totalDowntime = 0;
    let totalOutages = 0;
    let packetLossCount = 0;
    let affectedByPacketLoss = 0;
    
    performanceData.forEach(device => {
      if (device.metrics.latency) {
        latencies.push(device.metrics.latency.average);
        aggregate.latency.min = Math.min(aggregate.latency.min, device.metrics.latency.min);
        aggregate.latency.max = Math.max(aggregate.latency.max, device.metrics.latency.max);
        aggregate.latency.jitter += device.metrics.latency.jitter;
      }
      
      if (device.metrics.throughput) {
        downloads.push(device.metrics.throughput.download.average);
        uploads.push(device.metrics.throughput.upload.average);
        aggregate.throughput.download.max = Math.max(aggregate.throughput.download.max, device.metrics.throughput.download.max);
        aggregate.throughput.upload.max = Math.max(aggregate.throughput.upload.max, device.metrics.throughput.upload.max);
      }
      
      if (device.metrics.availability) {
        totalUptime += device.metrics.availability.uptime;
        totalDowntime += device.metrics.availability.downtime;
        totalOutages += device.metrics.availability.outages;
      }
      
      if (device.metrics.packetLoss) {
        packetLossCount += device.metrics.packetLoss.average;
        aggregate.packetLoss.max = Math.max(aggregate.packetLoss.max, device.metrics.packetLoss.max);
        if (device.metrics.packetLoss.average > 0) affectedByPacketLoss++;
      }
    });
    
    // Calculate averages
    const deviceCount = performanceData.length;
    if (deviceCount > 0) {
      aggregate.latency.average = latencies.reduce((sum, l) => sum + l, 0) / latencies.length;
      aggregate.latency.jitter = aggregate.latency.jitter / latencies.length;
      aggregate.throughput.download.average = downloads.reduce((sum, d) => sum + d, 0) / downloads.length;
      aggregate.throughput.upload.average = uploads.reduce((sum, u) => sum + u, 0) / uploads.length;
      aggregate.availability.uptime = totalUptime / deviceCount;
      aggregate.availability.downtime = totalDowntime;
      aggregate.availability.outages = totalOutages;
      aggregate.packetLoss.average = packetLossCount / deviceCount;
      aggregate.packetLoss.affectedDevices = affectedByPacketLoss;
    }
    
    return aggregate;
  }

  private compareMetrics(current: PerformanceMetrics, previous: PerformanceMetrics): any {
    const calculateChange = (curr: number, prev: number) => {
      if (prev === 0) return curr > 0 ? 100 : 0;
      return ((curr - prev) / prev) * 100;
    };
    
    return {
      latency: {
        change: calculateChange(current.latency.average, previous.latency.average),
        improved: current.latency.average < previous.latency.average,
      },
      throughput: {
        downloadChange: calculateChange(current.throughput.download.average, previous.throughput.download.average),
        uploadChange: calculateChange(current.throughput.upload.average, previous.throughput.upload.average),
        improved: current.throughput.download.average > previous.throughput.download.average,
      },
      availability: {
        change: current.availability.uptime - previous.availability.uptime,
        improved: current.availability.uptime > previous.availability.uptime,
      },
      packetLoss: {
        change: current.packetLoss.average - previous.packetLoss.average,
        improved: current.packetLoss.average < previous.packetLoss.average,
      },
    };
  }

  private analyzePerformanceIssues(performanceData: DevicePerformance[], aggregate: PerformanceMetrics): any {
    const issues = {
      critical: [] as any[],
      warning: [] as any[],
      info: [] as any[],
    };
    
    // Network-wide issues
    if (aggregate.availability.uptime < 99.5) {
      issues.critical.push({
        type: 'availability',
        message: `Network availability is ${aggregate.availability.uptime.toFixed(2)}%, below 99.5% target`,
        affectedDevices: performanceData.length,
      });
    }
    
    if (aggregate.packetLoss.average > 1) {
      issues.critical.push({
        type: 'packet_loss',
        message: `Average packet loss is ${aggregate.packetLoss.average.toFixed(2)}%`,
        affectedDevices: aggregate.packetLoss.affectedDevices,
      });
    }
    
    if (aggregate.latency.average > 50) {
      issues.warning.push({
        type: 'latency',
        message: `Average network latency is ${aggregate.latency.average.toFixed(0)}ms`,
        recommendation: 'Consider optimizing routing or upgrading links',
      });
    }
    
    // Device-specific issues
    const criticalDevices = performanceData.filter(d => d.score < 50);
    if (criticalDevices.length > 0) {
      issues.critical.push({
        type: 'device_health',
        message: `${criticalDevices.length} devices in critical condition`,
        devices: criticalDevices.map(d => ({ id: d.deviceId, name: d.deviceName, score: d.score })),
      });
    }
    
    // Check for patterns
    const siteIssues: Record<string, number> = {};
    performanceData.forEach(device => {
      if (device.issues.length > 0) {
        siteIssues[device.site] = (siteIssues[device.site] || 0) + 1;
      }
    });
    
    Object.entries(siteIssues).forEach(([site, count]) => {
      if (count > 3) {
        issues.warning.push({
          type: 'site_pattern',
          message: `Multiple devices at site ${site} experiencing issues`,
          affectedDevices: count,
        });
      }
    });
    
    return issues;
  }

  private generateDeviceDetails(performanceData: DevicePerformance[]): any {
    return performanceData
      .sort((a, b) => a.score - b.score) // Sort by health score (worst first)
      .slice(0, 20) // Top 20 worst performing
      .map(device => ({
        deviceId: device.deviceId,
        deviceName: device.deviceName,
        type: device.type,
        site: device.site,
        healthScore: device.score,
        issues: device.issues,
        metrics: device.metrics,
      }));
  }

  private generateSummary(metrics: PerformanceMetrics, issues: any): any {
    const totalIssues = issues.critical.length + issues.warning.length;
    
    return {
      overallHealth: totalIssues === 0 ? 'excellent' : issues.critical.length > 0 ? 'poor' : 'fair',
      keyMetrics: {
        availability: `${metrics.availability.uptime.toFixed(2)}%`,
        latency: `${metrics.latency.average.toFixed(0)}ms`,
        packetLoss: `${metrics.packetLoss.average.toFixed(2)}%`,
        throughput: `${metrics.throughput.download.average.toFixed(0)} Mbps`,
      },
      issueCount: {
        critical: issues.critical.length,
        warning: issues.warning.length,
        total: totalIssues,
      },
    };
  }

  private generateInsights(metrics: PerformanceMetrics, comparison: any, issues: any): string[] {
    const insights: string[] = [];
    
    // Performance insights
    if (metrics.availability.uptime >= 99.9) {
      insights.push('Network availability meets enterprise standards');
    }
    
    if (comparison && comparison.latency.improved) {
      insights.push(`Latency improved by ${Math.abs(comparison.latency.change).toFixed(1)}%`);
    }
    
    if (metrics.latency.jitter > 20) {
      insights.push('High jitter detected, may affect real-time applications');
    }
    
    // Capacity insights
    if (metrics.throughput.download.utilizationPercent > 80) {
      insights.push('Download bandwidth utilization is high, consider capacity upgrade');
    }
    
    // Issue patterns
    if (issues.critical.length > 0) {
      insights.push(`${issues.critical.length} critical issues require immediate attention`);
    }
    
    return insights;
  }

  private generateRecommendations(issues: any, metrics: PerformanceMetrics): string[] {
    const recommendations: string[] = [];
    
    // Issue-based recommendations
    issues.critical.forEach((issue: any) => {
      if (issue.type === 'availability') {
        recommendations.push('Implement redundant paths to improve availability');
      }
      if (issue.type === 'packet_loss') {
        recommendations.push('Investigate and replace faulty cables or equipment');
      }
    });
    
    // Metric-based recommendations
    if (metrics.latency.average > 100) {
      recommendations.push('Consider implementing QoS policies to prioritize critical traffic');
    }
    
    if (metrics.availability.mttr > 30) {
      recommendations.push('Improve incident response procedures to reduce repair time');
    }
    
    if (metrics.packetLoss.affectedDevices > 5) {
      recommendations.push('Schedule network maintenance to address widespread packet loss');
    }
    
    return [...new Set(recommendations)]; // Remove duplicates
  }

  private async exportReport(report: any, format: string): Promise<string> {
    // In a real implementation, this would generate and store the report
    // For now, return a placeholder URL
    const reportId = `report_${Date.now()}`;
    return `https://api.uisp.local/reports/${reportId}.${format}`;
  }
}