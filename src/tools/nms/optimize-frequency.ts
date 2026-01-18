import { z } from 'zod';
import { BaseTool, ToolMetadata } from '../base-tool';
import { nmsClient } from '../../utils/api-client';

const inputSchema = z.object({
  deviceId: z.string(),
  mode: z.enum(['auto', 'manual', 'suggest']).default('suggest'),
  targetChannel: z.number().optional(), // For manual mode
  targetWidth: z.number().optional(), // For manual mode
  scanFirst: z.boolean().default(true),
  applyImmediately: z.boolean().default(false), // For auto mode
});

type Input = z.infer<typeof inputSchema>;

interface FrequencyOptimization {
  current: {
    channel: number;
    frequency: number; // MHz
    width: number; // MHz
    band: string;
    signal: number; // dBm
    noise: number; // dBm
    utilization: number; // percentage
    interferenceLevel: 'low' | 'medium' | 'high';
  };
  recommended: {
    channel: number;
    frequency: number;
    width: number;
    band: string;
    expectedImprovement: {
      signal?: number; // dBm improvement
      noise?: number; // dBm reduction
      capacity?: number; // percentage increase
      interference?: string; // reduction level
    };
    score: number; // 0-100
    reasons: string[];
  };
  alternatives?: Array<{
    channel: number;
    frequency: number;
    width: number;
    score: number;
    pros: string[];
    cons: string[];
  }>;
  impact?: {
    affectedStations: number;
    downtime: number; // seconds
    reconnectionTime: number; // seconds
  };
  applied?: boolean;
  applyResult?: {
    success: boolean;
    message: string;
    newChannel?: number;
    error?: string;
  };
}

interface Output {
  success: boolean;
  optimization?: FrequencyOptimization;
  message?: string;
  error?: {
    message: string;
    code: string;
  };
}

export class OptimizeFrequencyTool extends BaseTool<Input, Output> {
  metadata: ToolMetadata = {
    name: 'uisp_optimize_frequency',
    description: 'Optimize wireless frequency selection for best performance',
    category: 'nms',
  };

  inputSchema = inputSchema;

