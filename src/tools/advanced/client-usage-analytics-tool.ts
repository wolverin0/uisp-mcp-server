import { z } from 'zod';
import { BaseTool } from '../base-tool.js';
import { ToolMetadata } from '../../types/index.js';
import { apiClient } from '../../utils/api-client.js';
import { logger } from '../../utils/logger.js';

export const clientUsageAnalyticsSchema = z.object({
  clientId: z.string().optional().describe('Specific client ID to analyze'),
  servicePlanId: z.string().optional().describe('Filter by service plan'),
  timeRange: z.enum(['24hours', '7days', '30days', '90days']).default('30days'),
  metrics: z.array(z.enum(['bandwidth', 'data_usage', 'peak_times', 'device_types', 'application_usage'])).default(['bandwidth', 'data_usage', 'peak_times']),
  topN: z.number().min(5).max(100).default(20).describe('Number of top clients to include'),
  includeAnomaly: z.boolean().default(true).describe('Include anomaly detection'),
});

type ClientUsageAnalyticsInput = z.infer<typeof clientUsageAnalyticsSchema>;

interface ClientUsage {
  clientId: string;
  clientName: string;
  servicePlan: string;
  metrics: {
    bandwidth: {
      download: {
        average: number;
        peak: number;
        p95: number;
      };
      upload: {
        average: number;
        peak: number;
        p95: number;
      };
    };
    dataUsage: {
      total: number;
      download: number;
      upload: number;
      dailyAverage: number;
      trend: 'increasing' | 'stable' | 'decreasing';
    };
    peakTimes: Array<{
      hour: number;
      usage: number;
      percentage: number;
    }>;
    deviceTypes?: Array<{
      type: string;
      count: number;
      percentage: number;
    }>;
    applicationUsage?: Array<{
      category: string;
      percentage: number;
      bandwidth: number;
    }>;
  };
  anomalies?: Array<{
    type: string;
    severity: 'low' | 'medium' | 'high';
    description: string;
    timestamp?: string;
  }>;
  usageScore: number; // 0-100 based on plan utilization
}

export class ClientUsageAnalyticsTool extends BaseTool<ClientUsageAnalyticsInput> {
  metadata: ToolMetadata = {
    name: 'uisp_client_usage_analytics',
    description: 'Analyze client bandwidth usage patterns, data consumption, and identify anomalies',
  };

  inputSchema = clientUsageAnalyticsSchema;

  protected async run(params: ClientUsageAnalyticsInput): Promise<any> {
    logger.info('Running client usage analytics', params);
    
    try {
      // Get clients to analyze
      const clients = await this.getClientsToAnalyze(params);
      
      // Calculate time range
      const timeRange = this.getTimeRange(params.timeRange);
      
      // Analyze each client's usage
      const clientUsageData: ClientUsage[] = [];
      const batchSize = 10;
      
      for (let i = 0; i < clients.length; i += batchSize) {
        const batch = clients.slice(i, i + batchSize);
        const batchPromises = batch.map(client => this.analyzeClientUsage(client, timeRange, params));
        const batchResults = await Promise.all(batchPromises);
        clientUsageData.push(...batchResults.filter(r => r !== null));
      }
      
      // Sort by total data usage
      clientUsageData.sort((a, b) => b.metrics.dataUsage.total - a.metrics.dataUsage.total);
      
      // Get top N clients
      const topClients = clientUsageData.slice(0, params.topN);
      
      // Generate aggregate statistics
      const aggregateStats = this.calculateAggregateStats(clientUsageData);
      
      // Identify network-wide patterns
      const patterns = this.identifyPatterns(clientUsageData);
      
      // Generate insights and recommendations
      const insights = this.generateInsights(topClients, aggregateStats, patterns);
      const recommendations = this.generateRecommendations(topClients, patterns);
      
      return {
        success: true,
        analysisParams: {
          timeRange: params.timeRange,
          period: timeRange,
          totalClients: clients.length,
          analyzedClients: clientUsageData.length,
        },
        aggregateStats,
        patterns,
        topClients,
        insights,
        recommendations,
        anomalySummary: params.includeAnomaly ? this.summarizeAnomalies(clientUsageData) : null,
      };
      
    } catch (error: any) {
      logger.error('Client usage analytics failed', error);
      return {
        success: false,
        error: {
          message: error.message,
          code: error.response?.status,
        },
      };
    }
  }

