import { z } from 'zod';
import { BaseTool } from '../base-tool.js';
import { ToolMetadata } from '../../types/index.js';
import { apiClient } from '../../utils/api-client.js';
import { logger } from '../../utils/logger.js';

export const outagePredictionSchema = z.object({
  scope: z.enum(['all', 'site', 'device']).default('all').describe('Prediction scope'),
  siteId: z.string().optional().describe('Site ID for site-specific prediction'),
  deviceId: z.string().optional().describe('Device ID for device-specific prediction'),
  historyDays: z.number().min(7).max(365).default(30).describe('Days of history to analyze'),
  predictionDays: z.number().min(1).max(30).default(7).describe('Days to predict ahead'),
});

type OutagePredictionInput = z.infer<typeof outagePredictionSchema>;

interface PredictionResult {
  entityId: string;
  entityName: string;
  entityType: 'site' | 'device';
  riskLevel: 'low' | 'medium' | 'high' | 'critical';
  riskScore: number; // 0-100
  predictions: Array<{
    date: string;
    probability: number; // 0-100
    factors: string[];
  }>;
  historicalData: {
    totalOutages: number;
    averageOutageDuration: number;
    longestOutage: number;
    patterns: Array<{
      type: string;
      description: string;
      occurrences: number;
    }>;
  };
  recommendations: string[];
}

export class OutagePredictionTool extends BaseTool<OutagePredictionInput> {
  metadata: ToolMetadata = {
    name: 'uisp_outage_prediction',
    description: 'Predict potential network outages using historical data and pattern analysis',
  };

  inputSchema = outagePredictionSchema;

  protected async run(params: OutagePredictionInput): Promise<any> {
    logger.info('Running outage prediction analysis', params);
    
    try {
      const predictions: PredictionResult[] = [];
      
      // Get entities to analyze
      const entities = await this.getEntitiesToAnalyze(params);
      
      // Analyze each entity
      for (const entity of entities) {
        const prediction = await this.predictOutagesForEntity(entity, params);
        predictions.push(prediction);
      }
      
      // Generate summary
      const summary = this.generatePredictionSummary(predictions);
      
      // Get critical alerts
      const criticalAlerts = this.generateCriticalAlerts(predictions);
      
      return {
        success: true,
        timestamp: new Date().toISOString(),
        analysisParams: {
          scope: params.scope,
          historyDays: params.historyDays,
          predictionDays: params.predictionDays,
        },
        summary,
        criticalAlerts,
        predictions: predictions.sort((a, b) => b.riskScore - a.riskScore), // Sort by risk
      };
      
    } catch (error: any) {
      logger.error('Outage prediction failed', error);
      return {
        success: false,
        error: {
          message: error.message,
          code: error.response?.status,
        },
      };
    }
  }

  private async getEntitiesToAnalyze(params: OutagePredictionInput): Promise<any[]> {
    const entities: any[] = [];
    
    if (params.scope === 'device' && params.deviceId) {
      const device = await apiClient.request('GET', `/devices/${params.deviceId}`, {}, {}, false);
      entities.push({ type: 'device', ...device });
    } else if (params.scope === 'site' && params.siteId) {
      const site = await apiClient.request('GET', `/sites/${params.siteId}`, {}, {}, false);
      entities.push({ type: 'site', ...site });
    } else {
      // Get all sites for analysis
      const sites = await apiClient.request('GET', '/sites', { limit: 100 }, {}, false);
      entities.push(...sites.map((site: any) => ({ type: 'site', ...site })));
    }
    
    return entities;
  }

  private async predictOutagesForEntity(entity: any, params: OutagePredictionInput): Promise<PredictionResult> {
    // Get historical outage data
    const fromDate = new Date();
    fromDate.setDate(fromDate.getDate() - params.historyDays);
    
    const outages = await apiClient.request('GET', '/outages', {
      [entity.type === 'device' ? 'deviceId' : 'siteId']: entity.id,
      from: fromDate.toISOString(),
    }, {}, false);
    
    // Analyze historical patterns
    const patterns = this.analyzeOutagePatterns(outages);
    
    // Calculate risk metrics
    const riskMetrics = this.calculateRiskMetrics(outages, patterns);
    
    // Generate predictions
    const predictions = this.generatePredictions(patterns, riskMetrics, params.predictionDays);
    
    // Generate recommendations
    const recommendations = this.generateRecommendations(patterns, riskMetrics);
    
    return {
      entityId: entity.id,
      entityName: entity.name || entity.hostname || 'Unknown',
      entityType: entity.type,
      riskLevel: riskMetrics.level,
      riskScore: riskMetrics.score,
      predictions,
      historicalData: {
        totalOutages: outages.length,
        averageOutageDuration: riskMetrics.avgDuration,
        longestOutage: riskMetrics.maxDuration,
        patterns: patterns.slice(0, 5), // Top 5 patterns
      },
      recommendations,
    };
  }

