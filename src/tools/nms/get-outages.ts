import { z } from 'zod';
import { BaseTool, ToolMetadata } from '../base-tool';
import { nmsClient } from '../../utils/api-client';

const inputSchema = z.object({
  deviceId: z.string().optional(), // Specific device or all
  siteId: z.string().optional(), // Specific site
  startTime: z.string().optional(), // ISO date
  endTime: z.string().optional(), // ISO date
  type: z.enum(['power', 'network', 'device', 'all']).default('all'),
  minDuration: z.number().min(0).optional(), // Minimum outage duration in seconds
  count: z.number().min(1).max(1000).default(100),
  page: z.number().min(1).default(1),
});

type Input = z.infer<typeof inputSchema>;

interface Outage {
  id: string;
  deviceId?: string;
  deviceName?: string;
  siteId?: string;
  siteName?: string;
  type: 'power' | 'network' | 'device';
  startTime: string;
  endTime?: string;
  duration: number; // seconds
  status: 'active' | 'resolved';
  cause?: string;
  affectedClients: number;
  affectedServices: number;
  notes?: string;
  acknowledgement?: {
    user: string;
    time: string;
    note: string;
  };
}

interface OutageStatistics {
  totalOutages: number;
  totalDuration: number; // seconds
  avgDuration: number; // seconds
  mtbf: number; // Mean time between failures in hours
  availability: number; // percentage
}

interface Output {
  success: boolean;
  outages?: Outage[];
  statistics?: OutageStatistics;
  pagination?: {
    total: number;
    page: number;
    count: number;
  };
  error?: {
    message: string;
    code: string;
  };
}

export class GetOutagesTool extends BaseTool<Input, Output> {
  metadata: ToolMetadata = {
    name: 'uisp_get_outages',
    description: 'Get historical outage information for devices or sites',
    category: 'nms',
  };

  inputSchema = inputSchema;

  protected async run(params: Input): Promise<Output> {
    try {
      const queryParams: any = {
        count: params.count,
        page: params.page,
      };

      if (params.deviceId) {
        queryParams.deviceId = params.deviceId;
      }
      if (params.siteId) {
        queryParams.siteId = params.siteId;
      }
      if (params.startTime) {
        queryParams.startTime = params.startTime;
      }
      if (params.endTime) {
        queryParams.endTime = params.endTime;
      }
      if (params.type !== 'all') {
        queryParams.type = params.type;
      }
      if (params.minDuration !== undefined) {
        queryParams.minDuration = params.minDuration;
      }

      // Get outages - UISP NMS API v2.1 uses count/page pagination
      const response = await nmsClient.get<{
        items: Outage[];
        total: number;
        statistics?: OutageStatistics;
      }>('/outages', queryParams);

      // Calculate additional statistics if not provided
      let statistics = response.statistics;
      if (!statistics && response.items.length > 0) {
        const now = new Date();
        const resolved = response.items.filter(o => o.status === 'resolved');
        const totalDuration = resolved.reduce((sum, o) => sum + o.duration, 0);
        
        // Calculate time period for availability
        let startDate = params.startTime ? new Date(params.startTime) : 
                       new Date(response.items[response.items.length - 1].startTime);
        let endDate = params.endTime ? new Date(params.endTime) : now;
        let totalTime = (endDate.getTime() - startDate.getTime()) / 1000; // seconds
        
        statistics = {
          totalOutages: response.total,
          totalDuration,
          avgDuration: resolved.length > 0 ? totalDuration / resolved.length : 0,
          mtbf: response.total > 1 ? totalTime / response.total / 3600 : 0, // hours
          availability: totalTime > 0 ? ((totalTime - totalDuration) / totalTime) * 100 : 100,
        };
      }

      return {
        success: true,
        outages: response.items,
        statistics,
        pagination: {
          total: response.total,
          page: params.page,
          count: params.count,
        },
      };
    } catch (error: any) {
      return {
        success: false,
        error: {
          message: error.message || 'Failed to get outages',
          code: error.code || 'GET_OUTAGES_ERROR',
        },
      };
    }
  }
}