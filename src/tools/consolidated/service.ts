/**
 * uisp_service - Unified Service Management Tool
 *
 * Consolidates: get_service_plans, suspend_service, unsuspend_service,
 * change_service_plan, get_client_service_details, get_service_statistics
 *
 * Actions:
 * - get_plans: Get available service plans
 * - get: Get service details
 * - suspend: Suspend a client's service
 * - unsuspend: Reactivate a suspended service
 * - change_plan: Change service plan
 * - get_stats: Get service statistics
 */

import { z } from 'zod';
import { BaseTool, ToolMetadata } from '../base-tool.js';
import { crmClient } from '../../utils/api-client.js';
import { Service, ServicePlan } from '../../types/index.js';
import { coerceBool } from '../../utils/zodCoerce.js';

const inputSchema = z.object({
  action: z.enum(['get_plans', 'get', 'suspend', 'unsuspend', 'change_plan', 'get_stats'])
    .describe('Operation to perform'),

  // Service ID (for get/suspend/unsuspend/change_plan/get_stats)
  serviceId: z.coerce.number().optional()
    .describe('Service ID'),

  // Client ID (alternative to serviceId for some operations)
  clientId: z.coerce.number().optional()
    .describe('Client ID'),

  // For change_plan
  newPlanId: z.coerce.number().optional()
    .describe('New plan ID for change_plan'),

  // For suspend/unsuspend
  reason: z.string().optional().describe('Reason for suspend/unsuspend'),

  // For get_plans
  activeOnly: coerceBool.optional().default(true).describe('Only active plans'),

  // Output format
  format: z.enum(['json', 'markdown', 'concise']).default('json'),
});

type Input = z.infer<typeof inputSchema>;

interface EnrichedServicePlan extends ServicePlan {
  speedDescription?: string;
  priceFormatted?: string;
}

interface Output {
  success: boolean;
  action: string;
  // For get_plans
  plans?: EnrichedServicePlan[];
  // For get
  service?: Service;
  // For suspend/unsuspend/change_plan
  updated?: boolean;
  message?: string;
  // For get_stats
  statistics?: {
    usage?: {
      download: number;
      upload: number;
    };
    period?: string;
  };
  // Error
  error?: {
    message: string;
    code: string;
  };
}

export class ServiceTool extends BaseTool<Input, Output> {
  metadata: ToolMetadata = {
    name: 'uisp_service',
    description: `Service management: get plans, suspend/unsuspend, change plans.

ACTIONS:
- get_plans: Get available service plans
- get: Get service details by serviceId
- suspend: Suspend a service (with reason)
- unsuspend: Reactivate a suspended service
- change_plan: Change to a different plan
- get_stats: Get service usage statistics

SERVICE STATUS CODES:
- 1 = Active, 2 = Ended, 3 = Suspended, 4 = Prepared, 5 = Quoted

EXAMPLES:
- Get plans: { action: "get_plans", activeOnly: true }
- Suspend: { action: "suspend", serviceId: 123, reason: "Non-payment" }
- Unsuspend: { action: "unsuspend", serviceId: 123 }
- Change plan: { action: "change_plan", serviceId: 123, newPlanId: 5 }`,
    category: 'crm',
  };

  inputSchema = inputSchema;

  protected async run(params: Input): Promise<Output> {
    try {
      switch (params.action) {
        case 'get_plans':
          return await this.handleGetPlans(params);
        case 'get':
          return await this.handleGet(params);
        case 'suspend':
          return await this.handleSuspend(params);
        case 'unsuspend':
          return await this.handleUnsuspend(params);
        case 'change_plan':
          return await this.handleChangePlan(params);
        case 'get_stats':
          return await this.handleGetStats(params);
        default:
          throw new Error(`Unknown action: ${params.action}`);
      }
    } catch (error: any) {
      return {
        success: false,
        action: params.action,
        error: {
          message: error.message || 'Operation failed',
          code: error.code || 'SERVICE_ERROR',
        },
      };
    }
  }

  private async handleGetPlans(params: Input): Promise<Output> {
    const queryParams: any = {};

    if (params.activeOnly !== false) {
      queryParams.isActive = true;
    }

    const plans = await crmClient.get<ServicePlan[]>('/service-plans', queryParams);

    // Enrich plans with formatted info
    const enrichedPlans: EnrichedServicePlan[] = plans.map(plan => ({
      ...plan,
      speedDescription: `${plan.downloadSpeed || 0}/${plan.uploadSpeed || 0} Mbps`,
      priceFormatted: plan.price != null ? `$${plan.price.toLocaleString()}` : 'N/A',
    }));

    return {
      success: true,
      action: 'get_plans',
      plans: enrichedPlans,
    };
  }

  private async handleGet(params: Input): Promise<Output> {
    if (!params.serviceId) {
      throw new Error('serviceId is required for get action');
    }

    const service = await crmClient.get<Service>(`/clients/services/${params.serviceId}`);

    return {
      success: true,
      action: 'get',
      service,
    };
  }

  private async handleSuspend(params: Input): Promise<Output> {
    if (!params.serviceId) {
      throw new Error('serviceId is required for suspend action');
    }

    await crmClient.patch(`/clients/services/${params.serviceId}`, {
      status: 3, // Suspended
      suspendedReason: params.reason || 'Suspended via API',
    });

    return {
      success: true,
      action: 'suspend',
      updated: true,
      message: `Service ${params.serviceId} suspended`,
    };
  }

  private async handleUnsuspend(params: Input): Promise<Output> {
    if (!params.serviceId) {
      throw new Error('serviceId is required for unsuspend action');
    }

    await crmClient.patch(`/clients/services/${params.serviceId}`, {
      status: 1, // Active
      suspendedReason: null,
    });

    return {
      success: true,
      action: 'unsuspend',
      updated: true,
      message: `Service ${params.serviceId} reactivated`,
    };
  }

  private async handleChangePlan(params: Input): Promise<Output> {
    if (!params.serviceId) {
      throw new Error('serviceId is required for change_plan action');
    }
    if (!params.newPlanId) {
      throw new Error('newPlanId is required for change_plan action');
    }

    await crmClient.patch(`/clients/services/${params.serviceId}`, {
      servicePlanId: params.newPlanId,
    });

    return {
      success: true,
      action: 'change_plan',
      updated: true,
      message: `Service ${params.serviceId} plan changed to ${params.newPlanId}`,
    };
  }

  private async handleGetStats(params: Input): Promise<Output> {
    if (!params.serviceId) {
      throw new Error('serviceId is required for get_stats action');
    }

    const stats = await crmClient.get<any>(`/clients/services/${params.serviceId}/data-usage`);

    return {
      success: true,
      action: 'get_stats',
      statistics: {
        usage: {
          download: stats.download || 0,
          upload: stats.upload || 0,
        },
        period: stats.period || 'current_month',
      },
    };
  }
}