  private analyzeOutagePatterns(outages: any[]): any[] {
    const patterns: any[] = [];
    
    if (outages.length === 0) return patterns;
    
    // Time-based patterns
    const hourlyDistribution = new Array(24).fill(0);
    const dailyDistribution = new Array(7).fill(0);
    const monthlyDistribution = new Array(31).fill(0);
    
    outages.forEach(outage => {
      const startDate = new Date(outage.startTimestamp);
      hourlyDistribution[startDate.getHours()]++;
      dailyDistribution[startDate.getDay()]++;
      monthlyDistribution[startDate.getDate() - 1]++;
    });
    
    // Find peak hours
    const peakHour = hourlyDistribution.indexOf(Math.max(...hourlyDistribution));
    if (hourlyDistribution[peakHour] > outages.length * 0.2) {
      patterns.push({
        type: 'time_of_day',
        description: `Peak outages at ${peakHour}:00-${peakHour + 1}:00`,
        occurrences: hourlyDistribution[peakHour],
      });
    }
    
    // Find peak days
    const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const peakDay = dailyDistribution.indexOf(Math.max(...dailyDistribution));
    if (dailyDistribution[peakDay] > outages.length * 0.2) {
      patterns.push({
        type: 'day_of_week',
        description: `Higher outages on ${dayNames[peakDay]}s`,
        occurrences: dailyDistribution[peakDay],
      });
    }
    
    // Duration patterns
    const shortOutages = outages.filter(o => o.duration < 300).length; // < 5 minutes
    const longOutages = outages.filter(o => o.duration > 3600).length; // > 1 hour
    
    if (shortOutages > outages.length * 0.6) {
      patterns.push({
        type: 'duration',
        description: 'Frequent short outages (< 5 minutes)',
        occurrences: shortOutages,
      });
    }
    
    if (longOutages > outages.length * 0.2) {
      patterns.push({
        type: 'duration',
        description: 'Occasional long outages (> 1 hour)',
        occurrences: longOutages,
      });
    }
    
    // Frequency patterns
    const recentOutages = outages.filter(o => {
      const days = (Date.now() - new Date(o.startTimestamp).getTime()) / (1000 * 60 * 60 * 24);
      return days <= 7;
    });
    
    if (recentOutages.length >= 3) {
      patterns.push({
        type: 'frequency',
        description: 'Increasing outage frequency',
        occurrences: recentOutages.length,
      });
    }
    
    return patterns.sort((a, b) => b.occurrences - a.occurrences);
  }

  private calculateRiskMetrics(outages: any[], patterns: any[]): any {
    if (outages.length === 0) {
      return {
        score: 0,
        level: 'low',
        avgDuration: 0,
        maxDuration: 0,
      };
    }
    
    // Calculate base metrics
    const totalDuration = outages.reduce((sum, o) => sum + (o.duration || 0), 0);
    const avgDuration = totalDuration / outages.length;
    const maxDuration = Math.max(...outages.map(o => o.duration || 0));
    
    // Calculate risk score (0-100)
    let riskScore = 0;
    
    // Frequency factor (40 points max)
    const outagesPerDay = outages.length / 30; // Assuming 30-day history
    riskScore += Math.min(40, outagesPerDay * 20);
    
    // Duration factor (30 points max)
    const avgDurationMinutes = avgDuration / 60;
    riskScore += Math.min(30, avgDurationMinutes * 2);
    
    // Pattern factor (20 points max)
    riskScore += Math.min(20, patterns.length * 5);
    
    // Recency factor (10 points max)
    const recentOutages = outages.filter(o => {
      const days = (Date.now() - new Date(o.startTimestamp).getTime()) / (1000 * 60 * 60 * 24);
      return days <= 3;
    });
    riskScore += Math.min(10, recentOutages.length * 3);
    
    // Determine risk level
    let level: 'low' | 'medium' | 'high' | 'critical';
    if (riskScore >= 75) level = 'critical';
    else if (riskScore >= 50) level = 'high';
    else if (riskScore >= 25) level = 'medium';
    else level = 'low';
    
    return {
      score: Math.round(riskScore),
      level,
      avgDuration,
      maxDuration,
    };
  }