  private async getClientsToAnalyze(params: ClientUsageAnalyticsInput): Promise<any[]> {
    if (params.clientId) {
      const client = await apiClient.request('GET', `/clients/${params.clientId}`);
      return [client];
    }
    
    // Get all active clients with services
    const services = await apiClient.request('GET', '/clients/services', {
      statuses: ['active'],
      limit: 1000,
    });
    
    // Filter by service plan if specified
    const filteredServices = params.servicePlanId 
      ? services.filter((s: any) => s.servicePlanId === params.servicePlanId)
      : services;
    
    // Get unique clients
    const uniqueClients = new Map();
    filteredServices.forEach((service: any) => {
      if (!uniqueClients.has(service.clientId)) {
        uniqueClients.set(service.clientId, {
          id: service.clientId,
          name: service.client?.name || `Client ${service.clientId}`,
          service: service,
        });
      }
    });
    
    return Array.from(uniqueClients.values());
  }

  private getTimeRange(range: string): { start: string; end: string; days: number } {
    const end = new Date();
    const start = new Date();
    let days = 30;
    
    switch (range) {
      case '24hours':
        start.setHours(start.getHours() - 24);
        days = 1;
        break;
      case '7days':
        start.setDate(start.getDate() - 7);
        days = 7;
        break;
      case '30days':
        start.setDate(start.getDate() - 30);
        days = 30;
        break;
      case '90days':
        start.setDate(start.getDate() - 90);
        days = 90;
        break;
    }
    
    return {
      start: start.toISOString(),
      end: end.toISOString(),
      days,
    };
  }

  private async analyzeClientUsage(client: any, timeRange: any, params: ClientUsageAnalyticsInput): Promise<ClientUsage | null> {
    try {
      const usage: ClientUsage = {
        clientId: client.id,
        clientName: client.name,
        servicePlan: client.service?.servicePlan?.name || 'Unknown',
        metrics: {
          bandwidth: {
            download: { average: 0, peak: 0, p95: 0 },
            upload: { average: 0, peak: 0, p95: 0 },
          },
          dataUsage: {
            total: 0,
            download: 0,
            upload: 0,
            dailyAverage: 0,
            trend: 'stable',
          },
          peakTimes: [],
        },
        usageScore: 0,
      };
      
      // Get device associated with client service
      if (client.service?.unmsClientSiteId) {
        const devices = await apiClient.request('GET', `/sites/${client.service.unmsClientSiteId}/devices`, {}, {}, false);
        
        if (devices && devices.length > 0) {
          // Get traffic statistics
          const stats = await apiClient.request('GET', `/devices/${devices[0].id}/statistics`, {
            from: timeRange.start,
            to: timeRange.end,
            interval: timeRange.days <= 7 ? 'hour' : 'day',
          }, {}, false);
          
          if (stats && stats.length > 0) {
            // Calculate bandwidth metrics
            usage.metrics.bandwidth = this.calculateBandwidthMetrics(stats);
            
            // Calculate data usage
            usage.metrics.dataUsage = this.calculateDataUsage(stats, timeRange.days);
            
            // Calculate peak times
            if (params.metrics.includes('peak_times')) {
              usage.metrics.peakTimes = this.calculatePeakTimes(stats);
            }
            
            // Detect anomalies
            if (params.includeAnomaly) {
              usage.anomalies = this.detectAnomalies(stats, usage.metrics);
            }
            
            // Calculate usage score based on plan limits
            usage.usageScore = this.calculateUsageScore(usage.metrics, client.service);
          }
        }
      }
      
      return usage;
    } catch (error) {
      logger.warn(`Failed to analyze usage for client ${client.id}`, error);
      return null;
    }
  }

  private calculateBandwidthMetrics(stats: any[]): ClientUsage['metrics']['bandwidth'] {
    const downloads = stats.map(s => s.downloadSpeed || 0).filter(s => s > 0);
    const uploads = stats.map(s => s.uploadSpeed || 0).filter(s => s > 0);
    
    if (downloads.length === 0) {
      return {
        download: { average: 0, peak: 0, p95: 0 },
        upload: { average: 0, peak: 0, p95: 0 },
      };
    }
    
    // Sort for percentile calculation
    downloads.sort((a, b) => a - b);
    uploads.sort((a, b) => a - b);
    
    const p95Index = Math.floor(downloads.length * 0.95);
    
    return {
      download: {
        average: downloads.reduce((sum, d) => sum + d, 0) / downloads.length,
        peak: Math.max(...downloads),
        p95: downloads[p95Index] || 0,
      },
      upload: {
        average: uploads.reduce((sum, u) => sum + u, 0) / uploads.length,
        peak: Math.max(...uploads),
        p95: uploads[p95Index] || 0,
      },
    };
  }

