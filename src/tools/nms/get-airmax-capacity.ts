import { z } from 'zod';
import { BaseTool, ToolMetadata } from '../base-tool';
import { nmsClient } from '../../utils/api-client';

const inputSchema = z.object({
  deviceId: z.string(),
  includeProjections: z.boolean().default(true),
  timeRange: z.enum(['1hour', '24hours', '7days', '30days']).default('24hours'),
});

type Input = z.infer<typeof inputSchema>;

interface StationCapacity {
  mac: string;
  name?: string;
  currentRate: {
    download: number; // Mbps
    upload: number; // Mbps
  };
  maxRate: {
    download: number; // Mbps
    upload: number; // Mbps
  };
  utilization: {
    download: number; // percentage
    upload: number; // percentage
  };
  airtime: number; // percentage
  quality: number; // 0-100
  priority: number;
}

interface CapacityMetrics {
  totalCapacity: {
    download: number; // Mbps
    upload: number; // Mbps
  };
  usedCapacity: {
    download: number; // Mbps
    upload: number; // Mbps
  };
  availableCapacity: {
    download: number; // Mbps
    upload: number; // Mbps
  };
  utilization: {
    download: number; // percentage
    upload: number; // percentage
    overall: number; // percentage
  };
  stationCount: number;
  maxStations: number;
  airtimeUtilization: number; // percentage
  efficiency: number; // percentage (actual vs theoretical)
}

interface CapacityProjection {
  timeframe: string; // e.g., "1 month", "3 months"
  projectedStations: number;
  projectedUtilization: number; // percentage
  capacityExhaustion?: string; // ISO date when capacity will be exhausted
  recommendation?: string;
}

interface CapacityHistory {
  timestamp: string;
  utilization: number;
  stationCount: number;
  efficiency: number;
}

interface AirmaxCapacity {
  deviceId: string;
  deviceName: string;
  model: string;
  current: CapacityMetrics;
  stations: StationCapacity[];
  history?: CapacityHistory[];
  projections?: CapacityProjection[];
  recommendations: Array<{
    type: string;
    priority: 'low' | 'medium' | 'high';
    description: string;
    impact?: string;
  }>;
  timestamp: string;
}

interface Output {
  success: boolean;
  capacity?: AirmaxCapacity;
  error?: {
    message: string;
    code: string;
  };
}

export class GetAirmaxCapacityTool extends BaseTool<Input, Output> {
  metadata: ToolMetadata = {
    name: 'uisp_get_airmax_capacity',
    description: 'Analyze airMAX access point capacity and utilization',
    category: 'nms',
  };

  inputSchema = inputSchema;

