import { z } from 'zod';
import { BaseTool, ToolMetadata } from '../base-tool';
import { nmsClient } from '../../utils/api-client';

const inputSchema = z.object({
  deviceId: z.string(),
  timeRange: z.enum(['5min', '15min', '1hour', '24hours']).default('15min'),
  topN: z.number().min(5).max(100).default(20), // Top N flows
  protocol: z.string().optional(), // Filter by protocol
  port: z.number().optional(), // Filter by port
  direction: z.enum(['all', 'inbound', 'outbound']).default('all'),
});

type Input = z.infer<typeof inputSchema>;

interface TrafficFlow {
  id: string;
  sourceIp: string;
  sourcePort: number;
  sourceMac?: string;
  sourceHostname?: string;
  destinationIp: string;
  destinationPort: number;
  destinationMac?: string;
  destinationHostname?: string;
  protocol: string; // TCP, UDP, ICMP, etc.
  application?: string; // Detected application
  bytes: number;
  packets: number;
  avgPacketSize: number;
  duration: number; // seconds
  startTime: string;
  endTime?: string;
  active: boolean;
  flags?: string[]; // TCP flags observed
}

interface TrafficStatistics {
  totalFlows: number;
  totalBytes: number;
  totalPackets: number;
  byProtocol: Record<string, {
    flows: number;
    bytes: number;
    percentage: number;
  }>;
  byApplication: Record<string, {
    flows: number;
    bytes: number;
    percentage: number;
  }>;
  topTalkers: Array<{
    ip: string;
    hostname?: string;
    bytes: number;
    percentage: number;
    direction: 'source' | 'destination';
  }>;
  topConversations: Array<{
    sourceIp: string;
    destinationIp: string;
    bytes: number;
    percentage: number;
  }>;
}

interface TrafficAnalysis {
  anomalies?: Array<{
    type: string;
    severity: 'low' | 'medium' | 'high';
    description: string;
    flows: string[]; // Flow IDs
  }>;
  patterns?: Array<{
    type: string;
    description: string;
    confidence: number; // percentage
  }>;
}

interface Output {
  success: boolean;
  flows?: TrafficFlow[];
  statistics?: TrafficStatistics;
  analysis?: TrafficAnalysis;
  error?: {
    message: string;
    code: string;
  };
}

export class GetTrafficFlowTool extends BaseTool<Input, Output> {
  metadata: ToolMetadata = {
    name: 'uisp_get_traffic_flow',
    description: 'Get NetFlow/sFlow traffic analysis and statistics',
    category: 'nms',
  };

  inputSchema = inputSchema;

