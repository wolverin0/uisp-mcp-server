import { z } from 'zod';
import { BaseTool, ToolMetadata } from '../base-tool';
import { nmsClient } from '../../utils/api-client';

const inputSchema = z.object({
  targetId: z.string(), // Can be device ID, site ID, or client ID
  targetType: z.enum(['device', 'site', 'client']).default('device'),
  includeSignalMetrics: z.boolean().default(true),
  includeDeviceDetails: z.boolean().default(false),
});

type Input = z.infer<typeof inputSchema>;

interface PathHop {
  id: string;
  name: string;
  type: 'site' | 'device';
  role?: string;
  parentId?: string;
  parentName?: string;
  level: number; // 0 = root, higher = further from root
  signalMetrics?: {
    signal?: number; // dBm
    snr?: number; // dB
    frequency?: number; // MHz
    linkScore?: number; // 0-1
    status: 'active' | 'inactive' | 'disconnected';
  };
  deviceDetails?: {
    model: string;
    firmware: string;
    ipAddress: string;
    macAddress: string;
    uptime?: number;
    lastSeen: string;
  };
}

interface PathAnalysis {
  totalHops: number;
  pathLength: number; // estimated distance in km
  weakestLink: {
    hopIndex: number;
    signal?: number;
    linkScore?: number;
    reason: string;
  } | null;
  pathQuality: 'excellent' | 'good' | 'poor' | 'critical';
  estimatedLatency?: number; // ms
  redundancy: boolean; // true if backup paths available
}

interface Output {
  success: boolean;
  networkPath?: {
    target: {
      id: string;
      name: string;
      type: string;
    };
    path: PathHop[];
    analysis: PathAnalysis;
    pathString: string; // "Root → Site1 → Site2 → Device"
  };
  error?: {
    message: string;
    code: string;
  };
}

export class GetNetworkPathTool extends BaseTool<Input, Output> {
  metadata: ToolMetadata = {
    name: 'uisp_get_network_path',
    description: 'Trace network path from target to root infrastructure with signal analysis',
    category: 'nms',
  };

  inputSchema = inputSchema;

  protected async run(params: Input): Promise<Output> {
    try {
      let targetSite: any;
      let targetDevice: any;

      // Step 1: Find the target and its associated site
      if (params.targetType === 'device') {
        targetDevice = await this.getDeviceById(params.targetId);
        if (!targetDevice) {
          return this.createError('DEVICE_NOT_FOUND', `Device ${params.targetId} not found`);
        }
        targetSite = await this.getSiteById(targetDevice.identification?.site?.id);
      } else if (params.targetType === 'site') {
        targetSite = await this.getSiteById(params.targetId);
      } else {
        // client type - would need CRM integration
        return this.createError('CLIENT_TYPE_NOT_IMPLEMENTED', 'Client path tracing not yet implemented');
      }

      if (!targetSite) {
        return this.createError('SITE_NOT_FOUND', `Target site not found`);
      }

      // Step 2: Build path to root by following parent relationships
      const path = await this.buildPathToRoot(targetSite, targetDevice, params);

      // Step 3: Analyze path quality and find weakest links
      const analysis = this.analyzePathQuality(path);

      // Step 4: Generate human-readable path string
      const pathString = this.generatePathString(path);

      return {
        success: true,
        networkPath: {
          target: {
            id: params.targetId,
            name: targetDevice?.identification?.name || targetSite?.identification?.name,
            type: params.targetType,
          },
          path,
          analysis,
          pathString,
        },
      };
    } catch (error: any) {
      return this.createError('PATH_TRACE_ERROR', error.message);
    }
  }

  private async getDeviceById(deviceId: string): Promise<any> {
    try {
      return await nmsClient.get(`/devices/${deviceId}`);
    } catch (error: any) {
      if (error.code === 'NMS_404') return null;
      throw error;
    }
  }

  private async getSiteById(siteId: string): Promise<any> {
    try {
      return await nmsClient.get(`/sites/${siteId}`);
    } catch (error: any) {
      if (error.code === 'NMS_404') return null;
      throw error;
    }
  }

  private async buildPathToRoot(
    targetSite: any, 
    targetDevice: any | null, 
    params: Input
  ): Promise<PathHop[]> {
    const path: PathHop[] = [];
    let currentSite = targetSite;
    let level = 0;

    // Add target device as first hop if specified
    if (targetDevice && params.targetType === 'device') {
      const deviceHop = await this.createDeviceHop(targetDevice, level, params);
      path.push(deviceHop);
      level++;
    }

    // Traverse up the site hierarchy
    const visitedSites = new Set<string>(); // Prevent infinite loops
    while (currentSite && !visitedSites.has(currentSite.identification?.id)) {
      visitedSites.add(currentSite.identification?.id);

      const siteHop = await this.createSiteHop(currentSite, level, params);
      path.push(siteHop);

      // Move to parent site
      const parentId = currentSite.identification?.parent?.id;
      if (parentId) {
        currentSite = await this.getSiteById(parentId);
        level++;
      } else {
        break; // Reached root
      }
    }

    return path.reverse(); // Reverse to show path from root to target
  }

