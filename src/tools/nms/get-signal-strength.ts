import { z } from 'zod';
import { BaseTool, ToolMetadata } from '../base-tool';
import { nmsClient } from '../../utils/api-client';

const inputSchema = z.object({
  deviceId: z.string(),
  stationMac: z.string().optional(), // Specific station or all
  timeRange: z.enum(['realtime', '5min', '1hour', '24hours']).default('realtime'),
  includeHistory: z.boolean().default(true),
});

type Input = z.infer<typeof inputSchema>;

interface SignalMetrics {
  mac: string;
  name?: string;
  ipAddress?: string;
  signal: number; // dBm
  noise: number; // dBm
  snr: number; // dB
  rssi: number; // dBm
  cinr?: number; // dB
  txPower: number; // dBm
  rxPower: number; // dBm
  txSignal: number; // dBm
  rxSignal: number; // dBm
  chainSignals?: Array<{
    chain: number;
    signal: number; // dBm
    noise: number; // dBm
    snr: number; // dB
  }>;
  quality: 'excellent' | 'good' | 'fair' | 'poor';
  qualityScore: number; // 0-100
}

interface SignalHistory {
  timestamp: string;
  signal: number;
  noise: number;
  snr: number;
  quality: number;
}

interface SignalAnalysis {
  stability: 'stable' | 'fluctuating' | 'unstable';
  trend: 'improving' | 'stable' | 'degrading';
  variability: number; // Standard deviation
  recommendations?: string[];
}

interface StationSignal {
  station: SignalMetrics;
  history?: SignalHistory[];
  analysis?: SignalAnalysis;
  alerts?: Array<{
    type: string;
    message: string;
    severity: 'low' | 'medium' | 'high';
  }>;
}

interface Output {
  success: boolean;
  signals?: StationSignal[];
  summary?: {
    totalStations: number;
    avgSignal: number;
    avgSnr: number;
    excellent: number;
    good: number;
    fair: number;
    poor: number;
  };
  error?: {
    message: string;
    code: string;
  };
}

export class GetSignalStrengthTool extends BaseTool<Input, Output> {
  metadata: ToolMetadata = {
    name: 'uisp_get_signal_strength',
    description: 'Get detailed signal strength metrics for wireless stations',
    category: 'nms',
  };

  inputSchema = inputSchema;