  protected async run(params: Input): Promise<Output> {
    try {
      // Check if device supports flow collection
      const device = await nmsClient.get<any>(`/devices/${params.deviceId}`);
      
      if (!device.flowCollectionEnabled) {
        return {
          success: false,
          error: {
            message: 'Flow collection is not enabled on this device',
            code: 'FLOW_COLLECTION_DISABLED',
          },
        };
      }

      // Build query parameters
      const queryParams: any = {
        timeRange: params.timeRange,
        limit: params.topN,
      };

      if (params.protocol) {
        queryParams.protocol = params.protocol;
      }
      if (params.port) {
        queryParams.port = params.port;
      }
      if (params.direction !== 'all') {
        queryParams.direction = params.direction;
      }

      // Get traffic flows
      const flowData = await nmsClient.get<any>(
        `/devices/${params.deviceId}/flows`,
        queryParams
      );

      const flows: TrafficFlow[] = flowData.flows || [];
      
      // Calculate statistics
      const statistics: TrafficStatistics = {
        totalFlows: flowData.totalFlows || flows.length,
        totalBytes: 0,
        totalPackets: 0,
        byProtocol: {},
        byApplication: {},
        topTalkers: [],
        topConversations: [],
      };

      // Track top talkers
      const talkerBytes: Record<string, { bytes: number; hostname?: string; direction: 'source' | 'destination' }> = {};
      const conversationBytes: Record<string, { bytes: number; sourceIp: string; destIp: string }> = {};

      flows.forEach(flow => {
        statistics.totalBytes += flow.bytes;
        statistics.totalPackets += flow.packets;

        // By protocol
        if (!statistics.byProtocol[flow.protocol]) {
          statistics.byProtocol[flow.protocol] = { flows: 0, bytes: 0, percentage: 0 };
        }
        statistics.byProtocol[flow.protocol].flows++;
        statistics.byProtocol[flow.protocol].bytes += flow.bytes;

        // By application
        if (flow.application) {
          if (!statistics.byApplication[flow.application]) {
            statistics.byApplication[flow.application] = { flows: 0, bytes: 0, percentage: 0 };
          }
          statistics.byApplication[flow.application].flows++;
          statistics.byApplication[flow.application].bytes += flow.bytes;
        }

        // Track talkers
        if (!talkerBytes[flow.sourceIp]) {
          talkerBytes[flow.sourceIp] = { bytes: 0, hostname: flow.sourceHostname, direction: 'source' };
        }
        talkerBytes[flow.sourceIp].bytes += flow.bytes;

        if (!talkerBytes[flow.destinationIp]) {
          talkerBytes[flow.destinationIp] = { bytes: 0, hostname: flow.destinationHostname, direction: 'destination' };
        }
        talkerBytes[flow.destinationIp].bytes += flow.bytes;

        // Track conversations
        const convKey = [flow.sourceIp, flow.destinationIp].sort().join('-');
        if (!conversationBytes[convKey]) {
          conversationBytes[convKey] = { 
            bytes: 0, 
            sourceIp: flow.sourceIp, 
            destIp: flow.destinationIp 
          };
        }
        conversationBytes[convKey].bytes += flow.bytes;
      });

      // Calculate percentages
      Object.values(statistics.byProtocol).forEach(proto => {
        proto.percentage = (proto.bytes / statistics.totalBytes) * 100;
      });
      Object.values(statistics.byApplication).forEach(app => {
        app.percentage = (app.bytes / statistics.totalBytes) * 100;
      });

      // Top talkers
      statistics.topTalkers = Object.entries(talkerBytes)
        .sort(([, a], [, b]) => b.bytes - a.bytes)
        .slice(0, 10)
        .map(([ip, data]) => ({
          ip,
          hostname: data.hostname,
          bytes: data.bytes,
          percentage: (data.bytes / statistics.totalBytes) * 100,
          direction: data.direction,
        }));

      // Top conversations
      statistics.topConversations = Object.values(conversationBytes)
        .sort((a, b) => b.bytes - a.bytes)
        .slice(0, 10)
        .map(conv => ({
          sourceIp: conv.sourceIp,
          destinationIp: conv.destIp,
          bytes: conv.bytes,
          percentage: (conv.bytes / statistics.totalBytes) * 100,
        }));

      // Perform analysis
      const analysis: TrafficAnalysis = {
        anomalies: [],
        patterns: [],
      };

      // Check for anomalies
      flows.forEach(flow => {
        // Port scanning detection
        if (flow.packets > 100 && flow.avgPacketSize < 100) {
          analysis.anomalies?.push({
            type: 'port_scan',
            severity: 'medium',
            description: `Possible port scan from ${flow.sourceIp}`,
            flows: [flow.id],
          });
        }

        // Large data transfer
        if (flow.bytes > 1024 * 1024 * 1024) { // 1GB
          analysis.anomalies?.push({
            type: 'large_transfer',
            severity: 'low',
            description: `Large data transfer (${(flow.bytes / 1024 / 1024 / 1024).toFixed(2)} GB)`,
            flows: [flow.id],
          });
        }
      });

      // Identify patterns
      if (statistics.byApplication['BitTorrent'] || statistics.byApplication['P2P']) {
        analysis.patterns?.push({
          type: 'p2p_traffic',
          description: 'Peer-to-peer traffic detected',
          confidence: 90,
        });
      }

      return {
        success: true,
        flows,
        statistics,
        analysis,
      };
    } catch (error: any) {
      if (error.code === 'NMS_404') {
        return {
          success: false,
          error: {
            message: `Device with ID ${params.deviceId} not found`,
            code: 'DEVICE_NOT_FOUND',
          },
        };
      }

      if (error.code === 'NMS_501') {
        return {
          success: false,
          error: {
            message: 'NetFlow/sFlow not supported on this device',
            code: 'FLOW_NOT_SUPPORTED',
          },
        };
      }

      return {
        success: false,
        error: {
          message: error.message || 'Failed to get traffic flow data',
          code: error.code || 'GET_TRAFFIC_FLOW_ERROR',
        },
      };
    }
  }
}