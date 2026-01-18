import { z } from 'zod';
import { BaseTool, ToolMetadata } from '../base-tool';
import { nmsClient } from '../../utils/api-client';

const inputSchema = z.object({
  deviceId: z.string(),
  interfaceName: z.string().optional(), // Specific interface or all wireless
  timeRange: z.enum(['5min', '1hour', '24hours', '7days']).default('1hour'),
  includeSpectrum: z.boolean().default(false),
});

type Input = z.infer<typeof inputSchema>;

interface SpectrumData {
  frequency: number; // MHz
  noiseFloor: number; // dBm
  interference: number; // dBm
  utilization: number; // percentage
}

interface LinkQualityMetrics {
  signal: number; // dBm
  noise: number; // dBm
  snr: number; // dB (Signal-to-Noise Ratio)
  rssi: number; // dBm (Received Signal Strength Indicator)
  cinr: number; // dB (Carrier to Interference + Noise Ratio)
  txPower: number; // dBm
  rxPower: number; // dBm
  txRate: number; // Mbps
  rxRate: number; // Mbps
  capacity: number; // Mbps
  airtime: number; // percentage
  modulation: string; // e.g., "256-QAM", "64-QAM"
  channelWidth: number; // MHz
  frequency: number; // MHz
  distance?: number; // meters
}

interface LinkQualityHistory {
  timestamp: string;
  signal: number;
  noise: number;
  snr: number;
  txRate: number;
  rxRate: number;
  packetLoss: number;
  latency: number;
}

interface WirelessLink {
  interfaceName: string;
  remoteDevice?: {
    id: string;
    name: string;
    ipAddress: string;
  };
  status: 'connected' | 'disconnected' | 'degraded';
  quality: 'excellent' | 'good' | 'fair' | 'poor';
  current: LinkQualityMetrics;
  average: LinkQualityMetrics;
  minimum: LinkQualityMetrics;
  maximum: LinkQualityMetrics;
  history: LinkQualityHistory[];
  spectrum?: SpectrumData[];
  issues?: Array<{
    type: string;
    severity: 'low' | 'medium' | 'high';
    description: string;
    recommendation: string;
  }>;
  lastUpdate: string;
}

interface Output {
  success: boolean;
  links?: WirelessLink[];
  summary?: {
    totalLinks: number;
    connected: number;
    degraded: number;
    avgSignal: number;
    avgSnr: number;
    avgCapacity: number;
  };
  error?: {
    message: string;
    code: string;
  };
}

export class GetLinkQualityTool extends BaseTool<Input, Output> {
  metadata: ToolMetadata = {
    name: 'uisp_get_link_quality',
    description: 'Get wireless link quality metrics and analysis',
    category: 'nms',
  };

  inputSchema = inputSchema;

  protected async run(params: Input): Promise<Output> {
    try {
      // Get device info to verify it has wireless interfaces
      const device = await nmsClient.get<any>(`/devices/${params.deviceId}`);
      
      // Build query parameters
      const queryParams: any = {
        timeRange: params.timeRange,
        includeHistory: true,
      };

      if (params.interfaceName) {
        queryParams.interface = params.interfaceName;
      }

      if (params.includeSpectrum) {
        queryParams.includeSpectrum = true;
      }

      // Get link quality data
      const linkData = await nmsClient.get<any[]>(
        `/devices/${params.deviceId}/wireless/link-quality`,
        queryParams
      );

      // Process each link
      const links: WirelessLink[] = linkData.map(link => {
        // Determine quality based on SNR and signal
        let quality: 'excellent' | 'good' | 'fair' | 'poor' = 'poor';
        if (link.current.snr >= 30 && link.current.signal >= -60) {
          quality = 'excellent';
        } else if (link.current.snr >= 20 && link.current.signal >= -70) {
          quality = 'good';
        } else if (link.current.snr >= 10 && link.current.signal >= -80) {
          quality = 'fair';
        }

        // Analyze issues
        const issues: any[] = [];
        
        if (link.current.snr < 10) {
          issues.push({
            type: 'low_snr',
            severity: 'high',
            description: `SNR is ${link.current.snr} dB (should be > 20 dB)`,
            recommendation: 'Check for interference or improve antenna alignment',
          });
        }

        if (link.current.signal < -80) {
          issues.push({
            type: 'weak_signal',
            severity: 'high',
            description: `Signal strength is ${link.current.signal} dBm`,
            recommendation: 'Reduce distance or use higher gain antennas',
          });
        }

        if (link.current.airtime > 80) {
          issues.push({
            type: 'high_airtime',
            severity: 'medium',
            description: `Airtime utilization is ${link.current.airtime}%`,
            recommendation: 'Consider adding more access points or changing channels',
          });
        }

        return {
          interfaceName: link.interfaceName,
          remoteDevice: link.remoteDevice,
          status: link.status || 'connected',
          quality,
          current: link.current,
          average: link.average,
          minimum: link.minimum,
          maximum: link.maximum,
          history: link.history || [],
          spectrum: link.spectrum,
          issues: issues.length > 0 ? issues : undefined,
          lastUpdate: new Date().toISOString(),
        };
      });

      // Calculate summary
      const summary = {
        totalLinks: links.length,
        connected: links.filter(l => l.status === 'connected').length,
        degraded: links.filter(l => l.status === 'degraded').length,
        avgSignal: links.reduce((sum, l) => sum + l.current.signal, 0) / links.length,
        avgSnr: links.reduce((sum, l) => sum + l.current.snr, 0) / links.length,
        avgCapacity: links.reduce((sum, l) => sum + l.current.capacity, 0) / links.length,
      };

      return {
        success: true,
        links,
        summary,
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

      if (error.code === 'NMS_400') {
        return {
          success: false,
          error: {
            message: 'Device does not have wireless interfaces',
            code: 'NO_WIRELESS_INTERFACES',
          },
        };
      }

      return {
        success: false,
        error: {
          message: error.message || 'Failed to get link quality',
          code: error.code || 'GET_LINK_QUALITY_ERROR',
        },
      };
    }
  }
}