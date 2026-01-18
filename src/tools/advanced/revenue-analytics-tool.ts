import { z } from 'zod';
import { BaseTool } from '../base-tool.js';
import { ToolMetadata } from '../../types/index.js';
import { apiClient } from '../../utils/api-client.js';
import { logger } from '../../utils/logger.js';

export const revenueAnalyticsSchema = z.object({
  reportType: z.enum(['summary', 'detailed', 'forecast', 'comparison']).default('summary'),
  period: z.enum(['daily', 'weekly', 'monthly', 'quarterly', 'yearly']).default('monthly'),
  startDate: z.string().optional().describe('Start date (ISO 8601)'),
  endDate: z.string().optional().describe('End date (ISO 8601)'),
  groupBy: z.enum(['client', 'service_plan', 'payment_method', 'status']).optional(),
  includeChurn: z.boolean().default(true).describe('Include churn analysis'),
  includeForecast: z.boolean().default(false).describe('Include revenue forecast'),
  forecastMonths: z.number().min(1).max(12).default(3).describe('Months to forecast'),
});

type RevenueAnalyticsInput = z.infer<typeof revenueAnalyticsSchema>;

interface RevenueMetrics {
  totalRevenue: number;
  recurringRevenue: number;
  oneTimeRevenue: number;
  averageRevenuePerUser: number;
  paymentCount: number;
  uniqueClients: number;
  newClients: number;
  churnedClients: number;
  churnRate: number;
  growthRate: number;
}

interface RevenueBreakdown {
  category: string;
  revenue: number;
  percentage: number;
  count: number;
  trend: 'up' | 'down' | 'stable';
  changePercent: number;
}

export class RevenueAnalyticsTool extends BaseTool<RevenueAnalyticsInput> {
  metadata: ToolMetadata = {
    name: 'uisp_revenue_analytics',
    description: 'Generate comprehensive revenue analytics reports with trends and forecasts',
  };

  inputSchema = revenueAnalyticsSchema;

  protected async run(params: RevenueAnalyticsInput): Promise<any> {
    logger.info('Generating revenue analytics report', params);
    
    try {
      // Set date range
      const { startDate, endDate } = this.getDateRange(params);
      
      // Fetch data
      const [payments, invoices, clients, services] = await Promise.all([
        this.getPayments(startDate, endDate),
        this.getInvoices(startDate, endDate),
        this.getClients(),
        this.getServices(),
      ]);
      
      // Calculate metrics
      const currentMetrics = this.calculateMetrics(payments, invoices, clients, services, startDate, endDate);
      
      // Get previous period for comparison
      const previousPeriod = this.getPreviousPeriod(startDate, endDate);
      const previousMetrics = await this.getPreviousPeriodMetrics(previousPeriod.start, previousPeriod.end);
      
      // Generate report based on type
      let report: any = {
        success: true,
        reportType: params.reportType,
        period: {
          start: startDate,
          end: endDate,
          duration: params.period,
        },
        metrics: currentMetrics,
        comparison: this.compareMetrics(currentMetrics, previousMetrics),
      };
      
      switch (params.reportType) {
        case 'detailed':
          report.breakdown = await this.generateDetailedBreakdown(payments, params);
          report.topClients = this.getTopClients(payments, 10);
          report.paymentMethods = this.analyzePaymentMethods(payments);
          break;
          
        case 'forecast':
          report.forecast = this.generateForecast(payments, invoices, params.forecastMonths);
          break;
          
        case 'comparison':
          report.periodComparison = await this.generatePeriodComparison(params);
          break;
      }
      
      // Add churn analysis if requested
      if (params.includeChurn) {
        report.churnAnalysis = await this.analyzeChurn(clients, services, startDate, endDate);
      }
      
      // Add insights and recommendations
      report.insights = this.generateInsights(currentMetrics, previousMetrics, report);
      report.recommendations = this.generateRecommendations(report);
      
      return report;
      
    } catch (error: any) {
      logger.error('Revenue analytics failed', error);
      return {
        success: false,
        error: {
          message: error.message,
          code: error.response?.status,
        },
      };
    }
  }

  private getDateRange(params: RevenueAnalyticsInput): { startDate: string; endDate: string } {
    const endDate = params.endDate ? new Date(params.endDate) : new Date();
    let startDate: Date;
    
    if (params.startDate) {
      startDate = new Date(params.startDate);
    } else {
      startDate = new Date(endDate);
      switch (params.period) {
        case 'daily':
          startDate.setDate(startDate.getDate() - 1);
          break;
        case 'weekly':
          startDate.setDate(startDate.getDate() - 7);
          break;
        case 'monthly':
          startDate.setMonth(startDate.getMonth() - 1);
          break;
        case 'quarterly':
          startDate.setMonth(startDate.getMonth() - 3);
          break;
        case 'yearly':
          startDate.setFullYear(startDate.getFullYear() - 1);
          break;
      }
    }
    
    return {
      startDate: startDate.toISOString(),
      endDate: endDate.toISOString(),
    };
  }

