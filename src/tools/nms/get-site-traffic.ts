import { z } from 'zod';
import { BaseTool, ToolMetadata } from '../base-tool';
import { nmsClient } from '../../utils/api-client';

const inputSchema = z.object({
  siteId: z.string(),
  interval: z.enum(['minute', 'hour', 'day', 'week', 'month']).default('hour'),
  startTime: z.string().optional(), // ISO date
  endTime: z.string().optional(), // ISO date
  includeDeviceBreakdown: z.boolean().default(true),
  includeProtocolBreakdown: z.boolean().default(true),
});

type Input = z.infer<typeof inputSchema>;

interface TrafficData {
  timestamp: string;
  download: number; // Mbps
  upload: number; // Mbps
  total: number; // Mbps
  packets: {
    download: number;
    upload: number;
  };
  errors: number;
  drops: number;
}

interface DeviceTraffic {
  deviceId: string;
  deviceName: string;
  download: number; // GB
  upload: number; // GB
  total: number; // GB
  percentage: number; // of total site traffic
}

interface ProtocolTraffic {
  protocol: string;
  port?: number;
  download: number; // GB
  upload: number; // GB
  total: number; // GB
  percentage: number;
  applications?: string[];
}

interface SiteTraffic {
  siteId: string;
  siteName: string;
  period: {
    start: string;
    end: string;
    interval: string;
  };
  summary: {
    totalDownload: number; // GB
    totalUpload: number; // GB
    totalTraffic: number; // GB
    peakDownload: number; // Mbps
    peakUpload: number; // Mbps
    peakTime: string;
    avgDownload: number; // Mbps
    avgUpload: number; // Mbps
    utilization: number; // percentage
  };
  timeSeries: TrafficData[];
  deviceBreakdown?: DeviceTraffic[];
  protocolBreakdown?: ProtocolTraffic[];
  topApplications?: Array<{
    name: string;
    traffic: number; // GB
    percentage: number;
  }>;
}

interface Output {
  success: boolean;
  traffic?: SiteTraffic;
  error?: {
    message: string;
    code: string;
  };
}

export class GetSiteTrafficTool extends BaseTool<Input, Output> {
  metadata: ToolMetadata = {
    name: 'uisp_get_site_traffic',
    description: 'Get traffic statistics and analytics for a site',
    category: 'nms',
  };

  inputSchema = inputSchema;

  protected async run(params: Input): Promise<Output> {
    try {
      // Get site info first
      const site = await nmsClient.get<any>(`/sites/${params.siteId}`);

      // Build query parameters
      const queryParams: any = {
        interval: params.interval,
      };

      if (params.startTime) {
        queryParams.startTime = params.startTime;
      }
      if (params.endTime) {
        queryParams.endTime = params.endTime;
      }

      // Get traffic data
      const traffic = await nmsClient.get<any>(
        `/sites/${params.siteId}/traffic`,
        queryParams
      );

      // Get device breakdown if requested
      let deviceBreakdown;
      if (params.includeDeviceBreakdown) {
        const deviceTraffic = await nmsClient.get<DeviceTraffic[]>(
          `/sites/${params.siteId}/traffic/devices`,
          queryParams
        );
        deviceBreakdown = deviceTraffic;
      }

      // Get protocol breakdown if requested
      let protocolBreakdown;
      if (params.includeProtocolBreakdown) {
        const protocolTraffic = await nmsClient.get<ProtocolTraffic[]>(
          `/sites/${params.siteId}/traffic/protocols`,
          queryParams
        );
        protocolBreakdown = protocolTraffic;
      }

      // Calculate summary statistics
      const timeSeries = traffic.data || [];
      let totalDownload = 0;
      let totalUpload = 0;
      let peakDownload = 0;
      let peakUpload = 0;
      let peakTime = '';

      timeSeries.forEach((point: TrafficData) => {
        totalDownload += point.download;
        totalUpload += point.upload;
        
        if (point.download > peakDownload) {
          peakDownload = point.download;
          peakTime = point.timestamp;
        }
        if (point.upload > peakUpload) {
          peakUpload = point.upload;
        }
      });

      const avgDownload = timeSeries.length > 0 ? totalDownload / timeSeries.length : 0;
      const avgUpload = timeSeries.length > 0 ? totalUpload / timeSeries.length : 0;

      // Convert to GB for totals (assuming data points are in Mbps)
      const hoursInPeriod = timeSeries.length * (params.interval === 'minute' ? 1/60 : 
                                                  params.interval === 'hour' ? 1 : 
                                                  params.interval === 'day' ? 24 : 
                                                  params.interval === 'week' ? 168 : 720);
      totalDownload = (totalDownload * hoursInPeriod * 3600) / 8 / 1024; // Mbps to GB
      totalUpload = (totalUpload * hoursInPeriod * 3600) / 8 / 1024;

      const siteTraffic: SiteTraffic = {
        siteId: params.siteId,
        siteName: site.name,
        period: {
          start: params.startTime || traffic.startTime,
          end: params.endTime || traffic.endTime,
          interval: params.interval,
        },
        summary: {
          totalDownload,
          totalUpload,
          totalTraffic: totalDownload + totalUpload,
          peakDownload,
          peakUpload,
          peakTime,
          avgDownload,
          avgUpload,
          utilization: traffic.utilization || 0,
        },
        timeSeries,
        deviceBreakdown,
        protocolBreakdown,
        topApplications: traffic.topApplications,
      };

      return {
        success: true,
        traffic: siteTraffic,
      };
    } catch (error: any) {
      if (error.code === 'NMS_404') {
        return {
          success: false,
          error: {
            message: `Site with ID ${params.siteId} not found`,
            code: 'SITE_NOT_FOUND',
          },
        };
      }

      return {
        success: false,
        error: {
          message: error.message || 'Failed to get site traffic',
          code: error.code || 'GET_SITE_TRAFFIC_ERROR',
        },
      };
    }
  }
}