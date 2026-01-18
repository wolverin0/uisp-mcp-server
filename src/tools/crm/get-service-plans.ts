import { z } from 'zod';
import { BaseTool, ToolMetadata } from '../base-tool';
import { crmClient } from '../../utils/api-client';
import { ServicePlan } from '../../types';

const inputSchema = z.object({
  organizationId: z.number().optional(),
  isActive: z.boolean().default(true),
});

type Input = z.infer<typeof inputSchema>;

interface ExtendedServicePlan extends ServicePlan {
  organizationId: number;
  isActive: boolean;
  tax?: {
    id: number;
    name: string;
    rate: number;
  };
}

interface Output {
  success: boolean;
  servicePlans?: ExtendedServicePlan[];
  total?: number;
  error?: {
    message: string;
    code: string;
  };
}

export class GetServicePlansTool extends BaseTool<Input, Output> {
  metadata: ToolMetadata = {
    name: 'uisp_get_service_plans',
    description: 'Get all available service plans',
    category: 'crm',
  };

  inputSchema = inputSchema;

  protected async run(params: Input): Promise<Output> {
    try {
      const queryParams: any = {};
      
      if (params.organizationId) {
        queryParams.organizationId = params.organizationId;
      }

      // Get service plans
      const plans = await crmClient.get<ExtendedServicePlan[]>('/service-plans', queryParams);

      // Filter by active status
      const filteredPlans = params.isActive 
        ? plans.filter(plan => plan.isActive)
        : plans;

      return {
        success: true,
        servicePlans: filteredPlans,
        total: filteredPlans.length,
      };
    } catch (error: any) {
      return {
        success: false,
        error: {
          message: error.message || 'Failed to get service plans',
          code: error.code || 'GET_SERVICE_PLANS_ERROR',
        },
      };
    }
  }
}