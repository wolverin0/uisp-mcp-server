import { z } from 'zod';
import { BaseTool } from '../base-tool.js';
import { ToolMetadata } from '../../types/index.js';
import { nmsClient } from '../../utils/api-client.js';
import { logger } from '../../utils/logger.js';

export const acGen2AnalyzerSchema = z.object({
  analysisType: z.enum(['single_sector', 'all_sectors', 'worst_performers', 'efficiency_report']).default('all_sectors'),
  deviceId: z.string().optional().describe('Specific AP device ID for single sector analysis'),
  includeClients: z.boolean().default(true).describe('Include detailed client RF metrics'),
  timeWindow: z.enum(['1h', '6h', '24h', '7d']).default('24h').describe('Data collection window'),
  generateRecommendations: z.boolean().default(true).describe('Generate optimization recommendations'),
});

type ACGen2AnalyzerInput = z.infer<typeof acGen2AnalyzerSchema>;

interface ClientRFMetrics {
  id: string;
  mac: string;
  ip?: string;
  name?: string;
  snr: number;
  mcs: number;
  ccq: number;
  signal: number;
  noise: number;
  distance?: number;
  txPower: number;
  rxRate: number;
  txRate: number;
  airtime: number;
  retransmissions: number;
  connectionTime: number;
}

interface SectorAnalysis {
  deviceId: string;
  deviceName: string;
  siteName: string;
  model: string;
  frequency: number;
  channelWidth: number;
  txPower: number;
  
  // Performance Metrics
  clientCount: number;
  totalAirtime: number;
  efficiency: number; // % of theoretical capacity
  avgSnr: number;
  avgMcs: number;
  avgCcq: number;
  totalThroughput: number;
  theoreticalCapacity: number;
  
  // Quality Distribution
  clients: ClientRFMetrics[];
  clientsByMcs: { [mcs: string]: number };
  poorPerformers: ClientRFMetrics[]; // SNR < 20 or MCS < 4
  
  // Issues Detected
  issues: string[];
  severity: 'good' | 'warning' | 'critical';
  
  // Recommendations
  recommendations: {
    immediate: string[];
    shortTerm: string[];
    longTerm: string[];
  };
}

interface ACGen2AnalysisResult {
  success: boolean;
  timestamp: string;
  analysisType: string;
  summary: {
    totalSectors: number;
    healthySectors: number;
    warningSectors: number;
    criticalSectors: number;
    avgEfficiency: number;
    totalClients: number;
  };
  sectors: SectorAnalysis[];
  networkRecommendations: {
    topPriorities: string[];
    maintenanceWindow: string[];
    upgradeTargets: string[];
  };
  error?: string;
}

export class ACGen2AnalyzerTool extends BaseTool<ACGen2AnalyzerInput, ACGen2AnalysisResult> {
  metadata: ToolMetadata = {
    name: 'analyze_ac_gen2_performance',
    description: 'Comprehensive analysis of airMAX AC Gen2 sector performance, identifying why sectors underperform and providing specific optimization recommendations',
    category: 'network_optimization',
  };

  inputSchema = acGen2AnalyzerSchema;

  private calculateTheoreticalCapacity(channelWidth: number, mcs: number = 7): number {
    // Theoretical capacity for AC Gen2 based on channel width and average MCS
    const capacityTable = {
      20: { // 20 MHz
        1: 6.5, 2: 13, 3: 19.5, 4: 26, 5: 39, 6: 52, 7: 58.5, 8: 65, 9: 72.2
      },
      40: { // 40 MHz  
        1: 13.5, 2: 27, 3: 40.5, 4: 54, 5: 81, 6: 108, 7: 121.5, 8: 135, 9: 150
      }
    };
    
    return capacityTable[channelWidth]?.[mcs] || 0;
  }

