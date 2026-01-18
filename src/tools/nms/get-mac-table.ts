import { z } from 'zod';
import { BaseTool, ToolMetadata } from '../base-tool';
import { nmsClient } from '../../utils/api-client';

const inputSchema = z.object({
  deviceId: z.string(),
  search: z.string().optional(), // Search by MAC, IP, or hostname
  vlan: z.number().optional(), // Filter by VLAN
  interface: z.string().optional(), // Filter by interface
  type: z.enum(['all', 'dynamic', 'static']).default('all'),
});

type Input = z.infer<typeof inputSchema>;

interface MacEntry {
  macAddress: string;
  vlan?: number;
  interface: string;
  type: 'dynamic' | 'static';
  age?: number; // seconds
  ipAddress?: string;
  hostname?: string;
  vendor?: string; // MAC vendor lookup
  firstSeen?: string;
  lastSeen: string;
  clientInfo?: {
    id: string;
    name: string;
    serviceId?: string;
  };
}

interface MacTableStatistics {
  totalEntries: number;
  dynamicEntries: number;
  staticEntries: number;
  byInterface: Record<string, number>;
  byVlan: Record<number, number>;
  uniqueDevices: number;
  oldestEntry?: string;
  newestEntry?: string;
}

interface Output {
  success: boolean;
  entries?: MacEntry[];
  statistics?: MacTableStatistics;
  total?: number;
  error?: {
    message: string;
    code: string;
  };
}

export class GetMacTableTool extends BaseTool<Input, Output> {
  metadata: ToolMetadata = {
    name: 'uisp_get_mac_table',
    description: 'Get MAC address table from a network device',
    category: 'nms',
  };

  inputSchema = inputSchema;

  protected async run(params: Input): Promise<Output> {
    try {
      // Build query parameters
      const queryParams: any = {};

      if (params.search) {
        queryParams.search = params.search;
      }
      if (params.vlan !== undefined) {
        queryParams.vlan = params.vlan;
      }
      if (params.interface) {
        queryParams.interface = params.interface;
      }
      if (params.type !== 'all') {
        queryParams.type = params.type;
      }

      // Get MAC table - No pagination supported
      const entries = await nmsClient.get<MacEntry[]>(`/devices/${params.deviceId}/mac-table`, queryParams);

      // Calculate statistics
      const statistics: MacTableStatistics = {
        totalEntries: entries.length,
        dynamicEntries: 0,
        staticEntries: 0,
        byInterface: {},
        byVlan: {},
        uniqueDevices: new Set(entries.map(e => e.macAddress)).size,
      };

      let oldestDate: Date | null = null;
      let newestDate: Date | null = null;

      entries.forEach(entry => {
        // Count by type
        if (entry.type === 'dynamic') {
          statistics.dynamicEntries++;
        } else {
          statistics.staticEntries++;
        }

        // Count by interface
        statistics.byInterface[entry.interface] = 
          (statistics.byInterface[entry.interface] || 0) + 1;

        // Count by VLAN
        if (entry.vlan !== undefined) {
          statistics.byVlan[entry.vlan] = 
            (statistics.byVlan[entry.vlan] || 0) + 1;
        }

        // Track oldest/newest
        if (entry.firstSeen) {
          const date = new Date(entry.firstSeen);
          if (!oldestDate || date < oldestDate) {
            oldestDate = date;
            statistics.oldestEntry = entry.firstSeen;
          }
        }
        if (entry.lastSeen) {
          const date = new Date(entry.lastSeen);
          if (!newestDate || date > newestDate) {
            newestDate = date;
            statistics.newestEntry = entry.lastSeen;
          }
        }
      });

      return {
        success: true,
        entries,
        statistics,
        total: entries.length,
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

      if (error.code === 'NMS_501') {
        return {
          success: false,
          error: {
            message: 'MAC table not supported on this device type',
            code: 'NOT_SUPPORTED',
          },
        };
      }

      return {
        success: false,
        error: {
          message: error.message || 'Failed to get MAC table',
          code: error.code || 'GET_MAC_TABLE_ERROR',
        },
      };
    }
  }
}