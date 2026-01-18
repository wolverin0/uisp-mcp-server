import { z } from 'zod';
import { BaseTool, ToolMetadata } from '../base-tool';
import { nmsClient } from '../../utils/api-client';

const inputSchema = z.object({
  deviceId: z.string(),
  includeStatistics: z.boolean().default(true),
  includeVlans: z.boolean().default(true),
});

type Input = z.infer<typeof inputSchema>;

interface InterfaceStatistics {
  rxBytes: number;
  txBytes: number;
  rxPackets: number;
  txPackets: number;
  rxErrors: number;
  txErrors: number;
  rxDropped: number;
  txDropped: number;
  rxRate: number; // Mbps
  txRate: number; // Mbps
  utilization: number; // percentage
}

interface VlanInfo {
  id: number;
  name?: string;
  tagged: boolean;
  pvid: boolean; // Port VLAN ID (untagged)
}

interface DeviceInterface {
  id: string;
  name: string;
  type: 'ethernet' | 'wireless' | 'vlan' | 'bridge' | 'tunnel' | 'loopback';
  status: 'up' | 'down' | 'unknown';
  enabled: boolean;
  description?: string;
  macAddress?: string;
  mtu: number;
  speed?: number; // Mbps (null for variable speed interfaces)
  duplex?: 'full' | 'half' | 'auto';
  autoneg?: boolean;
  physicalPort?: number;
  connectedTo?: {
    deviceId: string;
    deviceName: string;
    interfaceName: string;
  };
  ipAddresses?: Array<{
    address: string;
    netmask: string;
    type: 'static' | 'dhcp';
  }>;
  vlans?: VlanInfo[];
  poe?: {
    enabled: boolean;
    status: 'delivering' | 'searching' | 'disabled' | 'fault';
    power: number; // Watts
    voltage: number; // Volts
    current: number; // Amps
    class?: number; // PoE class
  };
  sfp?: {
    present: boolean;
    vendor?: string;
    partNumber?: string;
    serialNumber?: string;
    type?: string;
    wavelength?: number; // nm
    temperature?: number; // Celsius
    voltage?: number; // Volts
    txPower?: number; // dBm
    rxPower?: number; // dBm
  };
  statistics?: InterfaceStatistics;
  lastChange?: string; // ISO date
}

interface Output {
  success: boolean;
  interfaces?: DeviceInterface[];
  summary?: {
    total: number;
    up: number;
    down: number;
    byType: Record<string, number>;
    totalRxRate: number; // Mbps
    totalTxRate: number; // Mbps
    errors: number;
  };
  error?: {
    message: string;
    code: string;
  };
}

export class GetDeviceInterfacesTool extends BaseTool<Input, Output> {
  metadata: ToolMetadata = {
    name: 'uisp_get_device_interfaces',
    description: 'Get detailed interface information for a network device',
    category: 'nms',
  };

  inputSchema = inputSchema;

  protected async run(params: Input): Promise<Output> {
    try {
      // Build query parameters
      const queryParams: any = {};
      if (params.includeStatistics) {
        queryParams.withStatistics = true;
      }
      if (params.includeVlans) {
        queryParams.withVlans = true;
      }

      // Get device interfaces
      const interfaces = await nmsClient.get<DeviceInterface[]>(
        `/devices/${params.deviceId}/interfaces`,
        queryParams
      );

      // Calculate summary
      const summary = {
        total: interfaces.length,
        up: interfaces.filter(i => i.status === 'up').length,
        down: interfaces.filter(i => i.status === 'down').length,
        byType: {} as Record<string, number>,
        totalRxRate: 0,
        totalTxRate: 0,
        errors: 0,
      };

      // Process interfaces for summary
      interfaces.forEach(iface => {
        // Count by type
        summary.byType[iface.type] = (summary.byType[iface.type] || 0) + 1;

        // Sum rates and errors if statistics included
        if (iface.statistics) {
          summary.totalRxRate += iface.statistics.rxRate || 0;
          summary.totalTxRate += iface.statistics.txRate || 0;
          summary.errors += (iface.statistics.rxErrors || 0) + (iface.statistics.txErrors || 0);
        }
      });

      return {
        success: true,
        interfaces,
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

      return {
        success: false,
        error: {
          message: error.message || 'Failed to get device interfaces',
          code: error.code || 'GET_INTERFACES_ERROR',
        },
      };
    }
  }
}