  protected async run(params: Input): Promise<Output> {
    try {
      // Get device info
      const device = await nmsClient.get<any>(`/devices/${params.deviceId}`);
      
      const wirelessTypes = ['airmax', 'wave', 'ltu', 'aircube'];
      if (!wirelessTypes.includes(device.type?.toLowerCase())) {
        return {
          success: false,
          error: {
            message: 'Device does not support frequency optimization',
            code: 'NOT_SUPPORTED',
          },
        };
      }

      // Get current frequency configuration
      const currentConfig = await nmsClient.get<any>(
        `/devices/${params.deviceId}/wireless/frequency`
      );

      // Perform scan if requested
      let scanResults;
      if (params.scanFirst && params.mode !== 'manual') {
        const scanResponse = await nmsClient.post<{ scanId: string }>(
          `/devices/${params.deviceId}/wireless/scan`,
          { duration: 30 }
        );

        // Wait for scan to complete
        await new Promise(resolve => setTimeout(resolve, 35000)); // 35 seconds

        scanResults = await nmsClient.get<any>(
          `/devices/${params.deviceId}/wireless/scans/${scanResponse.scanId}`
        );
      }

      let optimization: FrequencyOptimization;

      if (params.mode === 'manual' && params.targetChannel) {
        // Manual mode - validate and apply specific channel
        const validationResult = await this.validateChannel(
          params.deviceId,
          params.targetChannel,
          params.targetWidth || currentConfig.width
        );

        if (!validationResult.valid) {
          return {
            success: false,
            error: {
              message: validationResult.reason || 'Invalid channel configuration',
              code: 'INVALID_CHANNEL',
            },
          };
        }

        optimization = {
          current: {
            channel: currentConfig.channel,
            frequency: currentConfig.frequency,
            width: currentConfig.width,
            band: currentConfig.band,
            signal: currentConfig.avgSignal || -70,
            noise: currentConfig.noiseFloor || -95,
            utilization: currentConfig.utilization || 0,
            interferenceLevel: currentConfig.interferenceLevel || 'low',
          },
          recommended: {
            channel: params.targetChannel,
            frequency: validationResult.frequency!,
            width: params.targetWidth || currentConfig.width,
            band: validationResult.band!,
            expectedImprovement: {},
            score: 50, // Manual selection
            reasons: ['Manual channel selection'],
          },
        };
      } else {
        // Auto/Suggest mode - analyze and recommend
        const analysisData = scanResults || currentConfig.analysis;
        
        if (!analysisData || !analysisData.channels) {
          return {
            success: false,
            error: {
              message: 'No frequency analysis data available. Run a scan first.',
              code: 'NO_ANALYSIS_DATA',
            },
          };
        }

        // Find best channel
        const scoredChannels = this.scoreChannels(analysisData.channels, currentConfig);
        const bestChannel = scoredChannels[0];

        optimization = {
          current: {
            channel: currentConfig.channel,
            frequency: currentConfig.frequency,
            width: currentConfig.width,
            band: currentConfig.band,
            signal: currentConfig.avgSignal || -70,
            noise: currentConfig.noiseFloor || -95,
            utilization: currentConfig.utilization || 0,
            interferenceLevel: currentConfig.interferenceLevel || 'low',
          },
          recommended: {
            channel: bestChannel.channel,
            frequency: bestChannel.frequency,
            width: bestChannel.width,
            band: bestChannel.band,
            expectedImprovement: this.calculateImprovement(currentConfig, bestChannel),
            score: bestChannel.score,
            reasons: this.generateReasons(bestChannel),
          },
          alternatives: scoredChannels.slice(1, 4).map(ch => ({
            channel: ch.channel,
            frequency: ch.frequency,
            width: ch.width,
            score: ch.score,
            pros: this.getChannelPros(ch),
            cons: this.getChannelCons(ch),
          })),
        };

        // Calculate impact
        const stations = await nmsClient.get<any[]>(
          `/devices/${params.deviceId}/stations`
        );

        optimization.impact = {
          affectedStations: stations.length,
          downtime: 5, // seconds
          reconnectionTime: 10 + (stations.length * 2), // seconds
        };
      }

      // Apply changes if requested
      if ((params.mode === 'auto' && params.applyImmediately) || 
          (params.mode === 'manual' && params.targetChannel)) {
        try {
          const applyResult = await nmsClient.post<any>(
            `/devices/${params.deviceId}/wireless/frequency`,
            {
              channel: optimization.recommended.channel,
              width: optimization.recommended.width,
            }
          );

          optimization.applied = true;
          optimization.applyResult = {
            success: true,
            message: 'Frequency change applied successfully',
            newChannel: optimization.recommended.channel,
          };
        } catch (error: any) {
          optimization.applied = false;
          optimization.applyResult = {
            success: false,
            message: 'Failed to apply frequency change',
            error: error.message,
          };
        }
      }

      // Generate message
      let message = '';
      if (optimization.current.channel === optimization.recommended.channel) {
        message = 'Current channel is already optimal.';
      } else {
        message = `Recommended channel ${optimization.recommended.channel} `;
        message += `(${optimization.recommended.frequency} MHz). `;
        if (optimization.recommended.expectedImprovement.capacity) {
          message += `Expected ${optimization.recommended.expectedImprovement.capacity}% capacity improvement.`;
        }
        if (optimization.applied) {
          message += ' Changes have been applied.';
        }
      }

      return {
        success: true,
        optimization,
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
          message: error.message || 'Failed to optimize frequency',
          code: error.code || 'OPTIMIZATION_ERROR',
        },
      };
    }
  }

  private async validateChannel(deviceId: string, channel: number, width: number): Promise<{
    valid: boolean;
    reason?: string;
    frequency?: number;
    band?: string;
  }> {
    // This would validate against device capabilities and regulatory domain
    // Simplified for this implementation
    
    const channelMap: Record<number, { freq: number; band: string }> = {
      // 2.4 GHz
      1: { freq: 2412, band: '2.4ghz' },
      6: { freq: 2437, band: '2.4ghz' },
      11: { freq: 2462, band: '2.4ghz' },
      // 5 GHz
      36: { freq: 5180, band: '5ghz' },
      40: { freq: 5200, band: '5ghz' },
      44: { freq: 5220, band: '5ghz' },
      48: { freq: 5240, band: '5ghz' },
      149: { freq: 5745, band: '5ghz' },
      153: { freq: 5765, band: '5ghz' },
      157: { freq: 5785, band: '5ghz' },
      161: { freq: 5805, band: '5ghz' },
    };

    const channelInfo = channelMap[channel];
    if (!channelInfo) {
      return { valid: false, reason: 'Invalid channel number' };
    }

    return {
      valid: true,
      frequency: channelInfo.freq,
      band: channelInfo.band,
    };
  }

  private scoreChannels(channels: any[], currentConfig: any): any[] {
    return channels
      .map(ch => ({
        ...ch,
        score: this.calculateChannelScore(ch, currentConfig),
      }))
      .sort((a, b) => b.score - a.score);
  }

  private calculateChannelScore(channel: any, currentConfig: any): number {
    let score = 100;
    
    // Noise floor impact
    if (channel.noiseFloor > -85) score -= 30;
    else if (channel.noiseFloor > -90) score -= 15;
    else if (channel.noiseFloor > -95) score -= 5;
    
    // Utilization impact
    if (channel.utilization > 80) score -= 30;
    else if (channel.utilization > 50) score -= 20;
    else if (channel.utilization > 30) score -= 10;
    
    // Network count impact
    if (channel.networks?.length > 10) score -= 20;
    else if (channel.networks?.length > 5) score -= 10;
    
    // Prefer non-DFS channels
    if (channel.dfsRequired) score -= 15;
    
    // Small bonus for staying on same band
    if (channel.band === currentConfig.band) score += 5;
    
    return Math.max(0, score);
  }

  private calculateImprovement(current: any, recommended: any): any {
    const improvement: any = {};
    
    if (recommended.noiseFloor < current.noiseFloor) {
      improvement.noise = current.noiseFloor - recommended.noiseFloor;
    }
    
    if (recommended.utilization < current.utilization) {
      improvement.capacity = Math.round(
        ((current.utilization - recommended.utilization) / current.utilization) * 100
      );
    }
    
    if (current.interferenceLevel === 'high' && recommended.interferenceLevel !== 'high') {
      improvement.interference = 'significant reduction';
    }
    
    return improvement;
  }

  private generateReasons(channel: any): string[] {
    const reasons: string[] = [];
    
    if (channel.noiseFloor <= -95) reasons.push('Excellent noise floor');
    if (channel.utilization < 20) reasons.push('Low channel utilization');
    if (!channel.networks || channel.networks.length < 3) reasons.push('Minimal interference');
    if (!channel.dfsRequired) reasons.push('No DFS requirements');
    
    return reasons;
  }

  private getChannelPros(channel: any): string[] {
    const pros: string[] = [];
    
    if (channel.noiseFloor <= -90) pros.push('Low noise');
    if (channel.utilization < 30) pros.push('Good availability');
    if (channel.width >= 80) pros.push('High bandwidth');
    
    return pros;
  }

  private getChannelCons(channel: any): string[] {
    const cons: string[] = [];
    
    if (channel.noiseFloor > -85) cons.push('High noise floor');
    if (channel.utilization > 50) cons.push('Congested');
    if (channel.dfsRequired) cons.push('DFS required');
    if (channel.networks?.length > 5) cons.push('Many competing networks');
    
    return cons;
  }
}