  protected async run(params: Input): Promise<Output> {
    try {
      // Verify device is wireless
      const device = await nmsClient.get<any>(`/devices/${params.deviceId}`);
      
      const wirelessTypes = ['airmax', 'aircube', 'wave', 'ltu'];
      if (!wirelessTypes.includes(device.type?.toLowerCase())) {
        return {
          success: false,
          error: {
            message: 'Device does not support wireless signal monitoring',
            code: 'NOT_WIRELESS_DEVICE',
          },
        };
      }

      // Build query parameters
      const queryParams: any = {
        timeRange: params.timeRange,
      };

      if (params.stationMac) {
        queryParams.mac = params.stationMac;
      }

      if (params.includeHistory && params.timeRange !== 'realtime') {
        queryParams.includeHistory = true;
      }

      // Get signal strength data
      const endpoint = `/devices/${params.deviceId}/wireless/signal-strength`;
      const signalData = await nmsClient.get<any[]>(endpoint, queryParams);

      // Process each station
      const signals: StationSignal[] = signalData.map(data => {
        const metrics = data.current || data;
        
        // Calculate quality score (0-100)
        let qualityScore = 100;
        
        // Signal strength impact (40%)
        if (metrics.signal < -80) qualityScore -= 40;
        else if (metrics.signal < -70) qualityScore -= 20;
        else if (metrics.signal < -60) qualityScore -= 10;
        
        // SNR impact (40%)
        if (metrics.snr < 10) qualityScore -= 40;
        else if (metrics.snr < 20) qualityScore -= 20;
        else if (metrics.snr < 30) qualityScore -= 10;
        
        // Noise impact (20%)
        if (metrics.noise > -85) qualityScore -= 20;
        else if (metrics.noise > -90) qualityScore -= 10;
        
        // Determine quality level
        let quality: 'excellent' | 'good' | 'fair' | 'poor' = 'poor';
        if (qualityScore >= 80) quality = 'excellent';
        else if (qualityScore >= 60) quality = 'good';
        else if (qualityScore >= 40) quality = 'fair';
        
        metrics.quality = quality;
        metrics.qualityScore = qualityScore;

        const stationSignal: StationSignal = {
          station: metrics,
        };

        // Add history if available
        if (params.includeHistory && data.history) {
          stationSignal.history = data.history;
          
          // Analyze signal patterns
          if (data.history.length > 5) {
            const signals = data.history.map((h: any) => h.signal);
            const avg = signals.reduce((a: number, b: number) => a + b, 0) / signals.length;
            const variance = signals.reduce((sum: number, s: number) => 
              sum + Math.pow(s - avg, 2), 0) / signals.length;
            const stdDev = Math.sqrt(variance);
            
            // Determine stability
            let stability: 'stable' | 'fluctuating' | 'unstable' = 'stable';
            if (stdDev > 10) stability = 'unstable';
            else if (stdDev > 5) stability = 'fluctuating';
            
            // Determine trend
            const recentAvg = signals.slice(-5).reduce((a: number, b: number) => a + b, 0) / 5;
            const oldAvg = signals.slice(0, 5).reduce((a: number, b: number) => a + b, 0) / 5;
            let trend: 'improving' | 'stable' | 'degrading' = 'stable';
            if (recentAvg > oldAvg + 3) trend = 'improving';
            else if (recentAvg < oldAvg - 3) trend = 'degrading';
            
            stationSignal.analysis = {
              stability,
              trend,
              variability: stdDev,
            };

            // Add recommendations
            const recommendations: string[] = [];
            if (stability === 'unstable') {
              recommendations.push('Check for physical obstructions or interference');
            }
            if (trend === 'degrading') {
              recommendations.push('Inspect antenna alignment and connections');
            }
            if (metrics.signal < -70) {
              recommendations.push('Consider reducing distance or using higher gain antennas');
            }
            if (recommendations.length > 0) {
              stationSignal.analysis.recommendations = recommendations;
            }
          }
        }

        // Add alerts
        const alerts: any[] = [];
        if (metrics.signal < -80) {
          alerts.push({
            type: 'weak_signal',
            message: `Signal strength is critically low: ${metrics.signal} dBm`,
            severity: 'high',
          });
        }
        if (metrics.snr < 10) {
          alerts.push({
            type: 'low_snr',
            message: `SNR is below acceptable threshold: ${metrics.snr} dB`,
            severity: 'high',
          });
        }
        if (alerts.length > 0) {
          stationSignal.alerts = alerts;
        }

        return stationSignal;
      });

      // Calculate summary
      const summary = {
        totalStations: signals.length,
        avgSignal: signals.reduce((sum, s) => sum + s.station.signal, 0) / signals.length,
        avgSnr: signals.reduce((sum, s) => sum + s.station.snr, 0) / signals.length,
        excellent: signals.filter(s => s.station.quality === 'excellent').length,
        good: signals.filter(s => s.station.quality === 'good').length,
        fair: signals.filter(s => s.station.quality === 'fair').length,
        poor: signals.filter(s => s.station.quality === 'poor').length,
      };

      return {
        success: true,
        signals,
        summary,
      };
    } catch (error: any) {
      if (error.code === 'NMS_404') {
        return {
          success: false,
          error: {
            message: params.stationMac 
              ? `Station ${params.stationMac} not found`
              : `Device with ID ${params.deviceId} not found`,
            code: 'NOT_FOUND',
          },
        };
      }

      return {
        success: false,
        error: {
          message: error.message || 'Failed to get signal strength',
          code: error.code || 'GET_SIGNAL_ERROR',
        },
      };
    }
  }
}