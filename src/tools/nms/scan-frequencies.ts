import { z } from 'zod';
import { BaseTool, ToolMetadata } from '../base-tool';
import { nmsClient } from '../../utils/api-client';

const inputSchema = z.object({
  deviceId: z.string(),
  band: z.enum(['2.4ghz', '5ghz', '6ghz', 'all']).default('all'),
  duration: z.number().min(5).max(300).default(30), // seconds
  channelWidth: z.enum(['20', '40', '80', '160', 'auto']).default('auto'),
});

type Input = z.infer<typeof inputSchema>;

interface FrequencyChannel {
  frequency: number; // MHz
  channel: number;
  band: '2.4ghz' | '5ghz' | '6ghz';
  width: number; // MHz
  noiseFloor: number; // dBm
  maxSignal: number; // dBm
  utilization: number; // percentage
  interferenceLevel: 'low' | 'medium' | 'high';
  networks: Array<{
    ssid: string;
    bssid: string;
    signal: number; // dBm
    security: string;
    vendor?: string;
  }>;
  radarDetected?: boolean;
  dfsRequired?: boolean;
  recommended: boolean;
  score: number; // 0-100, higher is better
}

interface BandAnalysis {
  band: string;
  totalChannels: number;
  availableChannels: number;
  congestionLevel: 'low' | 'medium' | 'high';
  bestChannels: number[];
  worstChannels: number[];
  avgNoiseFloor: number;
  avgUtilization: number;
}

interface ScanResult {
  id: string;
  deviceId: string;
  startTime: string;
  endTime: string;
  duration: number;
  channels: FrequencyChannel[];
  analysis: {
    bands: BandAnalysis[];
    recommendation: {
      channel: number;
      frequency: number;
      width: number;
      band: string;
      reason: string;
    };
    interferingSources?: Array<{
      type: string;
      frequency: number;
      strength: number;
      impact: 'low' | 'medium' | 'high';
    }>;
  };
}

interface Output {
  success: boolean;
  scan?: ScanResult;
  message?: string;
  error?: {
    message: string;
    code: string;
  };
}

export class ScanFrequenciesTool extends BaseTool<Input, Output> {
  metadata: ToolMetadata = {
    name: 'uisp_scan_frequencies',
    description: 'Perform wireless spectrum analysis and channel recommendation',
    category: 'nms',
  };

  inputSchema = inputSchema;

  protected async run(params: Input): Promise<Output> {
    try {
      // Verify device supports frequency scanning
      const device = await nmsClient.get<any>(`/devices/${params.deviceId}`);
      
      const scanCapableTypes = ['airmax', 'wave', 'ltu'];
      if (!scanCapableTypes.includes(device.type?.toLowerCase())) {
        return {
          success: false,
          error: {
            message: 'Device does not support frequency scanning',
            code: 'SCAN_NOT_SUPPORTED',
          },
        };
      }

      // Start frequency scan
      const scanData = {
        band: params.band,
        duration: params.duration,
        channelWidth: params.channelWidth === 'auto' ? undefined : parseInt(params.channelWidth),
      };

      const response = await nmsClient.post<{ scanId: string }>(
        `/devices/${params.deviceId}/wireless/scan`,
        scanData
      );

      // Poll for results
      let attempts = 0;
      const maxAttempts = params.duration + 10; // Give extra time
      let result: ScanResult | null = null;

      while (attempts < maxAttempts) {
        await new Promise(resolve => setTimeout(resolve, 1000)); // Wait 1 second
        
        try {
          result = await nmsClient.get<ScanResult>(
            `/devices/${params.deviceId}/wireless/scans/${response.scanId}`
          );

          if (result.endTime) {
            break;
          }
        } catch (error) {
          // Ignore errors during polling
        }
        
        attempts++;
      }

      if (!result) {
        return {
          success: false,
          error: {
            message: 'Frequency scan timed out',
            code: 'SCAN_TIMEOUT',
          },
        };
      }

      // Process and score channels
      result.channels.forEach(channel => {
        let score = 100;
        
        // Noise floor impact (30 points)
        if (channel.noiseFloor > -85) score -= 30;
        else if (channel.noiseFloor > -90) score -= 15;
        else if (channel.noiseFloor > -95) score -= 5;
        
        // Utilization impact (30 points)
        if (channel.utilization > 80) score -= 30;
        else if (channel.utilization > 50) score -= 20;
        else if (channel.utilization > 30) score -= 10;
        
        // Network count impact (20 points)
        const networkCount = channel.networks.length;
        if (networkCount > 10) score -= 20;
        else if (networkCount > 5) score -= 10;
        else if (networkCount > 2) score -= 5;
        
        // Interference impact (20 points)
        if (channel.interferenceLevel === 'high') score -= 20;
        else if (channel.interferenceLevel === 'medium') score -= 10;
        
        // DFS penalty for 5GHz
        if (channel.dfsRequired) score -= 10;
        
        channel.score = Math.max(0, score);
      });

      // Sort channels by score
      const sortedChannels = [...result.channels].sort((a, b) => b.score - a.score);
      
      // Find best channel
      const bestChannel = sortedChannels[0];
      if (bestChannel) {
        result.analysis.recommendation = {
          channel: bestChannel.channel,
          frequency: bestChannel.frequency,
          width: bestChannel.width,
          band: bestChannel.band,
          reason: this.generateRecommendationReason(bestChannel),
        };
      }

      // Generate message
      let message = `Frequency scan completed. `;
      if (result.analysis.recommendation) {
        message += `Recommended channel: ${result.analysis.recommendation.channel} `;
        message += `(${result.analysis.recommendation.frequency} MHz, ${result.analysis.recommendation.width} MHz width). `;
        message += result.analysis.recommendation.reason;
      }

      return {
        success: true,
        scan: result,
        message,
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

      return {
        success: false,
        error: {
          message: error.message || 'Failed to perform frequency scan',
          code: error.code || 'SCAN_ERROR',
        },
      };
    }
  }

  private generateRecommendationReason(channel: FrequencyChannel): string {
    const reasons: string[] = [];
    
    if (channel.noiseFloor <= -95) {
      reasons.push('Very low noise floor');
    }
    if (channel.utilization < 20) {
      reasons.push('Low channel utilization');
    }
    if (channel.networks.length === 0) {
      reasons.push('No competing networks');
    } else if (channel.networks.length < 3) {
      reasons.push('Few competing networks');
    }
    if (!channel.dfsRequired) {
      reasons.push('No DFS requirements');
    }
    
    return reasons.length > 0 ? reasons.join(', ') : 'Best available option';
  }
}