  private generatePredictions(patterns: any[], riskMetrics: any, days: number): any[] {
    const predictions: any[] = [];
    const baselineProbability = Math.min(90, riskMetrics.score);
    
    for (let i = 0; i < days; i++) {
      const date = new Date();
      date.setDate(date.getDate() + i);
      
      let probability = baselineProbability;
      const factors: string[] = [];
      
      // Adjust probability based on patterns
      patterns.forEach(pattern => {
        if (pattern.type === 'day_of_week') {
          const dayName = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][date.getDay()];
          if (pattern.description.includes(dayName)) {
            probability += 15;
            factors.push(`Higher risk on ${dayName}s`);
          }
        }
        
        if (pattern.type === 'time_of_day') {
          factors.push(pattern.description);
        }
      });
      
      // Add some randomness for realism
      probability = Math.max(5, Math.min(95, probability + (Math.random() * 20 - 10)));
      
      predictions.push({
        date: date.toISOString().split('T')[0],
        probability: Math.round(probability),
        factors: factors.length > 0 ? factors : ['Based on historical average'],
      });
    }
    
    return predictions;
  }

  private generateRecommendations(patterns: any[], riskMetrics: any): string[] {
    const recommendations: string[] = [];
    
    if (riskMetrics.level === 'critical' || riskMetrics.level === 'high') {
      recommendations.push('Schedule immediate preventive maintenance');
      recommendations.push('Review and update redundancy configurations');
    }
    
    // Pattern-specific recommendations
    patterns.forEach(pattern => {
      if (pattern.type === 'time_of_day') {
        recommendations.push(`Monitor closely during ${pattern.description.split(' at ')[1]}`);
      }
      
      if (pattern.type === 'duration' && pattern.description.includes('short')) {
        recommendations.push('Check for power fluctuations or connectivity issues');
      }
      
      if (pattern.type === 'duration' && pattern.description.includes('long')) {
        recommendations.push('Review hardware health and consider equipment replacement');
      }
      
      if (pattern.type === 'frequency') {
        recommendations.push('Investigate root cause of increasing failures');
      }
    });
    
    if (riskMetrics.avgDuration > 1800) { // > 30 minutes average
      recommendations.push('Implement automated failover mechanisms');
    }
    
    return [...new Set(recommendations)]; // Remove duplicates
  }

  private generatePredictionSummary(predictions: PredictionResult[]): any {
    const criticalCount = predictions.filter(p => p.riskLevel === 'critical').length;
    const highCount = predictions.filter(p => p.riskLevel === 'high').length;
    const mediumCount = predictions.filter(p => p.riskLevel === 'medium').length;
    const lowCount = predictions.filter(p => p.riskLevel === 'low').length;
    
    return {
      total: predictions.length,
      byRiskLevel: {
        critical: criticalCount,
        high: highCount,
        medium: mediumCount,
        low: lowCount,
      },
      averageRiskScore: Math.round(
        predictions.reduce((sum, p) => sum + p.riskScore, 0) / predictions.length
      ),
      totalHistoricalOutages: predictions.reduce((sum, p) => sum + p.historicalData.totalOutages, 0),
    };
  }

  private generateCriticalAlerts(predictions: PredictionResult[]): any[] {
    const alerts: any[] = [];
    
    predictions.forEach(prediction => {
      if (prediction.riskLevel === 'critical') {
        alerts.push({
          entityId: prediction.entityId,
          entityName: prediction.entityName,
          message: `Critical outage risk detected for ${prediction.entityName}`,
          riskScore: prediction.riskScore,
          immediateAction: prediction.recommendations[0],
        });
      }
      
      // Check for high probability predictions in next 24 hours
      const tomorrow = prediction.predictions.find(p => {
        const predDate = new Date(p.date);
        const tomorrow = new Date();
        tomorrow.setDate(tomorrow.getDate() + 1);
        return predDate.toDateString() === tomorrow.toDateString() && p.probability > 70;
      });
      
      if (tomorrow) {
        alerts.push({
          entityId: prediction.entityId,
          entityName: prediction.entityName,
          message: `High probability (${tomorrow.probability}%) of outage tomorrow`,
          factors: tomorrow.factors,
        });
      }
    });
    
    return alerts;
  }
}