  private async getPayments(startDate: string, endDate: string): Promise<any[]> {
    return apiClient.request('GET', '/payments', {
      createdDateFrom: startDate,
      createdDateTo: endDate,
      limit: 10000,
    });
  }

  private async getInvoices(startDate: string, endDate: string): Promise<any[]> {
    return apiClient.request('GET', '/invoices', {
      createdDateFrom: startDate,
      createdDateTo: endDate,
      limit: 10000,
    });
  }

  private async getClients(): Promise<any[]> {
    return apiClient.request('GET', '/clients', {
      limit: 10000,
    });
  }

  private async getServices(): Promise<any[]> {
    return apiClient.request('GET', '/clients/services', {
      limit: 10000,
    });
  }

  private calculateMetrics(payments: any[], invoices: any[], clients: any[], services: any[], startDate: string, endDate: string): RevenueMetrics {
    const totalRevenue = payments.reduce((sum, p) => sum + (p.amount || 0), 0);
    
    // Separate recurring vs one-time
    const recurringPayments = payments.filter(p => p.note?.toLowerCase().includes('monthly') || p.note?.toLowerCase().includes('recurring'));
    const recurringRevenue = recurringPayments.reduce((sum, p) => sum + (p.amount || 0), 0);
    const oneTimeRevenue = totalRevenue - recurringRevenue;
    
    // Unique clients who made payments
    const uniqueClientIds = new Set(payments.map(p => p.clientId));
    const uniqueClients = uniqueClientIds.size;
    
    // ARPU
    const averageRevenuePerUser = uniqueClients > 0 ? totalRevenue / uniqueClients : 0;
    
    // New clients (created within period)
    const newClients = clients.filter(c => {
      const createdDate = new Date(c.createdDate);
      return createdDate >= new Date(startDate) && createdDate <= new Date(endDate);
    }).length;
    
    // Churned clients (services ended within period)
    const churnedServices = services.filter(s => {
      if (!s.activeUntil) return false;
      const endDate = new Date(s.activeUntil);
      return endDate >= new Date(startDate) && endDate <= new Date(endDate);
    });
    const churnedClients = new Set(churnedServices.map(s => s.clientId)).size;
    
    // Churn rate
    const activeClients = services.filter(s => s.status === 'active').length;
    const churnRate = activeClients > 0 ? (churnedClients / activeClients) * 100 : 0;
    
    return {
      totalRevenue,
      recurringRevenue,
      oneTimeRevenue,
      averageRevenuePerUser,
      paymentCount: payments.length,
      uniqueClients,
      newClients,
      churnedClients,
      churnRate,
      growthRate: 0, // Will be calculated in comparison
    };
  }

  private async getPreviousPeriodMetrics(startDate: string, endDate: string): Promise<RevenueMetrics> {
    const [payments, invoices, clients, services] = await Promise.all([
      this.getPayments(startDate, endDate),
      this.getInvoices(startDate, endDate),
      this.getClients(),
      this.getServices(),
    ]);
    
    return this.calculateMetrics(payments, invoices, clients, services, startDate, endDate);
  }

  private getPreviousPeriod(startDate: string, endDate: string): { start: string; end: string } {
    const start = new Date(startDate);
    const end = new Date(endDate);
    const duration = end.getTime() - start.getTime();
    
    const previousEnd = new Date(start.getTime() - 1); // Day before current period
    const previousStart = new Date(previousEnd.getTime() - duration);
    
    return {
      start: previousStart.toISOString(),
      end: previousEnd.toISOString(),
    };
  }