  private analyzeSectorPerformance(device: any, clients: ClientRFMetrics[], traffic: any): SectorAnalysis {
    const clientCount = clients.length;
    const avgSnr = clients.reduce((sum, c) => sum + c.snr, 0) / clientCount || 0;
    const avgMcs = clients.reduce((sum, c) => sum + c.mcs, 0) / clientCount || 0;
    const avgCcq = clients.reduce((sum, c) => sum + c.ccq, 0) / clientCount || 0;
    const totalAirtime = clients.reduce((sum, c) => sum + c.airtime, 0);
    
    // Calculate theoretical vs actual throughput
    const channelWidth = device.overview?.channelWidth || 40;
    const theoreticalCapacity = this.calculateTheoreticalCapacity(channelWidth, Math.round(avgMcs));
    const totalThroughput = traffic?.download || 0;
    const efficiency = theoreticalCapacity > 0 ? (totalThroughput / theoreticalCapacity) * 100 : 0;
    
    // Identify poor performers
    const poorPerformers = clients.filter(c => c.snr < 20 || c.mcs < 4);
    
    // Group clients by MCS
    const clientsByMcs = clients.reduce((acc, client) => {
      const mcs = Math.round(client.mcs).toString();
      acc[mcs] = (acc[mcs] || 0) + 1;
      return acc;
    }, {} as { [key: string]: number });
    
    // Detect issues
    const issues: string[] = [];
    let severity: 'good' | 'warning' | 'critical' = 'good';
    
    if (clientCount > 30) {
      issues.push(`Overcrowded sector: ${clientCount} clients (max recommended: 30)`);
      severity = 'critical';
    } else if (clientCount > 25) {
      issues.push(`High client count: ${clientCount} clients (approaching limit)`);
      severity = 'warning';
    }
    
    if (totalAirtime > 70) {
      issues.push(`Critical airtime usage: ${totalAirtime}% (max recommended: 60%)`);
      severity = 'critical';
    } else if (totalAirtime > 60) {
      issues.push(`High airtime usage: ${totalAirtime}% (warning threshold)`);
      severity = 'warning';
    }
    
    if (avgSnr < 20) {
      issues.push(`Poor average SNR: ${avgSnr.toFixed(1)} dB (minimum recommended: 25 dB)`);
      severity = 'critical';
    } else if (avgSnr < 25) {
      issues.push(`Low average SNR: ${avgSnr.toFixed(1)} dB (warning threshold)`);
      severity = 'warning';
    }
    
    if (avgMcs < 4) {
      issues.push(`Poor average MCS: ${avgMcs.toFixed(1)} (minimum recommended: 5)`);
      severity = 'critical';
    } else if (avgMcs < 5) {
      issues.push(`Low average MCS: ${avgMcs.toFixed(1)} (warning threshold)`);
      severity = 'warning';
    }
    
    if (efficiency < 50) {
      issues.push(`Low efficiency: ${efficiency.toFixed(1)}% of theoretical capacity`);
      if (severity !== 'critical') severity = 'warning';
    }
    
    if (poorPerformers.length > clientCount * 0.2) {
      issues.push(`Too many poor performers: ${poorPerformers.length}/${clientCount} clients with SNR<20dB or MCS<4`);
      if (severity !== 'critical') severity = 'warning';
    }
    
    // Generate recommendations
    const recommendations = this.generateRecommendations(
      clientCount, totalAirtime, avgSnr, avgMcs, efficiency, 
      poorPerformers.length, channelWidth, issues
    );
    
    return {
      deviceId: device.identification?.id || '',
      deviceName: device.identification?.name || 'Unknown',
      siteName: device.identification?.site?.name || 'Unknown Site',
      model: device.identification?.model || '',
      frequency: device.overview?.frequency || 0,
      channelWidth,
      txPower: device.overview?.transmitPower || 0,
      clientCount,
      totalAirtime,
      efficiency,
      avgSnr,
      avgMcs,
      avgCcq,
      totalThroughput,
      theoreticalCapacity,
      clients,
      clientsByMcs,
      poorPerformers,
      issues,
      severity,
      recommendations
    };
  }
  
