import { z } from 'zod';
import { BaseTool, ToolMetadata } from '../base-tool';
import { crmClient } from '../../utils/api-client';

const inputSchema = z.object({
  serviceId: z.string(),
  period: z.enum(['day', 'week', 'month', 'year', 'custom']).default('month'),
  startDate: z.string().optional(), // ISO date for custom period
  endDate: z.string().optional(), // ISO date for custom period
  includeComparison: z.boolean().default(true), // Compare with previous period
});

type Input = z.infer<typeof inputSchema>;

interface UsageData {
  date: string;
  download: number; // GB
  upload: number; // GB
  total: number; // GB
  peakDownload: number; // Mbps
  peakUpload: number; // Mbps
  avgDownload: number; // Mbps
  avgUpload: number; // Mbps
  uptime: number; // percentage
}

interface ServiceStatistics {
  serviceId: string;
  period: {
    start: string;
    end: string;
    days: number;
  };
  summary: {
    totalDownload: number; // GB
    totalUpload: number; // GB
    totalUsage: number; // GB
    avgDailyUsage: number; // GB
    peakDayUsage: number; // GB
    peakDayDate: string;
    avgUptime: number; // percentage
    outages: number;
    totalOutageMinutes: number;
  };
  comparison?: {
    period: {
      start: string;
      end: string;
    };
    usageChange: number; // percentage
    uptimeChange: number; // percentage
    outageChange: number; // percentage
  };
  daily: UsageData[];
  alerts: Array<{
    date: string;
    type: 'high_usage' | 'low_uptime' | 'outage' | 'speed_issue';
    message: string;
    severity: 'low' | 'medium' | 'high';
  }>;
}

interface Output {
  success: boolean;
  statistics?: ServiceStatistics;
  error?: {
    message: string;
    code: string;
  };
}

export class GetServiceStatisticsTool extends BaseTool<Input, Output> {
  metadata: ToolMetadata = {
    name: 'uisp_get_service_statistics',
    description: 'Get detailed usage statistics for a service',
    category: 'crm',
  };

  inputSchema = inputSchema;

  protected async run(params: Input): Promise<Output> {
    try {
      // Calculate date range
      let startDate: Date;
      let endDate: Date;

      if (params.period === 'custom' && params.startDate && params.endDate) {
        startDate = new Date(params.startDate);
        endDate = new Date(params.endDate);
      } else {
        endDate = new Date();
        switch (params.period) {
          case 'day':
            startDate = new Date(endDate.getTime() - 24 * 60 * 60 * 1000);
            break;
          case 'week':
            startDate = new Date(endDate.getTime() - 7 * 24 * 60 * 60 * 1000);
            break;
          case 'month':
            startDate = new Date(endDate.getTime() - 30 * 24 * 60 * 60 * 1000);
            break;
          case 'year':
            startDate = new Date(endDate.getTime() - 365 * 24 * 60 * 60 * 1000);
            break;
          default:
            startDate = new Date(endDate.getTime() - 30 * 24 * 60 * 60 * 1000);
        }
      }

      // Get statistics
      const queryParams = {
        startDate: startDate.toISOString(),
        endDate: endDate.toISOString(),
        includeDaily: true,
        includeAlerts: true,
      };

      const stats = await crmClient.get<any>(
        `/services/${params.serviceId}/statistics`,
        queryParams
      );

      // Calculate comparison period if requested
      let comparison;
      if (params.includeComparison) {
        const periodLength = endDate.getTime() - startDate.getTime();
        const compStartDate = new Date(startDate.getTime() - periodLength);
        const compEndDate = new Date(endDate.getTime() - periodLength);

        const compStats = await crmClient.get<any>(
          `/services/${params.serviceId}/statistics`,
          {
            startDate: compStartDate.toISOString(),
            endDate: compEndDate.toISOString(),
          }
        );

        comparison = {
          period: {
            start: compStartDate.toISOString(),
            end: compEndDate.toISOString(),
          },
          usageChange: ((stats.totalUsage - compStats.totalUsage) / compStats.totalUsage) * 100,
          uptimeChange: stats.avgUptime - compStats.avgUptime,
          outageChange: ((stats.outages - compStats.outages) / (compStats.outages || 1)) * 100,
        };
      }

      // Transform response
      const statistics: ServiceStatistics = {
        serviceId: params.serviceId,
        period: {
          start: startDate.toISOString(),
          end: endDate.toISOString(),
          days: Math.ceil((endDate.getTime() - startDate.getTime()) / (24 * 60 * 60 * 1000)),
        },
        summary: {
          totalDownload: stats.totalDownload || 0,
          totalUpload: stats.totalUpload || 0,
          totalUsage: stats.totalUsage || 0,
          avgDailyUsage: stats.avgDailyUsage || 0,
          peakDayUsage: stats.peakDayUsage || 0,
          peakDayDate: stats.peakDayDate || '',
          avgUptime: stats.avgUptime || 100,
          outages: stats.outages || 0,
          totalOutageMinutes: stats.totalOutageMinutes || 0,
        },
        comparison,
        daily: stats.daily || [],
        alerts: stats.alerts || [],
      };

      return {
        success: true,
        statistics,
      };
    } catch (error: any) {
      if (error.code === 'CRM_404') {
        return {
          success: false,
          error: {
            message: `Service with ID ${params.serviceId} not found`,
            code: 'SERVICE_NOT_FOUND',
          },
        };
      }

      return {
        success: false,
        error: {
          message: error.message || 'Failed to get service statistics',
          code: error.code || 'GET_STATISTICS_ERROR',
        },
      };
    }
  }
}