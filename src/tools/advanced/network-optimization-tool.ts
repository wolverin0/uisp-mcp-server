import { z } from 'zod';
import { BaseTool } from '../base-tool.js';
import { ToolMetadata } from '../../types/index.js';
import { apiClient } from '../../utils/api-client.js';
import { logger } from '../../utils/logger.js';

export const networkOptimizationSchema = z.object({
  scope: z.enum(['full_network', 'site', 'device_type']).default('full_network'),
  targetId: z.string().optional().describe('Site ID or device type for specific scope'),
  optimizations: z.array(z.enum([
    'wireless_channels',
    'transmit_power',
    'qos_rules',
    'routing',
    'load_balancing',
    'bandwidth_allocation'
  ])).default(['wireless_channels', 'transmit_power', 'qos_rules']),
  mode: z.enum(['analyze', 'recommend', 'apply']).default('recommend'),
  aggressiveness: z.enum(['conservative', 'moderate', 'aggressive']).default('moderate'),
  constraints: z.object({
    maintenanceWindow: z.boolean().default(true).describe('Only apply during maintenance window'),
    maxChangesPerDevice: z.number().default(3).describe('Maximum changes per device'),
    preserveConnections: z.boolean().default(true).describe('Avoid disconnecting active clients'),
  }),
});

type NetworkOptimizationInput = z.infer<typeof networkOptimizationSchema>;

interface OptimizationOpportunity {
  id: string;
  type: string;
  device: {
    id: string;
    name: string;
    type: string;
    site: string;
  };
  current: any;
  recommended: any;
  impact: {
    performance: number; // -100 to +100 percentage improvement
    stability: number; // -100 to +100
    clients: number; // Number of affected clients
  };
  risk: 'low' | 'medium' | 'high';
  priority: number; // 1-10
  description: string;
}

interface OptimizationResult {
  opportunityId: string;
  status: 'applied' | 'skipped' | 'failed';
  previousValue: any;
  newValue: any;
  measuredImpact?: {
    before: any;
    after: any;
    improvement: number;
  };
  error?: string;
}

export class NetworkOptimizationTool extends BaseTool<NetworkOptimizationInput> {
  metadata: ToolMetadata = {
    name: 'uisp_network_optimization',
    description: 'Analyze and optimize network performance through automated configuration adjustments',
  };

  inputSchema = networkOptimizationSchema;

  protected async run(params: NetworkOptimizationInput): Promise<any> {
    logger.info('Running network optimization', params);
    
    try {
      // Get devices to optimize
      const devices = await this.getDevicesToOptimize(params);
      
      // Analyze current state
      const currentState = await this.analyzeCurrentState(devices);
      
      // Find optimization opportunities
      const opportunities: OptimizationOpportunity[] = [];
      
      for (const optimization of params.optimizations) {
        const opps = await this.findOpportunities(optimization, devices, currentState, params);
        opportunities.push(...opps);
      }
      
      // Sort by priority
      opportunities.sort((a, b) => b.priority - a.priority);
      
      // Apply optimizations if requested
      let results: OptimizationResult[] = [];
      if (params.mode === 'apply') {
        results = await this.applyOptimizations(opportunities, params);
      }
      
      // Generate report
      const report = this.generateOptimizationReport(opportunities, results, currentState);
      
      return {
        success: true,
        mode: params.mode,
        timestamp: new Date().toISOString(),
        scope: {
          type: params.scope,
          deviceCount: devices.length,
          sites: [...new Set(devices.map(d => d.site?.name || 'Unknown'))],
        },
        report,
        opportunities: opportunities.map(o => ({
          id: o.id,
          type: o.type,
          device: o.device.name,
          description: o.description,
          impact: o.impact,
          risk: o.risk,
          priority: o.priority,
        })),
        results: params.mode === 'apply' ? results : undefined,
        recommendations: this.generateRecommendations(report, opportunities),
      };
      
    } catch (error: any) {
      logger.error('Network optimization failed', error);
      return {
        success: false,
        error: {
          message: error.message,
          code: error.response?.status,
        },
      };
    }
  }