  private generateRecommendations(
    clientCount: number, airtime: number, avgSnr: number, avgMcs: number,
    efficiency: number, poorPerformerCount: number, channelWidth: number, issues: string[]
  ) {
    const immediate: string[] = [];
    const shortTerm: string[] = [];
    const longTerm: string[] = [];
    
    // Immediate actions (same day)
    if (poorPerformerCount > 0) {
      immediate.push(`Apply QoS limits to ${poorPerformerCount} poor-performing clients`);
      immediate.push('Schedule site visits to realign or upgrade poor-performing CPEs');
    }
    
    if (airtime > 60) {
      immediate.push('Apply bandwidth limits to top 10% heaviest users');
      immediate.push('Monitor and potentially migrate some clients to less loaded sectors');
    }
    
    if (clientCount > 25) {
      immediate.push('Evaluate client migration opportunities to adjacent sectors');
    }
    
    // Short-term actions (1-2 weeks)
    if (clientCount > 30) {
      shortTerm.push('Install sector horn antennas to split coverage area');
      shortTerm.push('Plan new AP installation to reduce client density');
    }
    
    if (avgSnr < 25 && channelWidth === 40) {
      shortTerm.push('Test switching from 40 MHz to 20 MHz channel width');
      shortTerm.push('Verify GPS sync configuration between adjacent sectors');
    }
    
    if (efficiency < 50) {
      shortTerm.push('Conduct RF site survey to identify interference sources');
      shortTerm.push('Optimize TX power levels for better SNR distribution');
    }
    
    // Long-term planning (1-3 months)
    if (efficiency < 60 && clientCount > 20) {
      longTerm.push('Consider LTU technology upgrade for better MAC efficiency');
      longTerm.push('Evaluate 60 GHz deployment for high-density areas');
    }
    
    if (clientCount > 25 || airtime > 50) {
      longTerm.push('Plan micro-POP installation for better coverage distribution');
      longTerm.push('Design network topology improvements');
    }
    
    return { immediate, shortTerm, longTerm };
  }