  private calculateDataUsage(stats: any[], days: number): ClientUsage['metrics']['dataUsage'] {
    let totalDownload = 0;
    let totalUpload = 0;
    
    // Calculate total data transferred
    stats.forEach(stat => {
      // Convert from rate to volume (assuming stats are hourly or daily)
      const duration = stat.interval || 3600; // Default to hourly
      totalDownload += (stat.downloadSpeed || 0) * duration / 8; // Convert to bytes
      totalUpload += (stat.uploadSpeed || 0) * duration / 8;
    });
    
    const total = totalDownload + totalUpload;
    const dailyAverage = total / days;
    
    // Determine trend (simple comparison of first vs last third)
    const firstThird = stats.slice(0, Math.floor(stats.length / 3));
    const lastThird = stats.slice(-Math.floor(stats.length / 3));
    
    const firstAvg = firstThird.reduce((sum, s) => sum + (s.downloadSpeed || 0) + (s.uploadSpeed || 0), 0) / firstThird.length;
    const lastAvg = lastThird.reduce((sum, s) => sum + (s.downloadSpeed || 0) + (s.uploadSpeed || 0), 0) / lastThird.length;
    
    let trend: 'increasing' | 'stable' | 'decreasing' = 'stable';
    if (lastAvg > firstAvg * 1.2) trend = 'increasing';
    else if (lastAvg < firstAvg * 0.8) trend = 'decreasing';
    
    return {
      total: total / (1024 * 1024 * 1024), // Convert to GB
      download: totalDownload / (1024 * 1024 * 1024),
      upload: totalUpload / (1024 * 1024 * 1024),
      dailyAverage: dailyAverage / (1024 * 1024 * 1024),
      trend,
    };
  }

  private calculatePeakTimes(stats: any[]): ClientUsage['metrics']['peakTimes'] {
    const hourlyUsage: Record<number, { total: number; count: number }> = {};
    
    stats.forEach(stat => {
      const date = new Date(stat.timestamp);
      const hour = date.getHours();
      
      if (!hourlyUsage[hour]) {
        hourlyUsage[hour] = { total: 0, count: 0 };
      }
      
      hourlyUsage[hour].total += (stat.downloadSpeed || 0) + (stat.uploadSpeed || 0);
      hourlyUsage[hour].count++;
    });
    
    // Calculate averages and find peaks
    const hourlyAverages = Object.entries(hourlyUsage).map(([hour, data]) => ({
      hour: parseInt(hour),
      usage: data.total / data.count,
    }));
    
    // Sort by usage
    hourlyAverages.sort((a, b) => b.usage - a.usage);
    
    // Get top 5 peak hours
    const totalUsage = hourlyAverages.reduce((sum, h) => sum + h.usage, 0);
    
    return hourlyAverages.slice(0, 5).map(h => ({
      hour: h.hour,
      usage: h.usage,
      percentage: (h.usage / totalUsage) * 100,
    }));
  }

  private detectAnomalies(stats: any[], metrics: any): ClientUsage['anomalies'] {
    const anomalies: ClientUsage['anomalies'] = [];
    
    // Detect sudden spikes
    const avgBandwidth = metrics.bandwidth.download.average;
    stats.forEach(stat => {
      if (stat.downloadSpeed > avgBandwidth * 3) {
        anomalies.push({
          type: 'bandwidth_spike',
          severity: 'medium',
          description: `Bandwidth spike to ${Math.round(stat.downloadSpeed)} Mbps (3x average)`,
          timestamp: stat.timestamp,
        });
      }
    });
    
    // Detect unusual usage patterns
    if (metrics.dataUsage.trend === 'increasing' && metrics.dataUsage.dailyAverage > 100) {
      anomalies.push({
        type: 'usage_increase',
        severity: 'low',
        description: 'Significant increase in data usage trend',
      });
    }
    
    // Detect potential issues
    if (metrics.bandwidth.download.p95 < 1) {
      anomalies.push({
        type: 'low_usage',
        severity: 'low',
        description: 'Very low bandwidth usage - service may be underutilized',
      });
    }
    
    return anomalies;
  }