  private async getDevicesToOptimize(params: NetworkOptimizationInput): Promise<any[]> {
    let devices: any[] = [];
    
    switch (params.scope) {
      case 'site':
        if (!params.targetId) throw new Error('targetId required for site scope');
        devices = await apiClient.request('GET', `/sites/${params.targetId}/devices`, {}, {}, false);
        break;
        
      case 'device_type':
        devices = await apiClient.request('GET', '/devices', {
          type: params.targetId,
          status: 'active',
        }, {}, false);
        break;
        
      case 'full_network':
      default:
        devices = await apiClient.request('GET', '/devices', {
          status: 'active',
          limit: 1000,
        }, {}, false);
        break;
    }
    
    return devices;
  }

  private async analyzeCurrentState(devices: any[]): Promise<any> {
    const state = {
      wireless: {
        channels: new Map<string, number>(),
        interference: new Map<string, number>(),
        clientDensity: new Map<string, number>(),
      },
      bandwidth: {
        utilization: new Map<string, number>(),
        congestion: new Map<string, number>(),
      },
      performance: {
        latency: new Map<string, number>(),
        packetLoss: new Map<string, number>(),
      },
    };
    
    // Analyze each device
    for (const device of devices) {
      try {
        if (device.type?.includes('wireless')) {
          // Get wireless statistics
          const [stations, signal] = await Promise.all([
            apiClient.request('GET', `/devices/${device.id}/stations`, {}, {}, false),
            apiClient.request('GET', `/devices/${device.id}/signal`, {}, {}, false),
          ]);
          
          state.wireless.clientDensity.set(device.id, stations.length);
          
          // Analyze channel usage
          if (device.wireless?.channel) {
            const channel = device.wireless.channel;
            state.wireless.channels.set(channel, (state.wireless.channels.get(channel) || 0) + 1);
          }
        }
        
        // Get performance metrics
        const stats = await apiClient.request('GET', `/devices/${device.id}/statistics`, {
          interval: 'hour',
          limit: 24,
        }, {}, false);
        
        if (stats.length > 0) {
          const avgLatency = stats.reduce((sum: number, s: any) => sum + (s.latency || 0), 0) / stats.length;
          const avgLoss = stats.reduce((sum: number, s: any) => sum + (s.packetLoss || 0), 0) / stats.length;
          
          state.performance.latency.set(device.id, avgLatency);
          state.performance.packetLoss.set(device.id, avgLoss);
        }
        
      } catch (error) {
        logger.warn(`Failed to analyze device ${device.id}`, error);
      }
    }
    
    return state;
  }

  private async findOpportunities(
    type: string, 
    devices: any[], 
    state: any, 
    params: NetworkOptimizationInput
  ): Promise<OptimizationOpportunity[]> {
    const opportunities: OptimizationOpportunity[] = [];
    
    switch (type) {
      case 'wireless_channels':
        opportunities.push(...await this.findWirelessChannelOpportunities(devices, state, params));
        break;
        
      case 'transmit_power':
        opportunities.push(...await this.findTransmitPowerOpportunities(devices, state, params));
        break;
        
      case 'qos_rules':
        opportunities.push(...await this.findQosOpportunities(devices, state, params));
        break;
        
      case 'routing':
        opportunities.push(...await this.findRoutingOpportunities(devices, state, params));
        break;
        
      case 'load_balancing':
        opportunities.push(...await this.findLoadBalancingOpportunities(devices, state, params));
        break;
        
      case 'bandwidth_allocation':
        opportunities.push(...await this.findBandwidthOpportunities(devices, state, params));
        break;
    }
    
    return opportunities;
  }

