import { z } from 'zod';
import { BaseTool, ToolMetadata } from '../base-tool';
import { nmsClient } from '../../utils/api-client';

const inputSchema = z.object({
  deviceId: z.string(),
  includeStatistics: z.boolean().default(true),
});

type Input = z.infer<typeof inputSchema>;

interface WirelessStation {
  mac: string;
  name?: string;
  ip?: string;
  hostname?: string;
  signal: number; // dBm
  noise: number; // dBm
  snr: number; // dB
  txRate: number; // Mbps
  rxRate: number; // Mbps
  txPower: number; // dBm
  distance?: number; // meters
  lastSeen: string;
  uptime: number; // seconds
  airtime: number; // percentage
  statistics?: {
    rxBytes: number;
    txBytes: number;
    rxPackets: number;
    txPackets: number;
    rxErrors: number;
    txErrors: number;
    rxDropped: number;
    txDropped: number;
  };
}

interface Output {
  success: boolean;
  stations?: WirelessStation[];
  total?: number;
  error?: {
    message: string;
    code: string;
  };
}

export class GetWirelessStationsTool extends BaseTool<Input, Output> {
  metadata: ToolMetadata = {
    name: 'uisp_get_wireless_stations',
    description: 'Get connected wireless stations for an access point',
    category: 'nms',
  };

  inputSchema = inputSchema;

  protected async run(params: Input): Promise<Output> {
    try {
      const queryParams: any = {};
      
      if (params.includeStatistics) {
        queryParams.withStatistics = true;
      }

      // Get device type first to ensure it's a wireless device
      const device = await nmsClient.get<any>(`/devices/${params.deviceId}`);
      
      // Check if device supports wireless stations
      const wirelessTypes = ['airmax', 'aircube', 'wave', 'ltu'];
      if (!wirelessTypes.includes(device.type?.toLowerCase())) {
        return {
          success: false,
          error: {
            message: 'Device does not support wireless stations',
            code: 'DEVICE_NOT_WIRELESS',
          },
        };
      }

      // Get stations based on device type
      let endpoint = `/devices/${params.deviceId}/stations`;
      if (device.type === 'airmax') {
        endpoint = `/devices/airmaxes/${params.deviceId}/stations`;
      } else if (device.type === 'aircube') {
        endpoint = `/devices/aircubes/${params.deviceId}/stations`;
      }

      const stations = await nmsClient.get<WirelessStation[]>(endpoint, queryParams);

      return {
        success: true,
        stations,
        total: stations.length,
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
          message: error.message || 'Failed to get wireless stations',
          code: error.code || 'GET_STATIONS_ERROR',
        },
      };
    }
  }
}