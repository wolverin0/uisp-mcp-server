import { z } from 'zod';
import { BaseTool, ToolMetadata } from '../base-tool';
import { nmsClient } from '../../utils/api-client';

const inputSchema = z.object({
  deviceId: z.string(),
  active: z.boolean().optional(), // Filter active/inactive leases
  search: z.string().optional(), // Search by MAC, IP, or hostname
});

type Input = z.infer<typeof inputSchema>;

interface DHCPLease {
  id: string;
  mac: string;
  ip: string;
  hostname?: string;
  clientId?: string;
  interface: string;
  startTime: string;
  endTime: string;
  type: 'static' | 'dynamic';
  state: 'active' | 'expired' | 'reserved';
  vendor?: string;
  remainingTime: number; // seconds
}

interface Output {
  success: boolean;
  leases?: DHCPLease[];
  total?: number;
  error?: {
    message: string;
    code: string;
  };
}

export class GetDHCPLeasesTool extends BaseTool<Input, Output> {
  metadata: ToolMetadata = {
    name: 'uisp_get_dhcp_leases',
    description: 'Get DHCP lease information from a device',
    category: 'nms',
  };

  inputSchema = inputSchema;

  protected async run(params: Input): Promise<Output> {
    try {
      const queryParams: any = {};

      if (params.active !== undefined) {
        queryParams.active = params.active;
      }
      if (params.search) {
        queryParams.search = params.search;
      }

      // Check if device supports DHCP server
      const device = await nmsClient.get<any>(`/devices/${params.deviceId}`);
      
      if (!device.dhcpServerEnabled) {
        return {
          success: false,
          error: {
            message: 'Device does not have DHCP server enabled',
            code: 'DHCP_NOT_ENABLED',
          },
        };
      }

      // Get DHCP leases - No pagination supported
      const leases = await nmsClient.get<DHCPLease[]>(`/devices/${params.deviceId}/dhcp-leases`, queryParams);

      return {
        success: true,
        leases,
        total: leases.length,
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
          message: error.message || 'Failed to get DHCP leases',
          code: error.code || 'GET_DHCP_LEASES_ERROR',
        },
      };
    }
  }
}