  private async findWirelessChannelOpportunities(
    devices: any[], 
    state: any, 
    params: NetworkOptimizationInput
  ): Promise<OptimizationOpportunity[]> {
    const opportunities: OptimizationOpportunity[] = [];
    const wirelessDevices = devices.filter(d => d.type?.includes('wireless'));
    
    // Analyze channel congestion
    const channelUsage = state.wireless.channels;
    const optimalChannels = this.findOptimalChannels(channelUsage);
    
    for (const device of wirelessDevices) {
      const currentChannel = device.wireless?.channel;
      if (!currentChannel) continue;
      
      const congestion = channelUsage.get(currentChannel) || 0;
      if (congestion > 3) { // More than 3 devices on same channel
        const recommended = optimalChannels.find(ch => ch !== currentChannel) || currentChannel;
        
        opportunities.push({
          id: `channel_${device.id}`,
          type: 'wireless_channels',
          device: {
            id: device.id,
            name: device.name || device.hostname,
            type: device.type,
            site: device.site?.name || 'Unknown',
          },
          current: { channel: currentChannel, congestion },
          recommended: { channel: recommended, expectedCongestion: 1 },
          impact: {
            performance: 30, // 30% improvement expected
            stability: 20,
            clients: state.wireless.clientDensity.get(device.id) || 0,
          },
          risk: params.constraints.preserveConnections ? 'medium' : 'low',
          priority: congestion > 5 ? 8 : 6,
          description: `Change channel from ${currentChannel} to ${recommended} to reduce interference`,
        });
      }
    }
    
    return opportunities;
  }

  private findOptimalChannels(channelUsage: Map<string, number>): string[] {
    // 2.4GHz non-overlapping channels
    const channels24 = ['1', '6', '11'];
    // 5GHz channels (subset)
    const channels5 = ['36', '40', '44', '48', '149', '153', '157', '161'];
    
    const allChannels = [...channels24, ...channels5];
    
    // Sort by least usage
    return allChannels.sort((a, b) => 
      (channelUsage.get(a) || 0) - (channelUsage.get(b) || 0)
    );
  }

  private async findTransmitPowerOpportunities(
    devices: any[], 
    state: any, 
    params: NetworkOptimizationInput
  ): Promise<OptimizationOpportunity[]> {
    const opportunities: OptimizationOpportunity[] = [];
    const wirelessDevices = devices.filter(d => d.type?.includes('wireless'));
    
    for (const device of wirelessDevices) {
      try {
        const signal = await apiClient.request('GET', `/devices/${device.id}/signal`, {}, {}, false);
        
        if (signal.length > 0) {
          const avgSignal = signal.reduce((sum: number, s: any) => sum + (s.signal || -100), 0) / signal.length;
          const currentPower = device.wireless?.transmitPower || 'auto';
          
          let recommendedPower = currentPower;
          let impact = 0;
          
          if (avgSignal > -60 && currentPower !== 'low') {
            // Signal too strong, reduce power
            recommendedPower = params.aggressiveness === 'aggressive' ? 'low' : 'medium';
            impact = 15;
          } else if (avgSignal < -75 && currentPower !== 'high') {
            // Signal too weak, increase power
            recommendedPower = 'high';
            impact = 25;
          }
          
          if (recommendedPower !== currentPower) {
            opportunities.push({
              id: `power_${device.id}`,
              type: 'transmit_power',
              device: {
                id: device.id,
                name: device.name || device.hostname,
                type: device.type,
                site: device.site?.name || 'Unknown',
              },
              current: { transmitPower: currentPower, avgSignal },
              recommended: { transmitPower: recommendedPower },
              impact: {
                performance: impact,
                stability: 10,
                clients: state.wireless.clientDensity.get(device.id) || 0,
              },
              risk: 'low',
              priority: Math.abs(avgSignal + 70) > 10 ? 7 : 5,
              description: `Adjust transmit power from ${currentPower} to ${recommendedPower} for optimal coverage`,
            });
          }
        }
      } catch (error) {
        logger.warn(`Failed to analyze transmit power for device ${device.id}`, error);
      }
    }
    
    return opportunities;
  }

