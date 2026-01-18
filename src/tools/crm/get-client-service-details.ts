import { z } from 'zod';
import { BaseTool, ToolMetadata } from '../base-tool';
import { crmClient } from '../../utils/api-client';

const inputSchema = z.object({
  serviceId: z.string(),
  includeUsage: z.boolean().default(true),
  includeHistory: z.boolean().default(false),
});

type Input = z.infer<typeof inputSchema>;

interface ServiceDetails {
  id: string;
  clientId: string;
  clientName: string;
  servicePlanId: string;
  servicePlanName: string;
  status: 'active' | 'suspended' | 'terminated' | 'quoted';
  activationDate?: string;
  suspensionDate?: string;
  terminationDate?: string;
  price: number;
  discountAmount?: number;
  discountPercent?: number;
  finalPrice: number;
  billingCycle: 'monthly' | 'quarterly' | 'yearly';
  nextBillingDate?: string;
  configuration: {
    downloadSpeed?: number; // Mbps
    uploadSpeed?: number; // Mbps
    ipAddress?: string;
    macAddress?: string;
    vlan?: number;
    qosProfile?: string;
    customFields?: Record<string, any>;
  };
  usage?: {
    currentMonth: {
      download: number; // GB
      upload: number; // GB
      total: number; // GB
    };
    limit?: number; // GB
    throttleSpeed?: number; // Mbps after limit
  };
  history?: Array<{
    date: string;
    action: string;
    details: string;
    performedBy: string;
  }>;
  notes?: string;
}

interface Output {
  success: boolean;
  service?: ServiceDetails;
  error?: {
    message: string;
    code: string;
  };
}

export class GetClientServiceDetailsTool extends BaseTool<Input, Output> {
  metadata: ToolMetadata = {
    name: 'uisp_get_client_service_details',
    description: 'Get detailed configuration and status of a client service',
    category: 'crm',
  };

  inputSchema = inputSchema;

  protected async run(params: Input): Promise<Output> {
    try {
      // Build include parameters
      const includes = ['servicePlan', 'client'];
      if (params.includeUsage) includes.push('usage');
      if (params.includeHistory) includes.push('history');

      // Get service details
      const service = await crmClient.get<any>(
        `/services/${params.serviceId}?include=${includes.join(',')}`
      );

      // Transform response to our format
      const serviceDetails: ServiceDetails = {
        id: service.id,
        clientId: service.clientId,
        clientName: service.client?.name || 'Unknown',
        servicePlanId: service.servicePlanId,
        servicePlanName: service.servicePlan?.name || 'Unknown',
        status: service.status,
        activationDate: service.activationDate,
        suspensionDate: service.suspensionDate,
        terminationDate: service.terminationDate,
        price: service.price,
        discountAmount: service.discountAmount,
        discountPercent: service.discountPercent,
        finalPrice: service.totalPrice || service.price - (service.discountAmount || 0),
        billingCycle: service.billingCycle || 'monthly',
        nextBillingDate: service.nextBillingDate,
        configuration: {
          downloadSpeed: service.downloadSpeed || service.servicePlan?.downloadSpeed,
          uploadSpeed: service.uploadSpeed || service.servicePlan?.uploadSpeed,
          ipAddress: service.ipAddress,
          macAddress: service.macAddress,
          vlan: service.vlan,
          qosProfile: service.qosProfile,
          customFields: service.customFields,
        },
        notes: service.notes,
      };

      // Add usage if included
      if (params.includeUsage && service.usage) {
        serviceDetails.usage = {
          currentMonth: {
            download: service.usage.download || 0,
            upload: service.usage.upload || 0,
            total: service.usage.total || 0,
          },
          limit: service.usage.limit,
          throttleSpeed: service.usage.throttleSpeed,
        };
      }

      // Add history if included
      if (params.includeHistory && service.history) {
        serviceDetails.history = service.history;
      }

      return {
        success: true,
        service: serviceDetails,
      };
    } catch (error: any) {
      if (error.code === 'CRM_404') {
        return {
          success: false,
          error: {
            message: `Service with ID ${params.serviceId} not found`,
            code: 'SERVICE_NOT_FOUND',
          },
        };
      }

      return {
        success: false,
        error: {
          message: error.message || 'Failed to get service details',
          code: error.code || 'GET_SERVICE_DETAILS_ERROR',
        },
      };
    }
  }
}