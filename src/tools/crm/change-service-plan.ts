import { z } from 'zod';
import { BaseTool, ToolMetadata } from '../base-tool';
import { crmClient } from '../../utils/api-client';

const inputSchema = z.object({
  serviceId: z.string(),
  newServicePlanId: z.string(),
  effectiveDate: z.string().optional(), // ISO date, default immediate
  keepCustomPricing: z.boolean().default(false), // Keep custom discounts
  prorateBilling: z.boolean().default(true),
  reason: z.string().optional(),
  notifyClient: z.boolean().default(true),
});

type Input = z.infer<typeof inputSchema>;

interface ServicePlanChange {
  id: string;
  serviceId: string;
  fromPlan: {
    id: string;
    name: string;
    price: number;
    downloadSpeed: number;
    uploadSpeed: number;
  };
  toPlan: {
    id: string;
    name: string;
    price: number;
    downloadSpeed: number;
    uploadSpeed: number;
  };
  effectiveDate: string;
  status: 'pending' | 'completed' | 'failed';
  priceDifference: number;
  proratedAmount?: number;
  reason?: string;
  createdAt: string;
  completedAt?: string;
}

interface Output {
  success: boolean;
  change?: ServicePlanChange;
  message?: string;
  error?: {
    message: string;
    code: string;
  };
}

export class ChangeServicePlanTool extends BaseTool<Input, Output> {
  metadata: ToolMetadata = {
    name: 'uisp_change_service_plan',
    description: 'Migrate client service to a different plan',
    category: 'crm',
  };

  inputSchema = inputSchema;

  protected async run(params: Input): Promise<Output> {
    try {
      // Get current service details
      const service = await crmClient.get<any>(
        `/services/${params.serviceId}?include=servicePlan`
      );

      // Get new service plan details
      const newPlan = await crmClient.get<any>(`/service-plans/${params.newServicePlanId}`);

      // Validate the change
      if (service.servicePlanId === params.newServicePlanId) {
        return {
          success: false,
          error: {
            message: 'Service is already on the requested plan',
            code: 'SAME_PLAN',
          },
        };
      }

      if (service.status !== 'active') {
        return {
          success: false,
          error: {
            message: `Cannot change plan for ${service.status} service`,
            code: 'SERVICE_NOT_ACTIVE',
          },
        };
      }

      // Prepare change data
      const changeData: any = {
        serviceId: params.serviceId,
        newServicePlanId: params.newServicePlanId,
        effectiveDate: params.effectiveDate || new Date().toISOString(),
        keepCustomPricing: params.keepCustomPricing,
        prorateBilling: params.prorateBilling,
      };

      if (params.reason) {
        changeData.reason = params.reason;
      }

      // Execute plan change
      const response = await crmClient.post<any>(
        `/services/${params.serviceId}/change-plan`,
        changeData
      );

      // Calculate price difference
      const currentPrice = params.keepCustomPricing 
        ? (service.totalPrice || service.price)
        : service.servicePlan.price;
      const newPrice = params.keepCustomPricing
        ? currentPrice // Keep same price
        : newPlan.price;
      const priceDifference = newPrice - currentPrice;

      // Send notification if requested
      if (params.notifyClient) {
        await crmClient.post('/notifications/send', {
          clientId: service.clientId,
          type: 'service_plan_change',
          data: {
            fromPlan: service.servicePlan.name,
            toPlan: newPlan.name,
            effectiveDate: changeData.effectiveDate,
            priceDifference,
          },
        }).catch(() => {
          // Don't fail if notification fails
        });
      }

      const change: ServicePlanChange = {
        id: response.id || `change_${new Date().getTime()}`,
        serviceId: params.serviceId,
        fromPlan: {
          id: service.servicePlanId,
          name: service.servicePlan.name,
          price: service.servicePlan.price,
          downloadSpeed: service.servicePlan.downloadSpeed,
          uploadSpeed: service.servicePlan.uploadSpeed,
        },
        toPlan: {
          id: newPlan.id,
          name: newPlan.name,
          price: newPlan.price,
          downloadSpeed: newPlan.downloadSpeed,
          uploadSpeed: newPlan.uploadSpeed,
        },
        effectiveDate: changeData.effectiveDate,
        status: response.status || 'completed',
        priceDifference,
        proratedAmount: response.proratedAmount,
        reason: params.reason,
        createdAt: new Date().toISOString(),
        completedAt: response.status === 'completed' ? new Date().toISOString() : undefined,
      };

      return {
        success: true,
        change,
        message: `Service plan will be changed from ${change.fromPlan.name} to ${change.toPlan.name} on ${new Date(change.effectiveDate).toLocaleDateString()}`,
      };
    } catch (error: any) {
      if (error.code === 'CRM_404') {
        return {
          success: false,
          error: {
            message: 'Service or service plan not found',
            code: 'NOT_FOUND',
          },
        };
      }

      return {
        success: false,
        error: {
          message: error.message || 'Failed to change service plan',
          code: error.code || 'CHANGE_PLAN_ERROR',
        },
      };
    }
  }
}