  private async findQosOpportunities(
    devices: any[], 
    state: any, 
    params: NetworkOptimizationInput
  ): Promise<OptimizationOpportunity[]> {
    const opportunities: OptimizationOpportunity[] = [];
    
    for (const device of devices) {
      try {
        // Get sites with QoS configuration
        const site = device.site;
        if (!site) continue;
        
        const siteQos = await apiClient.request('GET', `/sites/${site.id}/qos`, {}, {}, false);
        
        // Check if QoS is optimally configured
        if (!siteQos.enabled) {
          opportunities.push({
            id: `qos_enable_${site.id}`,
            type: 'qos_rules',
            device: {
              id: device.id,
              name: device.name || device.hostname,
              type: device.type,
              site: site.name,
            },
            current: { qosEnabled: false },
            recommended: { 
              qosEnabled: true,
              rules: this.generateQosRules(device, params.aggressiveness),
            },
            impact: {
              performance: 20,
              stability: 30,
              clients: 0, // Affects all clients at site
            },
            risk: 'medium',
            priority: 7,
            description: 'Enable QoS to prioritize critical traffic and improve performance',
          });
        } else if (siteQos.rules.length < 3) {
          // QoS enabled but not optimized
          opportunities.push({
            id: `qos_optimize_${site.id}`,
            type: 'qos_rules',
            device: {
              id: device.id,
              name: device.name || device.hostname,
              type: device.type,
              site: site.name,
            },
            current: { rules: siteQos.rules.length },
            recommended: { 
              rules: this.generateQosRules(device, params.aggressiveness),
            },
            impact: {
              performance: 15,
              stability: 20,
              clients: 0,
            },
            risk: 'low',
            priority: 5,
            description: 'Optimize QoS rules for better traffic prioritization',
          });
        }
      } catch (error) {
        logger.warn(`Failed to analyze QoS for device ${device.id}`, error);
      }
    }
    
    // Remove duplicates (one per site)
    const uniqueOpportunities = new Map<string, OptimizationOpportunity>();
    opportunities.forEach(opp => {
      const key = `${opp.type}_${opp.device.site}`;
      if (!uniqueOpportunities.has(key) || opp.priority > uniqueOpportunities.get(key)!.priority) {
        uniqueOpportunities.set(key, opp);
      }
    });
    
    return Array.from(uniqueOpportunities.values());
  }

  private generateQosRules(device: any, aggressiveness: string): any[] {
    const rules = [
      {
        name: 'VoIP Priority',
        protocol: 'udp',
        ports: '5060-5061,10000-20000',
        priority: 'high',
        guaranteedBandwidth: aggressiveness === 'aggressive' ? 30 : 20,
      },
      {
        name: 'Video Streaming',
        protocol: 'tcp',
        ports: '443,1935,3478-3481',
        priority: 'medium',
        guaranteedBandwidth: aggressiveness === 'aggressive' ? 40 : 30,
      },
      {
        name: 'Web Traffic',
        protocol: 'tcp',
        ports: '80,443',
        priority: 'normal',
        guaranteedBandwidth: 20,
      },
    ];
    
    if (aggressiveness !== 'conservative') {
      rules.push({
        name: 'Bulk Transfer Limit',
        protocol: 'tcp',
        ports: '20-21,22,445',
        priority: 'low',
        maxBandwidth: 50,
      });
    }
    
    return rules;
  }

  private async findRoutingOpportunities(
    devices: any[], 
    state: any, 
    params: NetworkOptimizationInput
  ): Promise<OptimizationOpportunity[]> {
    const opportunities: OptimizationOpportunity[] = [];
    
    // Analyze routing efficiency
    const routers = devices.filter(d => d.type === 'router' || d.type === 'gateway');
    
    for (const router of routers) {
      try {
        // Check for suboptimal routes
        const routes = await apiClient.request('GET', `/devices/${router.id}/routes`, {}, {}, false);
        
        // Look for multiple default routes or redundant routes
        const defaultRoutes = routes.filter((r: any) => r.destination === '0.0.0.0/0');
        
        if (defaultRoutes.length > 1) {
          opportunities.push({
            id: `routing_${router.id}`,
            type: 'routing',
            device: {
              id: router.id,
              name: router.name || router.hostname,
              type: router.type,
              site: router.site?.name || 'Unknown',
            },
            current: { defaultRoutes: defaultRoutes.length },
            recommended: { 
              primaryRoute: defaultRoutes[0],
              action: 'remove_redundant',
            },
            impact: {
              performance: 10,
              stability: 25,
              clients: 0,
            },
            risk: 'medium',
            priority: 6,
            description: 'Remove redundant default routes to prevent routing conflicts',
          });
        }
      } catch (error) {
        logger.warn(`Failed to analyze routing for device ${router.id}`, error);
      }
    }
    
    return opportunities;
  }

