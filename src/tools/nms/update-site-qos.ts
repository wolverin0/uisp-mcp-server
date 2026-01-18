import { z } from 'zod';
import { BaseTool, ToolMetadata } from '../base-tool';
import { nmsClient } from '../../utils/api-client';

const inputSchema = z.object({
  siteId: z.string(),
  enabled: z.boolean().optional(),
  mode: z.enum(['simple', 'advanced', 'custom']).optional(),
  totalBandwidth: z.object({
    download: z.number().positive(),
    upload: z.number().positive(),
  }).optional(),
  guaranteedBandwidth: z.object({
    download: z.number().min(0),
    upload: z.number().min(0),
  }).optional(),
  burstable: z.boolean().optional(),
  burstLimit: z.object({
    download: z.number().positive(),
    upload: z.number().positive(),
    duration: z.number().positive(),
  }).optional(),
  rules: z.array(z.object({
    name: z.string(),
    enabled: z.boolean().default(true),
    priority: z.number().min(1).max(100),
    direction: z.enum(['upload', 'download', 'both']),
    match: z.object({
      protocol: z.string().optional(),
      port: z.union([z.number(), z.string()]).optional(),
      sourceIp: z.string().optional(),
      destinationIp: z.string().optional(),
      dscp: z.number().optional(),
      application: z.string().optional(),
    }),
    action: z.object({
      type: z.enum(['shape', 'police', 'priority', 'drop']),
      bandwidth: z.number().optional(),
      burstSize: z.number().optional(),
      queue: z.string().optional(),
      mark: z.number().optional(),
    }),
  })).optional(),
  applyToAllDevices: z.boolean().default(true),
});

type Input = z.infer<typeof inputSchema>;

interface QoSUpdateResult {
  siteId: string;
  siteName: string;
  changes: {
    field: string;
    oldValue: any;
    newValue: any;
  }[];
  appliedTo: {
    devices: number;
    endpoints: number;
  };
  status: 'success' | 'partial' | 'failed';
  errors?: string[];
  warnings?: string[];
  timestamp: string;
}

interface Output {
  success: boolean;
  result?: QoSUpdateResult;
  message?: string;
  error?: {
    message: string;
    code: string;
  };
}

export class UpdateSiteQoSTool extends BaseTool<Input, Output> {
  metadata: ToolMetadata = {
    name: 'uisp_update_site_qos',
    description: 'Update QoS (Quality of Service) configuration for a site',
    category: 'nms',
  };

  inputSchema = inputSchema;

  protected async run(params: Input): Promise<Output> {
    try {
      // Get current site and QoS config
      const site = await nmsClient.get<any>(`/sites/${params.siteId}`);
      const currentQoS = await nmsClient.get<any>(`/sites/${params.siteId}/qos`);

      // Track changes
      const changes: Array<{ field: string; oldValue: any; newValue: any }> = [];

      // Build update payload
      const updateData: any = {};

      if (params.enabled !== undefined && params.enabled !== currentQoS.enabled) {
        updateData.enabled = params.enabled;
        changes.push({ field: 'enabled', oldValue: currentQoS.enabled, newValue: params.enabled });
      }

      if (params.mode && params.mode !== currentQoS.mode) {
        updateData.mode = params.mode;
        changes.push({ field: 'mode', oldValue: currentQoS.mode, newValue: params.mode });
      }

      if (params.totalBandwidth) {
        updateData.totalDownload = params.totalBandwidth.download;
        updateData.totalUpload = params.totalBandwidth.upload;
        if (params.totalBandwidth.download !== currentQoS.totalDownload) {
          changes.push({ 
            field: 'totalBandwidth.download', 
            oldValue: currentQoS.totalDownload, 
            newValue: params.totalBandwidth.download 
          });
        }
        if (params.totalBandwidth.upload !== currentQoS.totalUpload) {
          changes.push({ 
            field: 'totalBandwidth.upload', 
            oldValue: currentQoS.totalUpload, 
            newValue: params.totalBandwidth.upload 
          });
        }
      }

      if (params.guaranteedBandwidth) {
        updateData.guaranteedDownload = params.guaranteedBandwidth.download;
        updateData.guaranteedUpload = params.guaranteedBandwidth.upload;
      }

      if (params.burstable !== undefined) {
        updateData.burstable = params.burstable;
      }

      if (params.burstLimit) {
        updateData.burstLimit = params.burstLimit;
      }

      if (changes.length === 0 && !params.rules) {
        return {
          success: true,
          message: 'No changes to apply',
        };
      }

      // Apply QoS configuration
      const response = await nmsClient.put<any>(
        `/sites/${params.siteId}/qos`,
        updateData
      );

      // Update rules if provided
      if (params.rules) {
        await nmsClient.put(
          `/sites/${params.siteId}/qos/rules`,
          { rules: params.rules }
        );
        changes.push({ 
          field: 'rules', 
          oldValue: `${currentQoS.rules?.length || 0} rules`, 
          newValue: `${params.rules.length} rules` 
        });
      }

      // Apply to devices if requested
      let appliedDevices = 0;
      let appliedEndpoints = 0;
      let errors: string[] = [];

      if (params.applyToAllDevices) {
        try {
          const applyResult = await nmsClient.post(
            `/sites/${params.siteId}/qos/apply`,
            { scope: 'all' }
          );
          appliedDevices = applyResult.devices || 0;
          appliedEndpoints = applyResult.endpoints || 0;
        } catch (error: any) {
          errors.push(`Failed to apply to all devices: ${error.message}`);
        }
      }

      const result: QoSUpdateResult = {
        siteId: params.siteId,
        siteName: site.name,
        changes,
        appliedTo: {
          devices: appliedDevices,
          endpoints: appliedEndpoints,
        },
        status: errors.length === 0 ? 'success' : 'partial',
        errors: errors.length > 0 ? errors : undefined,
        warnings: response.warnings,
        timestamp: new Date().toISOString(),
      };

      return {
        success: true,
        result,
        message: `QoS configuration updated successfully for site ${site.name}`,
      };
    } catch (error: any) {
      if (error.code === 'NMS_404') {
        return {
          success: false,
          error: {
            message: `Site with ID ${params.siteId} not found`,
            code: 'SITE_NOT_FOUND',
          },
        };
      }

      if (error.code === 'NMS_400') {
        return {
          success: false,
          error: {
            message: 'Invalid QoS configuration parameters',
            code: 'INVALID_QOS_CONFIG',
          },
        };
      }

      return {
        success: false,
        error: {
          message: error.message || 'Failed to update site QoS configuration',
          code: error.code || 'UPDATE_QOS_ERROR',
        },
      };
    }
  }
}