  private compareMetrics(current: RevenueMetrics, previous: RevenueMetrics): any {
    const calculateChange = (curr: number, prev: number) => {
      if (prev === 0) return curr > 0 ? 100 : 0;
      return ((curr - prev) / prev) * 100;
    };
    
    return {
      revenue: {
        current: current.totalRevenue,
        previous: previous.totalRevenue,
        change: calculateChange(current.totalRevenue, previous.totalRevenue),
        trend: current.totalRevenue > previous.totalRevenue ? 'up' : 'down',
      },
      arpu: {
        current: current.averageRevenuePerUser,
        previous: previous.averageRevenuePerUser,
        change: calculateChange(current.averageRevenuePerUser, previous.averageRevenuePerUser),
        trend: current.averageRevenuePerUser > previous.averageRevenuePerUser ? 'up' : 'down',
      },
      clients: {
        current: current.uniqueClients,
        previous: previous.uniqueClients,
        change: calculateChange(current.uniqueClients, previous.uniqueClients),
        trend: current.uniqueClients > previous.uniqueClients ? 'up' : 'down',
      },
      churn: {
        current: current.churnRate,
        previous: previous.churnRate,
        change: current.churnRate - previous.churnRate, // Absolute change for rates
        trend: current.churnRate < previous.churnRate ? 'up' : 'down', // Lower is better
      },
    };
  }

  private async generateDetailedBreakdown(payments: any[], params: RevenueAnalyticsInput): Promise<RevenueBreakdown[]> {
    const breakdown: Record<string, { revenue: number; count: number }> = {};
    
    if (!params.groupBy) return [];
    
    // Group payments
    for (const payment of payments) {
      let key: string;
      
      switch (params.groupBy) {
        case 'client':
          key = payment.clientName || `Client ${payment.clientId}`;
          break;
        case 'service_plan':
          // Would need to fetch service details
          key = 'Service Plan'; // Placeholder
          break;
        case 'payment_method':
          key = payment.method || 'Unknown';
          break;
        case 'status':
          key = payment.status || 'Unknown';
          break;
        default:
          key = 'Other';
      }
      
      if (!breakdown[key]) {
        breakdown[key] = { revenue: 0, count: 0 };
      }
      
      breakdown[key].revenue += payment.amount || 0;
      breakdown[key].count++;
    }
    
    // Calculate totals and percentages
    const totalRevenue = Object.values(breakdown).reduce((sum, b) => sum + b.revenue, 0);
    
    return Object.entries(breakdown)
      .map(([category, data]) => ({
        category,
        revenue: data.revenue,
        percentage: (data.revenue / totalRevenue) * 100,
        count: data.count,
        trend: 'stable' as const, // Would need historical data for real trends
        changePercent: 0,
      }))
      .sort((a, b) => b.revenue - a.revenue);
  }