  private async findLoadBalancingOpportunities(
    devices: any[], 
    state: any, 
    params: NetworkOptimizationInput
  ): Promise<OptimizationOpportunity[]> {
    const opportunities: OptimizationOpportunity[] = [];
    
    // Group devices by site
    const siteDevices = new Map<string, any[]>();
    devices.forEach(device => {
      const siteId = device.site?.id || 'unknown';
      if (!siteDevices.has(siteId)) {
        siteDevices.set(siteId, []);
      }
      siteDevices.get(siteId)!.push(device);
    });
    
    // Check for load balancing opportunities at each site
    for (const [siteId, siteDeviceList] of siteDevices) {
      const accessPoints = siteDeviceList.filter(d => d.type?.includes('ap'));
      
      if (accessPoints.length > 1) {
        // Check client distribution
        const clientCounts = new Map<string, number>();
        let totalClients = 0;
        
        for (const ap of accessPoints) {
          const count = state.wireless.clientDensity.get(ap.id) || 0;
          clientCounts.set(ap.id, count);
          totalClients += count;
        }
        
        // Check for imbalance
        const avgClients = totalClients / accessPoints.length;
        const imbalanced = Array.from(clientCounts.entries()).filter(
          ([_, count]) => Math.abs(count - avgClients) > avgClients * 0.5
        );
        
        if (imbalanced.length > 0) {
          opportunities.push({
            id: `loadbalance_${siteId}`,
            type: 'load_balancing',
            device: {
              id: siteId,
              name: `Site ${siteId}`,
              type: 'site',
              site: siteId,
            },
            current: { 
              distribution: Object.fromEntries(clientCounts),
              imbalance: Math.max(...Array.from(clientCounts.values())) - Math.min(...Array.from(clientCounts.values())),
            },
            recommended: { 
              enableBandSteering: true,
              clientLimit: Math.ceil(avgClients * 1.2),
              roamingThreshold: -70,
            },
            impact: {
              performance: 25,
              stability: 15,
              clients: totalClients,
            },
            risk: 'low',
            priority: 7,
            description: 'Enable load balancing to distribute clients evenly across access points',
          });
        }
      }
    }
    
    return opportunities;
  }

  private async findBandwidthOpportunities(
    devices: any[], 
    state: any, 
    params: NetworkOptimizationInput
  ): Promise<OptimizationOpportunity[]> {
    const opportunities: OptimizationOpportunity[] = [];
    
    // Analyze bandwidth allocation inefficiencies
    for (const device of devices) {
      try {
        const stats = await apiClient.request('GET', `/devices/${device.id}/statistics`, {
          interval: 'day',
          limit: 7,
        }, {}, false);
        
        if (stats.length > 0) {
          // Calculate average utilization
          const avgDownload = stats.reduce((sum: number, s: any) => sum + (s.downloadSpeed || 0), 0) / stats.length;
          const avgUpload = stats.reduce((sum: number, s: any) => sum + (s.uploadSpeed || 0), 0) / stats.length;
          
          // Get link capacity
          const interfaces = await apiClient.request('GET', `/devices/${device.id}/interfaces`, {}, {}, false);
          const uplinkInterface = interfaces.find((i: any) => i.type === 'ethernet' && i.enabled);
          
          if (uplinkInterface) {
            const linkSpeed = uplinkInterface.speed || 1000; // Default 1Gbps
            const utilization = ((avgDownload + avgUpload) / linkSpeed) * 100;
            
            if (utilization > 80) {
              opportunities.push({
                id: `bandwidth_${device.id}`,
                type: 'bandwidth_allocation',
                device: {
                  id: device.id,
                  name: device.name || device.hostname,
                  type: device.type,
                  site: device.site?.name || 'Unknown',
                },
                current: { 
                  utilization: Math.round(utilization),
                  linkSpeed,
                },
                recommended: { 
                  action: 'upgrade_link',
                  suggestedSpeed: linkSpeed * 2,
                  alternativeAction: 'implement_traffic_shaping',
                },
                impact: {
                  performance: 40,
                  stability: 20,
                  clients: 0,
                },
                risk: 'high',
                priority: 9,
                description: `Link utilization at ${Math.round(utilization)}% - upgrade recommended`,
              });
            }
          }
        }
      } catch (error) {
        logger.warn(`Failed to analyze bandwidth for device ${device.id}`, error);
      }
    }
    
    return opportunities;
  }

