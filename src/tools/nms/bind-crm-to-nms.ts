import { z } from 'zod';
import { BaseTool, ToolMetadata } from '../base-tool';
import { crmClient, nmsClient } from '../../utils/api-client';

const inputSchema = z.object({
  crmServiceId: z.string(),
  nmsSiteId: z.string(),
  autoConfigureQoS: z.boolean().default(true),
  syncBandwidth: z.boolean().default(true),
  createEndpoint: z.boolean().default(true),
  endpointDetails: z.object({
    name: z.string().optional(),
    ipAddress: z.string().optional(),
    macAddress: z.string().optional(),
    vlan: z.number().optional(),
  }).optional(),
});

type Input = z.infer<typeof inputSchema>;

interface BindingResult {
  id: string;
  crmService: {
    id: string;
    clientName: string;
    servicePlanName: string;
    downloadSpeed: number; // Mbps
    uploadSpeed: number; // Mbps
    status: string;
  };
  nmsSite: {
    id: string;
    name: string;
    type: string;
    deviceCount: number;
  };
  endpoint?: {
    id: string;
    name: string;
    ipAddress?: string;
    macAddress?: string;
    status: string;
  };
  qosConfiguration?: {
    enabled: boolean;
    downloadLimit: number; // Mbps
    uploadLimit: number; // Mbps
    guaranteedDownload: number; // Mbps
    guaranteedUpload: number; // Mbps
  };
  syncStatus: {
    bandwidth: boolean;
    qos: boolean;
    endpoint: boolean;
  };
  createdAt: string;
}

interface Output {
  success: boolean;
  binding?: BindingResult;
  message?: string;
  error?: {
    message: string;
    code: string;
  };
}

export class BindCrmToNmsTool extends BaseTool<Input, Output> {
  metadata: ToolMetadata = {
    name: 'uisp_bind_crm_to_nms',
    description: 'Link a CRM service to an NMS site for unified management',
    category: 'nms',
  };

  inputSchema = inputSchema;

  protected async run(params: Input): Promise<Output> {
    try {
      // Get CRM service details
      const crmService = await crmClient.get<any>(
        `/services/${params.crmServiceId}?include=servicePlan,client`
      );

      if (!crmService) {
        return {
          success: false,
          error: {
            message: `CRM service with ID ${params.crmServiceId} not found`,
            code: 'CRM_SERVICE_NOT_FOUND',
          },
        };
      }

      // Get NMS site details
      const nmsSite = await nmsClient.get<any>(`/sites/${params.nmsSiteId}`);

      if (!nmsSite) {
        return {
          success: false,
          error: {
            message: `NMS site with ID ${params.nmsSiteId} not found`,
            code: 'NMS_SITE_NOT_FOUND',
          },
        };
      }

      // Create binding
      const bindingData = {
        crmServiceId: params.crmServiceId,
        nmsSiteId: params.nmsSiteId,
        metadata: {
          clientName: crmService.client?.name,
          servicePlanName: crmService.servicePlan?.name,
          downloadSpeed: crmService.downloadSpeed || crmService.servicePlan?.downloadSpeed,
          uploadSpeed: crmService.uploadSpeed || crmService.servicePlan?.uploadSpeed,
        },
      };

      const binding = await nmsClient.post<any>('/bindings', bindingData);

      const result: BindingResult = {
        id: binding.id,
        crmService: {
          id: crmService.id,
          clientName: crmService.client?.name || 'Unknown',
          servicePlanName: crmService.servicePlan?.name || 'Unknown',
          downloadSpeed: bindingData.metadata.downloadSpeed || 0,
          uploadSpeed: bindingData.metadata.uploadSpeed || 0,
          status: crmService.status,
        },
        nmsSite: {
          id: nmsSite.id,
          name: nmsSite.name,
          type: nmsSite.type,
          deviceCount: nmsSite.devices?.length || 0,
        },
        syncStatus: {
          bandwidth: false,
          qos: false,
          endpoint: false,
        },
        createdAt: new Date().toISOString(),
      };

      // Create endpoint if requested
      if (params.createEndpoint) {
        try {
          const endpointData = {
            siteId: params.nmsSiteId,
            name: params.endpointDetails?.name || `${crmService.client?.name} - Endpoint`,
            type: 'customer',
            ipAddress: params.endpointDetails?.ipAddress || crmService.ipAddress,
            macAddress: params.endpointDetails?.macAddress || crmService.macAddress,
            vlan: params.endpointDetails?.vlan || crmService.vlan,
            crmServiceId: params.crmServiceId,
          };

          const endpoint = await nmsClient.post<any>(
            `/sites/${params.nmsSiteId}/endpoints`,
            endpointData
          );

          result.endpoint = {
            id: endpoint.id,
            name: endpoint.name,
            ipAddress: endpoint.ipAddress,
            macAddress: endpoint.macAddress,
            status: endpoint.status || 'active',
          };
          result.syncStatus.endpoint = true;
        } catch (error: any) {
          // Don't fail the whole operation if endpoint creation fails
          console.error('Failed to create endpoint:', error);
        }
      }

      // Configure QoS if requested
      if (params.autoConfigureQoS && bindingData.metadata.downloadSpeed && bindingData.metadata.uploadSpeed) {
        try {
          const qosData = {
            enabled: true,
            rules: [{
              name: `${crmService.client?.name} - Service Limit`,
              enabled: true,
              priority: 10,
              direction: 'both',
              match: {
                destinationIp: params.endpointDetails?.ipAddress || crmService.ipAddress,
              },
              action: {
                type: 'shape',
                bandwidth: Math.max(bindingData.metadata.downloadSpeed, bindingData.metadata.uploadSpeed),
              },
            }],
          };

          await nmsClient.put(`/sites/${params.nmsSiteId}/qos`, qosData);

          result.qosConfiguration = {
            enabled: true,
            downloadLimit: bindingData.metadata.downloadSpeed,
            uploadLimit: bindingData.metadata.uploadSpeed,
            guaranteedDownload: bindingData.metadata.downloadSpeed * 0.8, // 80% guaranteed
            guaranteedUpload: bindingData.metadata.uploadSpeed * 0.8,
          };
          result.syncStatus.qos = true;
        } catch (error: any) {
          console.error('Failed to configure QoS:', error);
        }
      }

      // Sync bandwidth if requested
      if (params.syncBandwidth) {
        try {
          await nmsClient.post(`/bindings/${binding.id}/sync`, {
            syncBandwidth: true,
          });
          result.syncStatus.bandwidth = true;
        } catch (error: any) {
          console.error('Failed to sync bandwidth:', error);
        }
      }

      return {
        success: true,
        binding: result,
        message: `Successfully linked CRM service ${crmService.client?.name} to NMS site ${nmsSite.name}`,
      };
    } catch (error: any) {
      if (error.code === 'NMS_409') {
        return {
          success: false,
          error: {
            message: 'This CRM service is already linked to an NMS site',
            code: 'ALREADY_LINKED',
          },
        };
      }

      return {
        success: false,
        error: {
          message: error.message || 'Failed to bind CRM service to NMS site',
          code: error.code || 'BINDING_ERROR',
        },
      };
    }
  }
}