  private calculateUsageScore(metrics: any, service: any): number {
    // Base score on utilization of service plan
    let score = 50; // Base score
    
    // Adjust based on bandwidth utilization (assuming plan has speed limits)
    const planSpeed = service?.servicePlan?.downloadSpeed || 100; // Default 100 Mbps
    const utilization = (metrics.bandwidth.download.average / planSpeed) * 100;
    
    if (utilization > 80) score += 30; // High utilization
    else if (utilization > 50) score += 20; // Moderate utilization
    else if (utilization > 20) score += 10; // Low utilization
    
    // Adjust based on data usage consistency
    if (metrics.dataUsage.trend === 'stable') score += 10;
    
    // Penalty for anomalies
    const anomalyCount = metrics.anomalies?.length || 0;
    score -= Math.min(20, anomalyCount * 5);
    
    return Math.max(0, Math.min(100, score));
  }

  private calculateAggregateStats(clientUsageData: ClientUsage[]): any {
    const totalClients = clientUsageData.length;
    if (totalClients === 0) return {};
    
    const totalDataUsage = clientUsageData.reduce((sum, c) => sum + c.metrics.dataUsage.total, 0);
    const avgDataPerClient = totalDataUsage / totalClients;
    
    const bandwidths = clientUsageData.map(c => c.metrics.bandwidth.download.average);
    const avgBandwidth = bandwidths.reduce((sum, b) => sum + b, 0) / totalClients;
    
    // Find heavy users (top 20%)
    const threshold = clientUsageData[Math.floor(totalClients * 0.2)]?.metrics.dataUsage.total || 0;
    const heavyUsers = clientUsageData.filter(c => c.metrics.dataUsage.total >= threshold);
    
    return {
      totalDataTransferred: `${totalDataUsage.toFixed(2)} GB`,
      averagePerClient: `${avgDataPerClient.toFixed(2)} GB`,
      averageBandwidth: `${avgBandwidth.toFixed(2)} Mbps`,
      heavyUsers: {
        count: heavyUsers.length,
        percentage: (heavyUsers.length / totalClients) * 100,
        dataPercentage: (heavyUsers.reduce((sum, c) => sum + c.metrics.dataUsage.total, 0) / totalDataUsage) * 100,
      },
      trends: {
        increasing: clientUsageData.filter(c => c.metrics.dataUsage.trend === 'increasing').length,
        stable: clientUsageData.filter(c => c.metrics.dataUsage.trend === 'stable').length,
        decreasing: clientUsageData.filter(c => c.metrics.dataUsage.trend === 'decreasing').length,
      },
    };
  }

  private identifyPatterns(clientUsageData: ClientUsage[]): any {
    const patterns = {
      peakHours: this.findGlobalPeakHours(clientUsageData),
      usageDistribution: this.calculateUsageDistribution(clientUsageData),
      planUtilization: this.analyzePlanUtilization(clientUsageData),
    };
    
    return patterns;
  }

  private findGlobalPeakHours(clientUsageData: ClientUsage[]): any {
    const globalHourly: Record<number, number> = {};
    
    clientUsageData.forEach(client => {
      client.metrics.peakTimes.forEach(peak => {
        globalHourly[peak.hour] = (globalHourly[peak.hour] || 0) + peak.usage;
      });
    });
    
    const sortedHours = Object.entries(globalHourly)
      .map(([hour, usage]) => ({ hour: parseInt(hour), usage }))
      .sort((a, b) => b.usage - a.usage);
    
    return sortedHours.slice(0, 3).map(h => ({
      hour: h.hour,
      description: `${h.hour}:00-${h.hour + 1}:00`,
    }));
  }