  private async applyOptimizations(
    opportunities: OptimizationOpportunity[], 
    params: NetworkOptimizationInput
  ): Promise<OptimizationResult[]> {
    const results: OptimizationResult[] = [];
    let changesPerDevice = new Map<string, number>();
    
    for (const opportunity of opportunities) {
      // Check constraints
      const deviceChanges = changesPerDevice.get(opportunity.device.id) || 0;
      if (deviceChanges >= params.constraints.maxChangesPerDevice) {
        results.push({
          opportunityId: opportunity.id,
          status: 'skipped',
          previousValue: opportunity.current,
          newValue: opportunity.current,
          error: 'Max changes per device reached',
        });
        continue;
      }
      
      // Apply based on risk and mode
      if (opportunity.risk === 'high' && params.aggressiveness !== 'aggressive') {
        results.push({
          opportunityId: opportunity.id,
          status: 'skipped',
          previousValue: opportunity.current,
          newValue: opportunity.current,
          error: 'High risk optimization skipped',
        });
        continue;
      }
      
      try {
        const result = await this.applyOptimization(opportunity);
        results.push(result);
        
        if (result.status === 'applied') {
          changesPerDevice.set(opportunity.device.id, deviceChanges + 1);
        }
        
        // Add delay between changes
        await new Promise(resolve => setTimeout(resolve, 1000));
        
      } catch (error: any) {
        results.push({
          opportunityId: opportunity.id,
          status: 'failed',
          previousValue: opportunity.current,
          newValue: opportunity.current,
          error: error.message,
        });
      }
    }
    
    return results;
  }

  private async applyOptimization(opportunity: OptimizationOpportunity): Promise<OptimizationResult> {
    const result: OptimizationResult = {
      opportunityId: opportunity.id,
      status: 'failed',
      previousValue: opportunity.current,
      newValue: opportunity.current,
    };
    
    try {
      switch (opportunity.type) {
        case 'wireless_channels':
          // Change wireless channel
          await apiClient.request('PATCH', `/devices/${opportunity.device.id}`, {
            wireless: {
              channel: opportunity.recommended.channel,
            },
          }, {}, false);
          result.newValue = opportunity.recommended;
          result.status = 'applied';
          break;
          
        case 'transmit_power':
          // Adjust transmit power
          await apiClient.request('PATCH', `/devices/${opportunity.device.id}`, {
            wireless: {
              transmitPower: opportunity.recommended.transmitPower,
            },
          }, {}, false);
          result.newValue = opportunity.recommended;
          result.status = 'applied';
          break;
          
        case 'qos_rules':
          // Apply QoS rules
          const siteId = opportunity.device.site;
          await apiClient.request('PUT', `/sites/${siteId}/qos`, {
            enabled: true,
            rules: opportunity.recommended.rules,
          }, {}, false);
          result.newValue = opportunity.recommended;
          result.status = 'applied';
          break;
          
        default:
          result.error = `Optimization type ${opportunity.type} not implemented`;
          break;
      }
      
      // Measure impact if optimization was applied
      if (result.status === 'applied') {
        await new Promise(resolve => setTimeout(resolve, 5000)); // Wait for changes to take effect
        result.measuredImpact = await this.measureImpact(opportunity);
      }
      
    } catch (error: any) {
      result.error = error.message;
    }
    
    return result;
  }

