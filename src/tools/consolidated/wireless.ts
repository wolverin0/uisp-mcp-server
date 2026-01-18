/**
 * uisp_wireless - Unified Wireless Operations Tool
 *
 * Consolidates: get_wireless_stations, get_signal_strength, scan_frequencies,
 * get_airmax_capacity, optimize_frequency
 *
 * Actions:
 * - get_stations: Get connected wireless stations
 * - get_signal: Get signal strength and quality
 * - scan_frequencies: Scan available frequencies
 * - get_capacity: Get AirMax capacity metrics
 * - get_interference: Get interference analysis
 */

import { z } from 'zod';
import { BaseTool, ToolMetadata } from '../base-tool.js';
import { nmsClient } from '../../utils/api-client.js';

const inputSchema = z.object({
  action: z.enum(['get_stations', 'get_signal', 'scan_frequencies', 'get_capacity', 'get_interference'])
    .describe('Wireless operation to perform'),

  // Device ID (required for most operations)
  deviceId: z.string().optional().describe('Device ID'),

  // Interface filter
  interface: z.string().optional().describe('Wireless interface name (e.g., wlan0)'),

  // Frequency scan options
  band: z.enum(['2.4', '5', 'all']).optional().default('all'),
  duration: z.coerce.number().min(1).max(60).optional().default(10)
    .describe('Scan duration in seconds'),

  // Output format
  format: z.enum(['json', 'markdown', 'concise']).default('json'),
});

type Input = z.infer<typeof inputSchema>;

interface WirelessStation {
  mac: string;
  name?: string;
  signal: number;
  noiseFloor: number;
  snr: number;
  txRate: number;
  rxRate: number;
  ccq: number;
  uptime: number;
  distance?: number;
  lastActivity: string;
}

interface SignalQuality {
  signal: number;
  noise: number;
  snr: number;
  txPower: number;
  frequency: number;
  channelWidth: number;
  txRate: number;
  rxRate: number;
  ccq: number;
  quality: 'excellent' | 'good' | 'fair' | 'poor';
}

interface FrequencyScan {
  frequency: number;
  channel: number;
  utilization: number;
  interference: number;
  noiseFloor: number;
  recommended: boolean;
}

interface CapacityMetrics {
  airtime: number;
  capacity: number;
  quality: number;
  stations: number;
  txBytes: number;
  rxBytes: number;
}

interface Output {
  success: boolean;
  action: string;
  // For get_stations
  stations?: WirelessStation[];
  stationCount?: number;
  // For get_signal
  signal?: SignalQuality;
  // For scan_frequencies
  frequencies?: FrequencyScan[];
  recommendedFrequency?: number;
  // For get_capacity
  capacity?: CapacityMetrics;
  // For get_interference
  interference?: {
    level: 'low' | 'medium' | 'high';
    sources: Array<{ frequency: number; power: number; type: string }>;
  };
  // Error
  error?: {
    message: string;
    code: string;
  };
}

export class WirelessTool extends BaseTool<Input, Output> {
  metadata: ToolMetadata = {
    name: 'uisp_wireless',
    description: `Wireless operations: stations, signal, frequencies, capacity.

ACTIONS:
- get_stations: Get connected wireless stations (requires deviceId)
- get_signal: Get signal strength and quality (requires deviceId)
- scan_frequencies: Scan available frequencies (requires deviceId)
- get_capacity: Get AirMax capacity metrics (requires deviceId)
- get_interference: Get interference analysis (requires deviceId)

EXAMPLES:
- Get stations: { action: "get_stations", deviceId: "abc123" }
- Get signal: { action: "get_signal", deviceId: "abc123", interface: "wlan0" }
- Scan frequencies: { action: "scan_frequencies", deviceId: "abc123", band: "5", duration: 15 }
- Get capacity: { action: "get_capacity", deviceId: "abc123" }`,
    category: 'nms',
  };

  inputSchema = inputSchema;

  protected async run(params: Input): Promise<Output> {
    try {
      switch (params.action) {
        case 'get_stations':
          return await this.handleGetStations(params);
        case 'get_signal':
          return await this.handleGetSignal(params);
        case 'scan_frequencies':
          return await this.handleScanFrequencies(params);
        case 'get_capacity':
          return await this.handleGetCapacity(params);
        case 'get_interference':
          return await this.handleGetInterference(params);
        default:
          throw new Error(`Unknown action: ${params.action}`);
      }
    } catch (error: any) {
      return {
        success: false,
        action: params.action,
        error: {
          message: error.message || 'Operation failed',
          code: error.code || 'WIRELESS_ERROR',
        },
      };
    }
  }

  private async handleGetStations(params: Input): Promise<Output> {
    if (!params.deviceId) {
      throw new Error('deviceId is required for get_stations action');
    }

    // Use AirMax-specific endpoint: /devices/airmaxes/{id}/stations
    const result = await nmsClient.get<any[]>(`/devices/airmaxes/${params.deviceId}/stations`);

    const stations: WirelessStation[] = (result || []).map(s => ({
      mac: s.mac,
      name: s.name || s.hostname,
      signal: s.signal || 0,
      noiseFloor: s.noiseFloor || -95,
      snr: s.signal ? (s.signal - (s.noiseFloor || -95)) : 0,
      txRate: s.txRate || 0,
      rxRate: s.rxRate || 0,
      ccq: s.ccq || 0,
      uptime: s.uptime || 0,
      distance: s.distance,
      lastActivity: s.lastActivity || new Date().toISOString(),
    }));

    return {
      success: true,
      action: 'get_stations',
      stations,
      stationCount: stations.length,
    };
  }