  private getTopClients(payments: any[], limit: number): any[] {
    const clientRevenue: Record<string, { revenue: number; payments: number }> = {};
    
    payments.forEach(payment => {
      const clientId = payment.clientId;
      if (!clientRevenue[clientId]) {
        clientRevenue[clientId] = { revenue: 0, payments: 0 };
      }
      clientRevenue[clientId].revenue += payment.amount || 0;
      clientRevenue[clientId].payments++;
    });
    
    return Object.entries(clientRevenue)
      .map(([clientId, data]) => ({
        clientId,
        revenue: data.revenue,
        payments: data.payments,
        averagePayment: data.revenue / data.payments,
      }))
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, limit);
  }

  private analyzePaymentMethods(payments: any[]): any {
    const methods: Record<string, { count: number; revenue: number }> = {};
    
    payments.forEach(payment => {
      const method = payment.method || 'Unknown';
      if (!methods[method]) {
        methods[method] = { count: 0, revenue: 0 };
      }
      methods[method].count++;
      methods[method].revenue += payment.amount || 0;
    });
    
    return Object.entries(methods).map(([method, data]) => ({
      method,
      count: data.count,
      revenue: data.revenue,
      percentage: (data.count / payments.length) * 100,
    }));
  }

  private generateForecast(payments: any[], invoices: any[], months: number): any {
    // Simple linear regression forecast
    // In production, would use more sophisticated forecasting
    const monthlyRevenue = this.aggregateMonthlyRevenue(payments);
    
    if (monthlyRevenue.length < 3) {
      return { error: 'Insufficient data for forecasting' };
    }
    
    // Calculate trend
    const trend = this.calculateTrend(monthlyRevenue);
    const lastRevenue = monthlyRevenue[monthlyRevenue.length - 1].revenue;
    
    const forecast = [];
    for (let i = 1; i <= months; i++) {
      const date = new Date();
      date.setMonth(date.getMonth() + i);
      
      const forecastedRevenue = lastRevenue + (trend * i);
      forecast.push({
        month: date.toISOString().substring(0, 7),
        revenue: Math.max(0, forecastedRevenue),
        confidence: Math.max(0.5, 1 - (i * 0.1)), // Confidence decreases with time
      });
    }
    
    return {
      trend: trend > 0 ? 'growth' : 'decline',
      monthlyGrowthRate: (trend / lastRevenue) * 100,
      forecast,
    };
  }

  private aggregateMonthlyRevenue(payments: any[]): any[] {
    const monthly: Record<string, number> = {};
    
    payments.forEach(payment => {
      const month = payment.createdDate.substring(0, 7); // YYYY-MM
      monthly[month] = (monthly[month] || 0) + (payment.amount || 0);
    });
    
    return Object.entries(monthly)
      .map(([month, revenue]) => ({ month, revenue }))
      .sort((a, b) => a.month.localeCompare(b.month));
  }

  private calculateTrend(monthlyData: any[]): number {
    if (monthlyData.length < 2) return 0;
    
    // Simple average change
    let totalChange = 0;
    for (let i = 1; i < monthlyData.length; i++) {
      totalChange += monthlyData[i].revenue - monthlyData[i - 1].revenue;
    }
    
    return totalChange / (monthlyData.length - 1);
  }

  private async generatePeriodComparison(params: RevenueAnalyticsInput): Promise<any> {
    // Compare multiple periods
    const periods = [];
    const currentDate = new Date();
    
    for (let i = 0; i < 6; i++) {
      const periodEnd = new Date(currentDate);
      periodEnd.setMonth(periodEnd.getMonth() - i);
      
      const periodStart = new Date(periodEnd);
      periodStart.setMonth(periodStart.getMonth() - 1);
      
      const payments = await this.getPayments(periodStart.toISOString(), periodEnd.toISOString());
      const revenue = payments.reduce((sum, p) => sum + (p.amount || 0), 0);
      
      periods.push({
        period: periodStart.toISOString().substring(0, 7),
        revenue,
        payments: payments.length,
      });
    }
    
    return periods.reverse(); // Chronological order
  }

  private async analyzeChurn(clients: any[], services: any[], startDate: string, endDate: string): Promise<any> {
    const activeServices = services.filter(s => s.status === 'active');
    const suspendedServices = services.filter(s => s.status === 'suspended');
    const endedServices = services.filter(s => {
      if (!s.activeUntil) return false;
      const endDate = new Date(s.activeUntil);
      return endDate >= new Date(startDate) && endDate <= new Date(endDate);
    });
    
    // Group by reason
    const churnReasons: Record<string, number> = {};
    endedServices.forEach(s => {
      const reason = s.endReason || 'Unknown';
      churnReasons[reason] = (churnReasons[reason] || 0) + 1;
    });
    
    return {
      activeServices: activeServices.length,
      suspendedServices: suspendedServices.length,
      churnedServices: endedServices.length,
      churnRate: (endedServices.length / (activeServices.length + endedServices.length)) * 100,
      reasons: Object.entries(churnReasons).map(([reason, count]) => ({
        reason,
        count,
        percentage: (count / endedServices.length) * 100,
      })),
      atRisk: suspendedServices.length, // Suspended services are at risk
    };
  }

  private generateInsights(current: RevenueMetrics, previous: RevenueMetrics, report: any): string[] {
    const insights: string[] = [];
    
    // Revenue insights
    const revenueChange = ((current.totalRevenue - previous.totalRevenue) / previous.totalRevenue) * 100;
    if (Math.abs(revenueChange) > 10) {
      insights.push(`Revenue ${revenueChange > 0 ? 'increased' : 'decreased'} by ${Math.abs(revenueChange).toFixed(1)}%`);
    }
    
    // ARPU insights
    if (current.averageRevenuePerUser > previous.averageRevenuePerUser * 1.1) {
      insights.push('Average revenue per user shows strong growth');
    }
    
    // Churn insights
    if (current.churnRate > 5) {
      insights.push(`High churn rate of ${current.churnRate.toFixed(1)}% requires attention`);
    }
    
    // Payment method insights
    if (report.paymentMethods) {
      const topMethod = report.paymentMethods[0];
      insights.push(`${topMethod.method} accounts for ${topMethod.percentage.toFixed(1)}% of payments`);
    }
    
    return insights;
  }

  private generateRecommendations(report: any): string[] {
    const recommendations: string[] = [];
    
    if (report.metrics.churnRate > 5) {
      recommendations.push('Implement retention campaigns to reduce churn');
    }
    
    if (report.metrics.recurringRevenue < report.metrics.totalRevenue * 0.6) {
      recommendations.push('Focus on converting one-time payments to recurring subscriptions');
    }
    
    if (report.forecast && report.forecast.trend === 'decline') {
      recommendations.push('Investigate declining revenue trend and implement growth strategies');
    }
    
    if (report.churnAnalysis && report.churnAnalysis.atRisk > 10) {
      recommendations.push(`Contact ${report.churnAnalysis.atRisk} suspended accounts to prevent churn`);
    }
    
    return recommendations;
  }
}