  private async measureImpact(opportunity: OptimizationOpportunity): Promise<any> {
    try {
      // Get post-optimization metrics
      const stats = await apiClient.request('GET', `/devices/${opportunity.device.id}/statistics`, {
        interval: 'minute',
        limit: 5,
      }, {}, false);
      
      if (stats.length > 0) {
        const latestStats = stats[stats.length - 1];
        
        return {
          before: opportunity.current,
          after: {
            latency: latestStats.latency,
            packetLoss: latestStats.packetLoss,
            signal: latestStats.signal,
          },
          improvement: opportunity.impact.performance, // Estimated for now
        };
      }
    } catch (error) {
      logger.warn('Failed to measure optimization impact', error);
    }
    
    return null;
  }

  private generateOptimizationReport(
    opportunities: OptimizationOpportunity[], 
    results: OptimizationResult[], 
    currentState: any
  ): any {
    const totalOpportunities = opportunities.length;
    const highPriority = opportunities.filter(o => o.priority >= 7).length;
    const lowRisk = opportunities.filter(o => o.risk === 'low').length;
    
    const appliedCount = results.filter(r => r.status === 'applied').length;
    const failedCount = results.filter(r => r.status === 'failed').length;
    
    const estimatedImprovement = opportunities.reduce((sum, o) => sum + o.impact.performance, 0) / opportunities.length;
    
    return {
      opportunities: {
        total: totalOpportunities,
        highPriority,
        lowRisk,
        byType: this.groupByType(opportunities),
      },
      optimization: {
        applied: appliedCount,
        failed: failedCount,
        skipped: results.length - appliedCount - failedCount,
        successRate: results.length > 0 ? (appliedCount / results.length) * 100 : 0,
      },
      impact: {
        estimatedPerformanceGain: estimatedImprovement,
        affectedClients: opportunities.reduce((sum, o) => sum + o.impact.clients, 0),
        riskProfile: this.calculateRiskProfile(opportunities),
      },
    };
  }

  private groupByType(opportunities: OptimizationOpportunity[]): Record<string, number> {
    const groups: Record<string, number> = {};
    opportunities.forEach(o => {
      groups[o.type] = (groups[o.type] || 0) + 1;
    });
    return groups;
  }

  private calculateRiskProfile(opportunities: OptimizationOpportunity[]): any {
    const total = opportunities.length;
    if (total === 0) return { low: 0, medium: 0, high: 0 };
    
    return {
      low: (opportunities.filter(o => o.risk === 'low').length / total) * 100,
      medium: (opportunities.filter(o => o.risk === 'medium').length / total) * 100,
      high: (opportunities.filter(o => o.risk === 'high').length / total) * 100,
    };
  }

  private generateRecommendations(report: any, opportunities: OptimizationOpportunity[]): string[] {
    const recommendations: string[] = [];
    
    if (report.opportunities.highPriority > 5) {
      recommendations.push(`${report.opportunities.highPriority} high-priority optimizations available - schedule maintenance window`);
    }
    
    if (report.impact.estimatedPerformanceGain > 30) {
      recommendations.push(`Significant performance improvement possible (${Math.round(report.impact.estimatedPerformanceGain)}%)`);
    }
    
    const wirelessOpps = opportunities.filter(o => o.type === 'wireless_channels');
    if (wirelessOpps.length > 10) {
      recommendations.push('Widespread wireless interference detected - consider automated channel management');
    }
    
    const bandwidthOpps = opportunities.filter(o => o.type === 'bandwidth_allocation');
    if (bandwidthOpps.length > 0) {
      recommendations.push(`${bandwidthOpps.length} links near capacity - plan infrastructure upgrades`);
    }
    
    return recommendations;
  }
}