  private async createDeviceHop(device: any, level: number, params: Input): Promise<PathHop> {
    const hop: PathHop = {
      id: device.identification?.id,
      name: device.identification?.name || 'Unknown Device',
      type: 'device',
      role: device.identification?.role,
      level,
      parentId: device.identification?.site?.id,
      parentName: device.identification?.site?.name,
    };

    if (params.includeSignalMetrics && device.overview) {
      hop.signalMetrics = {
        signal: device.overview.signal,
        snr: device.overview.signal && device.overview.temperature 
          ? device.overview.signal - device.overview.temperature 
          : undefined,
        frequency: device.overview.frequency,
        linkScore: device.overview.linkScore?.linkScore,
        status: device.overview.status || 'unknown',
      };
    }

    if (params.includeDeviceDetails) {
      hop.deviceDetails = {
        model: device.identification?.model || 'Unknown',
        firmware: device.identification?.firmwareVersion || 'Unknown',
        ipAddress: device.ipAddress || 'Unknown',
        macAddress: device.identification?.mac || 'Unknown',
        uptime: device.overview?.uptime,
        lastSeen: device.overview?.lastSeen || device.identification?.updated,
      };
    }

    return hop;
  }

  private async createSiteHop(site: any, level: number, params: Input): Promise<PathHop> {
    const hop: PathHop = {
      id: site.identification?.id,
      name: site.identification?.name || 'Unknown Site',
      type: 'site',
      level,
      parentId: site.identification?.parent?.id,
      parentName: site.identification?.parent?.name,
    };

    // For sites, we can include aggregate signal metrics if devices are available
    if (params.includeSignalMetrics) {
      hop.signalMetrics = {
        status: site.identification?.status || 'unknown',
      };
    }

    return hop;
  }

  private analyzePathQuality(path: PathHop[]): PathAnalysis {
    let weakestLink: PathAnalysis['weakestLink'] = null;
    let weakestSignal = 0;
    let worstLinkScore = 1;

    // Find weakest link based on signal metrics
    path.forEach((hop, index) => {
      if (hop.signalMetrics) {
        if (hop.signalMetrics.signal && hop.signalMetrics.signal < weakestSignal) {
          weakestSignal = hop.signalMetrics.signal;
          weakestLink = {
            hopIndex: index,
            signal: hop.signalMetrics.signal,
            reason: `Weak signal: ${hop.signalMetrics.signal} dBm`,
          };
        }

        if (hop.signalMetrics.linkScore && hop.signalMetrics.linkScore < worstLinkScore) {
          worstLinkScore = hop.signalMetrics.linkScore;
          weakestLink = {
            hopIndex: index,
            linkScore: hop.signalMetrics.linkScore,
            reason: `Poor link quality: ${(hop.signalMetrics.linkScore * 100).toFixed(1)}%`,
          };
        }

        if (hop.signalMetrics.status === 'disconnected') {
          weakestLink = {
            hopIndex: index,
            reason: 'Device disconnected',
          };
        }
      }
    });

    // Determine overall path quality
    let pathQuality: PathAnalysis['pathQuality'] = 'excellent';
    if (weakestSignal < -80 || worstLinkScore < 0.3) {
      pathQuality = 'critical';
    } else if (weakestSignal < -70 || worstLinkScore < 0.5) {
      pathQuality = 'poor';
    } else if (weakestSignal < -60 || worstLinkScore < 0.7) {
      pathQuality = 'good';
    }

    // Check for disconnected hops
    const hasDisconnectedHops = path.some(hop => 
      hop.signalMetrics?.status === 'disconnected'
    );
    if (hasDisconnectedHops) {
      pathQuality = 'critical';
    }

    return {
      totalHops: path.length,
      pathLength: this.estimatePathLength(path),
      weakestLink,
      pathQuality,
      estimatedLatency: this.estimateLatency(path),
      redundancy: false, // TODO: Implement redundancy detection
    };
  }

  private estimatePathLength(path: PathHop[]): number {
    // Simple estimation based on hop count
    // In reality, would use GPS coordinates
    return Math.max(1, path.length - 1) * 2; // Assume 2km per hop
  }

  private estimateLatency(path: PathHop[]): number {
    // Estimate 1ms per hop for wireless + 0.5ms per hop for processing
    return path.length * 1.5;
  }

  private generatePathString(path: PathHop[]): string {
    if (path.length === 0) return 'Empty path';
    
    return path
      .map(hop => hop.name)
      .join(' → ');
  }

  private createError(code: string, message: string): Output {
    return {
      success: false,
      error: { code, message },
    };
  }
}