  private calculateUsageDistribution(clientUsageData: ClientUsage[]): any {
    const sorted = [...clientUsageData].sort((a, b) => b.metrics.dataUsage.total - a.metrics.dataUsage.total);
    const total = sorted.reduce((sum, c) => sum + c.metrics.dataUsage.total, 0);
    
    const top10Percent = Math.floor(sorted.length * 0.1);
    const top10Usage = sorted.slice(0, top10Percent).reduce((sum, c) => sum + c.metrics.dataUsage.total, 0);
    
    return {
      top10PercentUsage: (top10Usage / total) * 100,
      medianUsage: sorted[Math.floor(sorted.length / 2)]?.metrics.dataUsage.total || 0,
      distribution: 'heavy-tailed', // Simplified - would need more analysis
    };
  }

  private analyzePlanUtilization(clientUsageData: ClientUsage[]): any {
    const planGroups: Record<string, { count: number; avgScore: number }> = {};
    
    clientUsageData.forEach(client => {
      const plan = client.servicePlan;
      if (!planGroups[plan]) {
        planGroups[plan] = { count: 0, avgScore: 0 };
      }
      planGroups[plan].count++;
      planGroups[plan].avgScore += client.usageScore;
    });
    
    return Object.entries(planGroups).map(([plan, data]) => ({
      plan,
      clientCount: data.count,
      averageUtilization: data.avgScore / data.count,
    }));
  }

  private generateInsights(topClients: ClientUsage[], aggregateStats: any, patterns: any): string[] {
    const insights: string[] = [];
    
    // Data usage insights
    if (aggregateStats.heavyUsers.dataPercentage > 50) {
      insights.push(`Top ${aggregateStats.heavyUsers.percentage.toFixed(0)}% of users consume ${aggregateStats.heavyUsers.dataPercentage.toFixed(0)}% of bandwidth`);
    }
    
    // Peak time insights
    if (patterns.peakHours.length > 0) {
      insights.push(`Network peak hours are ${patterns.peakHours.map((h: any) => h.description).join(', ')}`);
    }
    
    // Trend insights
    const increasingTrend = (aggregateStats.trends.increasing / topClients.length) * 100;
    if (increasingTrend > 30) {
      insights.push(`${increasingTrend.toFixed(0)}% of clients show increasing usage trends`);
    }
    
    // Anomaly insights
    const clientsWithAnomalies = topClients.filter(c => c.anomalies && c.anomalies.length > 0).length;
    if (clientsWithAnomalies > 5) {
      insights.push(`${clientsWithAnomalies} clients show unusual usage patterns`);
    }
    
    return insights;
  }

  private generateRecommendations(topClients: ClientUsage[], patterns: any): string[] {
    const recommendations: string[] = [];
    
    // Heavy user recommendations
    const heavyUsers = topClients.filter(c => c.metrics.dataUsage.total > 1000); // > 1TB
    if (heavyUsers.length > 0) {
      recommendations.push(`Consider offering unlimited or higher-tier plans to ${heavyUsers.length} heavy users`);
    }
    
    // Underutilized services
    const underutilized = topClients.filter(c => c.usageScore < 30);
    if (underutilized.length > 5) {
      recommendations.push(`${underutilized.length} clients have low utilization - consider plan downgrades or engagement campaigns`);
    }
    
    // Peak hour management
    if (patterns.peakHours.length > 0) {
      recommendations.push('Implement traffic shaping or offer off-peak incentives to balance network load');
    }
    
    // Anomaly-based recommendations
    const spikeClients = topClients.filter(c => 
      c.anomalies?.some(a => a.type === 'bandwidth_spike')
    );
    if (spikeClients.length > 3) {
      recommendations.push('Investigate bandwidth spikes - possible streaming or backup activities');
    }
    
    return recommendations;
  }

  private summarizeAnomalies(clientUsageData: ClientUsage[]): any {
    const allAnomalies = clientUsageData.flatMap(c => c.anomalies || []);
    
    const byType: Record<string, number> = {};
    const bySeverity: Record<string, number> = {};
    
    allAnomalies.forEach(anomaly => {
      byType[anomaly.type] = (byType[anomaly.type] || 0) + 1;
      bySeverity[anomaly.severity] = (bySeverity[anomaly.severity] || 0) + 1;
    });
    
    return {
      total: allAnomalies.length,
      affectedClients: clientUsageData.filter(c => c.anomalies && c.anomalies.length > 0).length,
      byType,
      bySeverity,
      topAnomalies: allAnomalies
        .filter(a => a.severity === 'high' || a.severity === 'medium')
        .slice(0, 10),
    };
  }
}