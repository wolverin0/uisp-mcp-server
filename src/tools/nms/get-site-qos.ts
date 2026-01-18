import { z } from 'zod';
import { BaseTool, ToolMetadata } from '../base-tool';
import { nmsClient } from '../../utils/api-client';

const inputSchema = z.object({
  siteId: z.string(),
  includeRules: z.boolean().default(true),
  includeStatistics: z.boolean().default(true),
});

type Input = z.infer<typeof inputSchema>;

interface QoSRule {
  id: string;
  name: string;
  enabled: boolean;
  priority: number;
  direction: 'upload' | 'download' | 'both';
  match: {
    protocol?: string;
    port?: number | string; // Can be range like "8000-9000"
    sourceIp?: string;
    destinationIp?: string;
    dscp?: number;
    application?: string;
  };
  action: {
    type: 'shape' | 'police' | 'priority' | 'drop';
    bandwidth?: number; // Mbps
    burstSize?: number; // KB
    queue?: string;
    mark?: number;
  };
  statistics?: {
    matchedPackets: number;
    matchedBytes: number;
    droppedPackets: number;
    droppedBytes: number;
    lastMatched?: string;
  };
}

interface QoSQueue {
  id: string;
  name: string;
  type: 'fifo' | 'fair' | 'priority' | 'weighted';
  bandwidth: number; // Mbps or percentage
  priority: number;
  weight?: number;
  currentUsage: number; // Mbps
  peakUsage: number; // Mbps
  avgLatency: number; // ms
  dropRate: number; // percentage
}

interface SiteQoS {
  siteId: string;
  siteName: string;
  enabled: boolean;
  mode: 'simple' | 'advanced' | 'custom';
  totalBandwidth: {
    download: number; // Mbps
    upload: number; // Mbps
  };
  guaranteedBandwidth: {
    download: number; // Mbps
    upload: number; // Mbps
  };
  burstable: boolean;
  burstLimit?: {
    download: number; // Mbps
    upload: number; // Mbps
    duration: number; // seconds
  };
  queues: QoSQueue[];
  rules?: QoSRule[];
  statistics?: {
    currentUsage: {
      download: number; // Mbps
      upload: number; // Mbps
    };
    peakUsage: {
      download: number; // Mbps
      upload: number; // Mbps
      time: string;
    };
    shapedTraffic: number; // percentage
    droppedPackets: number;
    avgLatency: number; // ms
  };
  lastUpdated: string;
}

interface Output {
  success: boolean;
  qos?: SiteQoS;
  error?: {
    message: string;
    code: string;
  };
}

export class GetSiteQoSTool extends BaseTool<Input, Output> {
  metadata: ToolMetadata = {
    name: 'uisp_get_site_qos',
    description: 'Get QoS (Quality of Service) configuration for a site',
    category: 'nms',
  };

  inputSchema = inputSchema;

  protected async run(params: Input): Promise<Output> {
    try {
      // Get site info
      const site = await nmsClient.get<any>(`/sites/${params.siteId}`);

      // Get QoS configuration
      const qosConfig = await nmsClient.get<any>(
        `/sites/${params.siteId}/qos`
      );

      // Get QoS rules if requested
      let rules;
      if (params.includeRules && qosConfig.enabled) {
        rules = await nmsClient.get<QoSRule[]>(
          `/sites/${params.siteId}/qos/rules`
        );
      }

      // Get QoS statistics if requested
      let statistics;
      if (params.includeStatistics && qosConfig.enabled) {
        statistics = await nmsClient.get<any>(
          `/sites/${params.siteId}/qos/statistics`
        );
      }

      // Transform to our format
      const siteQoS: SiteQoS = {
        siteId: params.siteId,
        siteName: site.name,
        enabled: qosConfig.enabled || false,
        mode: qosConfig.mode || 'simple',
        totalBandwidth: {
          download: qosConfig.totalDownload || 0,
          upload: qosConfig.totalUpload || 0,
        },
        guaranteedBandwidth: {
          download: qosConfig.guaranteedDownload || 0,
          upload: qosConfig.guaranteedUpload || 0,
        },
        burstable: qosConfig.burstable || false,
        burstLimit: qosConfig.burstLimit,
        queues: qosConfig.queues || [],
        rules,
        statistics,
        lastUpdated: qosConfig.lastUpdated || new Date().toISOString(),
      };

      return {
        success: true,
        qos: siteQoS,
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
          message: error.message || 'Failed to get site QoS configuration',
          code: error.code || 'GET_SITE_QOS_ERROR',
        },
      };
    }
  }
}