  private async handleGetSignal(params: Input): Promise<Output> {
    if (!params.deviceId) {
      throw new Error('deviceId is required for get_signal action');
    }

    // Use AirMax-specific endpoint: /devices/airmaxes/{id}
    // Signal info is in the overview section
    const result = await nmsClient.get<any>(`/devices/airmaxes/${params.deviceId}`);

    // Extract wireless info from the overview
    const overview = result.overview || result;
    const signal = overview.signal || overview.downlinkSignal || 0;
    const noise = overview.noiseFloor || -95;
    const snr = signal - noise;

    let quality: 'excellent' | 'good' | 'fair' | 'poor';
    if (snr >= 25) quality = 'excellent';
    else if (snr >= 15) quality = 'good';
    else if (snr >= 10) quality = 'fair';
    else quality = 'poor';

    return {
      success: true,
      action: 'get_signal',
      signal: {
        signal,
        noise,
        snr,
        txPower: overview.transmitPower || overview.txPower || 0,
        frequency: overview.frequency || 0,
        channelWidth: overview.channelWidth || 20,
        txRate: overview.downlinkCapacity || overview.txRate || 0,
        rxRate: overview.uplinkCapacity || overview.rxRate || 0,
        ccq: overview.ccq || overview.linkScore || 0,
        quality,
      },
    };
  }

  private async handleScanFrequencies(params: Input): Promise<Output> {
    if (!params.deviceId) {
      throw new Error('deviceId is required for scan_frequencies action');
    }

    // Use AirMax-specific endpoint: /devices/airmaxes/{id}/site-survey
    const result = await nmsClient.get<any>(`/devices/airmaxes/${params.deviceId}/site-survey`);

    // Site survey returns an array of frequencies with their stats
    const surveyData = Array.isArray(result) ? result : (result.frequencies || result.data || []);

    const frequencies: FrequencyScan[] = surveyData.map((f: any) => ({
      frequency: f.frequency || f.freq || 0,
      channel: f.channel || 0,
      utilization: f.utilization || f.busy || 0,
      interference: f.interference || f.noise || 0,
      noiseFloor: f.noiseFloor || f.nf || -95,
      recommended: (f.utilization || f.busy || 0) < 30 && (f.interference || f.noise || 0) < 20,
    }));

    // Find best frequency (lowest utilization and interference)
    const recommended = frequencies
      .filter(f => f.recommended)
      .sort((a, b) => (a.utilization + a.interference) - (b.utilization + b.interference))[0];

    return {
      success: true,
      action: 'scan_frequencies',
      frequencies,
      recommendedFrequency: recommended?.frequency,
    };
  }

  private async handleGetCapacity(params: Input): Promise<Output> {
    if (!params.deviceId) {
      throw new Error('deviceId is required for get_capacity action');
    }

    // Use AirMax-specific endpoint: /devices/airmaxes/{id}
    // Capacity info is in the airmax section
    const result = await nmsClient.get<any>(`/devices/airmaxes/${params.deviceId}`);

    // Extract capacity from overview/airmax section
    const overview = result.overview || result;
    const airmax = overview.airmax || overview;

    return {
      success: true,
      action: 'get_capacity',
      capacity: {
        airtime: airmax.airtime || airmax.txAirtime || 0,
        capacity: airmax.capacity || airmax.theoreticalDownlinkCapacity || 0,
        quality: airmax.quality || airmax.linkScore || 0,
        stations: airmax.stations || airmax.stationsCount || 0,
        txBytes: overview.txBytes || overview.transmitBytes || 0,
        rxBytes: overview.rxBytes || overview.receiveBytes || 0,
      },
    };
  }

  private async handleGetInterference(params: Input): Promise<Output> {
    if (!params.deviceId) {
      throw new Error('deviceId is required for get_interference action');
    }

    // Get interference info from site-survey endpoint
    // This returns frequency scan data that shows interference levels
    const result = await nmsClient.get<any>(`/devices/airmaxes/${params.deviceId}/site-survey`);

    const surveyData = Array.isArray(result) ? result : (result.frequencies || result.data || []);

    // Extract interference sources from survey data
    const sources = surveyData
      .filter((f: any) => (f.interference || f.noise || 0) > -90)
      .map((f: any) => ({
        frequency: f.frequency || f.freq || 0,
        power: f.interference || f.noise || -95,
        type: f.type || 'wifi',
      }));

    // Calculate overall interference level
    const avgInterference = sources.length > 0
      ? sources.reduce((sum: number, s: any) => sum + s.power, 0) / sources.length
      : -95;

    let level: 'low' | 'medium' | 'high';
    if (avgInterference < -80) level = 'low';
    else if (avgInterference < -60) level = 'medium';
    else level = 'high';

    return {
      success: true,
      action: 'get_interference',
      interference: {
        level,
        sources,
      },
    };
  }
}