  protected async run(params: Input): Promise<Output> {
    try {
      // Verify device is airMAX
      const device = await nmsClient.get<any>(`/devices/${params.deviceId}`);
      
      if (device.type?.toLowerCase() !== 'airmax') {
        return {
          success: false,
          error: {
            message: 'Device is not an airMAX access point',
            code: 'NOT_AIRMAX_DEVICE',
          },
        };
      }

      // Get capacity data
      const queryParams: any = {
        timeRange: params.timeRange,
      };

      const capacityData = await nmsClient.get<any>(
        `/devices/${params.deviceId}/airmax/capacity`,
        queryParams
      );

      // Get station details
      const stations = await nmsClient.get<any[]>(
        `/devices/${params.deviceId}/stations?withStatistics=true`
      );

      // Calculate current metrics
      const current: CapacityMetrics = {
        totalCapacity: {
          download: capacityData.totalCapacity?.download || device.maxThroughput || 300,
          upload: capacityData.totalCapacity?.upload || device.maxThroughput || 300,
        },
        usedCapacity: {
          download: 0,
          upload: 0,
        },
        availableCapacity: {
          download: 0,
          upload: 0,
        },
        utilization: {
          download: 0,
          upload: 0,
          overall: 0,
        },
        stationCount: stations.length,
        maxStations: device.maxStations || 127, // Default airMAX limit
        airtimeUtilization: 0,
        efficiency: 100,
      };

      // Process stations
      const stationCapacities: StationCapacity[] = stations.map(station => {
        const capacity: StationCapacity = {
          mac: station.mac,
          name: station.name,
          currentRate: {
            download: station.rxRate || 0,
            upload: station.txRate || 0,
          },
          maxRate: {
            download: station.maxRxRate || 150,
            upload: station.maxTxRate || 150,
          },
          utilization: {
            download: 0,
            upload: 0,
          },
          airtime: station.airtime || 0,
          quality: station.signal ? this.calculateQuality(station.signal, station.noise) : 50,
          priority: station.priority || 0,
        };

        // Calculate utilization
        if (capacity.maxRate.download > 0) {
          capacity.utilization.download = (capacity.currentRate.download / capacity.maxRate.download) * 100;
        }
        if (capacity.maxRate.upload > 0) {
          capacity.utilization.upload = (capacity.currentRate.upload / capacity.maxRate.upload) * 100;
        }

        // Sum up used capacity
        current.usedCapacity.download += capacity.currentRate.download;
        current.usedCapacity.upload += capacity.currentRate.upload;
        current.airtimeUtilization += capacity.airtime;

        return capacity;
      });

      // Calculate available capacity and utilization
      current.availableCapacity.download = current.totalCapacity.download - current.usedCapacity.download;
      current.availableCapacity.upload = current.totalCapacity.upload - current.usedCapacity.upload;
      
      current.utilization.download = (current.usedCapacity.download / current.totalCapacity.download) * 100;
      current.utilization.upload = (current.usedCapacity.upload / current.totalCapacity.upload) * 100;
      current.utilization.overall = Math.max(current.utilization.download, current.utilization.upload);

      // Calculate efficiency (actual throughput vs theoretical)
      const theoreticalPerStation = current.totalCapacity.download / current.stationCount;
      const actualPerStation = current.usedCapacity.download / current.stationCount;
      current.efficiency = current.stationCount > 0 ? (actualPerStation / theoreticalPerStation) * 100 : 100;

      // Get history if available
      let history: CapacityHistory[] | undefined;
      if (capacityData.history) {
        history = capacityData.history;
      }

      // Generate projections if requested
      let projections: CapacityProjection[] | undefined;
      if (params.includeProjections && history && history.length > 7) {
        projections = this.generateProjections(current, history);
      }

      // Generate recommendations
      const recommendations: any[] = [];

      if (current.utilization.overall > 80) {
        recommendations.push({
          type: 'high_utilization',
          priority: 'high',
          description: 'Capacity utilization is above 80%',
          impact: 'Service degradation for all users',
        });
      }

      if (current.airtimeUtilization > 80) {
        recommendations.push({
          type: 'high_airtime',
          priority: 'high',
          description: 'Airtime utilization is critical',
          impact: 'New stations may not connect',
        });
      }

      if (current.stationCount > current.maxStations * 0.8) {
        recommendations.push({
          type: 'station_limit',
          priority: 'medium',
          description: `Approaching station limit (${current.stationCount}/${current.maxStations})`,
          impact: 'New connections will be rejected',
        });
      }

      if (current.efficiency < 70) {
        recommendations.push({
          type: 'low_efficiency',
          priority: 'medium',
          description: 'Network efficiency is below 70%',
          impact: 'Users experiencing lower speeds than expected',
        });
      }

      const result: AirmaxCapacity = {
        deviceId: params.deviceId,
        deviceName: device.name,
        model: device.model,
        current,
        stations: stationCapacities,
        history,
        projections,
        recommendations,
        timestamp: new Date().toISOString(),
      };

      return {
        success: true,
        capacity: result,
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
          message: error.message || 'Failed to get airMAX capacity',
          code: error.code || 'GET_CAPACITY_ERROR',
        },
      };
    }
  }

  private calculateQuality(signal: number, noise: number): number {
    const snr = signal - noise;
    let quality = 100;
    
    if (signal < -80) quality -= 30;
    else if (signal < -70) quality -= 15;
    
    if (snr < 10) quality -= 40;
    else if (snr < 20) quality -= 20;
    else if (snr < 30) quality -= 10;
    
    return Math.max(0, quality);
  }

  private generateProjections(current: CapacityMetrics, history: CapacityHistory[]): CapacityProjection[] {
    // Simple linear projection based on historical trend
    const projections: CapacityProjection[] = [];
    
    // Calculate growth rate
    const oldestEntry = history[0];
    const daysElapsed = (Date.now() - new Date(oldestEntry.timestamp).getTime()) / (1000 * 60 * 60 * 24);
    const stationGrowthPerDay = (current.stationCount - oldestEntry.stationCount) / daysElapsed;
    const utilizationGrowthPerDay = (current.utilization.overall - oldestEntry.utilization) / daysElapsed;
    
    // 1 month projection
    const oneMonthStations = Math.round(current.stationCount + (stationGrowthPerDay * 30));
    const oneMonthUtilization = current.utilization.overall + (utilizationGrowthPerDay * 30);
    
    projections.push({
      timeframe: '1 month',
      projectedStations: oneMonthStations,
      projectedUtilization: Math.min(100, oneMonthUtilization),
      recommendation: oneMonthUtilization > 90 ? 'Consider adding another access point' : undefined,
    });
    
    // 3 month projection
    const threeMonthStations = Math.round(current.stationCount + (stationGrowthPerDay * 90));
    const threeMonthUtilization = current.utilization.overall + (utilizationGrowthPerDay * 90);
    
    projections.push({
      timeframe: '3 months',
      projectedStations: threeMonthStations,
      projectedUtilization: Math.min(100, threeMonthUtilization),
    });
    
    // Calculate when capacity will be exhausted
    if (utilizationGrowthPerDay > 0) {
      const daysToExhaustion = (100 - current.utilization.overall) / utilizationGrowthPerDay;
      if (daysToExhaustion < 365) {
        const exhaustionDate = new Date();
        exhaustionDate.setDate(exhaustionDate.getDate() + daysToExhaustion);
        projections[1].capacityExhaustion = exhaustionDate.toISOString();
      }
    }
    
    return projections;
  }
}