  async execute(input: ACGen2AnalyzerInput): Promise<ACGen2AnalysisResult> {
    try {
      logger.info('Starting AC Gen2 performance analysis', input);
      
      const startTime = new Date().toISOString();
      const sectors: SectorAnalysis[] = [];
      
      // Get all AC Gen2 devices or specific device
      let devices: any[] = [];
      if (input.deviceId) {
        const device = await nmsClient.get(`/devices/${input.deviceId}`);
        devices = [device.data];
      } else {
        const devicesResponse = await nmsClient.get('/devices', {
          params: {
            role: 'ap',
            type: 'airMax',
            authorized: true
          }
        });
        
        // Filter for AC Gen2 devices
        devices = devicesResponse.data.filter((device: any) => 
          device.identification?.model?.includes('AC') ||
          device.identification?.name?.includes('AC')
        );
      }
      
      // Analyze each sector
      for (const device of devices) {
        try {
          // Get wireless stations (clients) for this AP
          const stationsResponse = await nmsClient.get(`/devices/${device.identification.id}/stations`);
          const clients: ClientRFMetrics[] = stationsResponse.data.map((station: any) => ({
            id: station.id,
            mac: station.mac,
            ip: station.ip,
            name: station.name,
            snr: station.signal?.snr || 0,
            mcs: station.wireless?.mcs || 0,
            ccq: station.wireless?.ccq || 0,
            signal: station.signal?.signal || 0,
            noise: station.signal?.noise || 0,
            distance: station.distance,
            txPower: station.wireless?.txPower || 0,
            rxRate: station.wireless?.rxRate || 0,
            txRate: station.wireless?.txRate || 0,
            airtime: station.statistics?.airtime || 0,
            retransmissions: station.statistics?.retransmissions || 0,
            connectionTime: station.connectionTime || 0
          }));
          
          // Get traffic statistics
          const trafficResponse = await nmsClient.get(`/sites/${device.identification.site.id}/traffic`, {
            params: {
              from: Date.now() - (24 * 60 * 60 * 1000), // 24h ago
              to: Date.now(),
              granularity: 'hour'
            }
          });
          
          const sectorAnalysis = this.analyzeSectorPerformance(device, clients, trafficResponse.data);
          sectors.push(sectorAnalysis);
          
        } catch (error) {
          logger.error(`Failed to analyze device ${device.identification?.id}`, error);
        }
      }
      
      // Calculate summary statistics
      const totalSectors = sectors.length;
      const healthySectors = sectors.filter(s => s.severity === 'good').length;
      const warningSectors = sectors.filter(s => s.severity === 'warning').length;
      const criticalSectors = sectors.filter(s => s.severity === 'critical').length;
      const avgEfficiency = sectors.reduce((sum, s) => sum + s.efficiency, 0) / totalSectors || 0;
      const totalClients = sectors.reduce((sum, s) => sum + s.clientCount, 0);
      
      // Generate network-wide recommendations
      const networkRecommendations = this.generateNetworkRecommendations(sectors);
      
      // Sort sectors by priority (critical first, then by efficiency)
      sectors.sort((a, b) => {
        if (a.severity === 'critical' && b.severity !== 'critical') return -1;
        if (b.severity === 'critical' && a.severity !== 'critical') return 1;
        if (a.severity === 'warning' && b.severity === 'good') return -1;
        if (b.severity === 'warning' && a.severity === 'good') return 1;
        return a.efficiency - b.efficiency;
      });
      
      return {
        success: true,
        timestamp: startTime,
        analysisType: input.analysisType,
        summary: {
          totalSectors,
          healthySectors,
          warningSectors,
          criticalSectors,
          avgEfficiency: Math.round(avgEfficiency * 100) / 100,
          totalClients
        },
        sectors: input.analysisType === 'worst_performers' ? sectors.slice(0, 10) : sectors,
        networkRecommendations
      };
      
    } catch (error) {
      logger.error('AC Gen2 analysis failed', error);
      return {
        success: false,
        timestamp: new Date().toISOString(),
        analysisType: input.analysisType,
        summary: {
          totalSectors: 0,
          healthySectors: 0,
          warningSectors: 0,
          criticalSectors: 0,
          avgEfficiency: 0,
          totalClients: 0
        },
        sectors: [],
        networkRecommendations: {
          topPriorities: [],
          maintenanceWindow: [],
          upgradeTargets: []
        },
        error: error instanceof Error ? error.message : 'Unknown error occurred'
      };
    }
  }
  
  private generateNetworkRecommendations(sectors: SectorAnalysis[]) {
    const criticalSectors = sectors.filter(s => s.severity === 'critical');
    const warningSectors = sectors.filter(s => s.severity === 'warning');
    const lowEfficiencySectors = sectors.filter(s => s.efficiency < 50);
    
    const topPriorities: string[] = [];
    const maintenanceWindow: string[] = [];
    const upgradeTargets: string[] = [];
    
    if (criticalSectors.length > 0) {
      topPriorities.push(`${criticalSectors.length} sectors require immediate attention`);
      topPriorities.push('Priority 1: Address overcrowded sectors (>30 clients)');
      topPriorities.push('Priority 2: Fix poor SNR sectors (<20 dB average)');
    }
    
    if (warningSectors.length > 0) {
      topPriorities.push(`${warningSectors.length} sectors need optimization within 1-2 weeks`);
    }
    
    if (lowEfficiencySectors.length > 0) {
      upgradeTargets.push(`${lowEfficiencySectors.length} sectors are candidates for LTU upgrade`);
    }
    
    // Maintenance window recommendations
    const highAirtimeSectors = sectors.filter(s => s.totalAirtime > 50);
    if (highAirtimeSectors.length > 0) {
      maintenanceWindow.push('Schedule client migrations during low-usage hours');
      maintenanceWindow.push('Plan QoS policy updates during maintenance window');
    }
    
    const channelOptimizations = sectors.filter(s => s.channelWidth === 40 && s.avgSnr < 25);
    if (channelOptimizations.length > 0) {
      maintenanceWindow.push(`${channelOptimizations.length} sectors should test 20 MHz channel width`);
    }
    
    return {
      topPriorities,
      maintenanceWindow,
      upgradeTargets
    };
  }
}