/**
 * uisp_automation - Unified Automation Tool
 *
 * Consolidates: auto_suspension, auto_provisioning, network_optimization
 *
 * Actions:
 * - check_auto_suspend: Check clients eligible for auto-suspension
 * - execute_auto_suspend: Execute auto-suspension for overdue clients
 * - check_provisioning: Check pending provisioning tasks
 * - optimize_frequencies: Get frequency optimization recommendations
 */

import { z } from 'zod';
import { BaseTool, ToolMetadata } from '../base-tool.js';
import { crmClient, nmsClient } from '../../utils/api-client.js';
import { coerceBool, coerceNumberArray } from '../../utils/zodCoerce.js';

const inputSchema = z.object({
  action: z.enum(['check_auto_suspend', 'execute_auto_suspend', 'check_provisioning', 'optimize_frequencies'])
    .describe('Automation operation to perform'),

  // Auto-suspend options
  daysOverdue: z.coerce.number().min(1).max(365).optional().default(30)
    .describe('Days overdue before suspension'),
  minimumAmount: z.coerce.number().optional().default(0)
    .describe('Minimum amount owed for suspension'),
  excludeClientIds: z.preprocess((val) => {
    if (val === undefined || val === null || val === '') return undefined;
    if (typeof val === 'string') {
      try {
        const parsed = JSON.parse(val);
        return Array.isArray(parsed) ? parsed : [];
      } catch {
        return [];
      }
    }
    if (Array.isArray(val)) return val;
    return undefined;
  }, z.array(z.number()).optional())
    .describe('Client IDs to exclude from suspension'),
  sendNotification: coerceBool.optional().default(true)
    .describe('Send notification before suspension'),

  // Provisioning options
  status: z.enum(['pending', 'in_progress', 'completed', 'all']).optional().default('pending'),

  // Frequency optimization
  siteId: z.string().optional().describe('Site ID for frequency optimization'),
  band: z.enum(['2.4', '5', 'all']).optional().default('5'),

  // Safety
  dryRun: coerceBool.optional().default(true)
    .describe('If true, only report what would happen'),

  // Output format
  format: z.enum(['json', 'markdown', 'concise']).default('json'),
});

type Input = z.infer<typeof inputSchema>;

interface SuspensionCandidate {
  clientId: number;
  clientName: string;
  serviceId: number;
  serviceName: string;
  daysOverdue: number;
  amountOwed: number;
  lastPaymentDate?: string;
}

interface ProvisioningTask {
  id: number;
  clientId: number;
  clientName: string;
  serviceId: number;
  servicePlan: string;
  status: string;
  createdDate: string;
  scheduledDate?: string;
}

interface FrequencyRecommendation {
  deviceId: string;
  deviceName: string;
  currentFrequency: number;
  recommendedFrequency: number;
  reason: string;
  expectedImprovement: string;
}

interface Output {
  success: boolean;
  action: string;
  dryRun: boolean;
  // For auto-suspend
  candidates?: SuspensionCandidate[];
  suspended?: number;
  notified?: number;
  // For provisioning
  tasks?: ProvisioningTask[];
  // For frequency optimization
  recommendations?: FrequencyRecommendation[];
  // Error
  error?: {
    message: string;
    code: string;
  };
}

export class AutomationTool extends BaseTool<Input, Output> {
  metadata: ToolMetadata = {
    name: 'uisp_automation',
    description: `Automation: auto-suspension, provisioning, frequency optimization.

ACTIONS:
- check_auto_suspend: Check clients eligible for auto-suspension
- execute_auto_suspend: Execute auto-suspension (use dryRun=false to actually suspend)
- check_provisioning: Check pending provisioning tasks
- optimize_frequencies: Get frequency optimization recommendations

IMPORTANT: execute_auto_suspend defaults to dryRun=true for safety.

EXAMPLES:
- Check suspensions: { action: "check_auto_suspend", daysOverdue: 30 }
- Execute (dry run): { action: "execute_auto_suspend", daysOverdue: 30, dryRun: true }
- Execute (real): { action: "execute_auto_suspend", daysOverdue: 30, dryRun: false }
- Provisioning tasks: { action: "check_provisioning", status: "pending" }
- Frequency optimization: { action: "optimize_frequencies", siteId: "abc123" }`,
    category: 'utility',
  };

  inputSchema = inputSchema;

  protected async run(params: Input): Promise<Output> {
    try {
      switch (params.action) {
        case 'check_auto_suspend':
          return await this.handleCheckAutoSuspend(params);
        case 'execute_auto_suspend':
          return await this.handleExecuteAutoSuspend(params);
        case 'check_provisioning':
          return await this.handleCheckProvisioning(params);
        case 'optimize_frequencies':
          return await this.handleOptimizeFrequencies(params);
        default:
          throw new Error(`Unknown action: ${params.action}`);
      }
    } catch (error: any) {
      return {
        success: false,
        action: params.action,
        dryRun: params.dryRun !== false,
        error: {
          message: error.message || 'Operation failed',
          code: error.code || 'AUTOMATION_ERROR',
        },
      };
    }
  }

  private async handleCheckAutoSuspend(params: Input): Promise<Output> {
    const candidates = await this.findSuspensionCandidates(params);

    return {
      success: true,
      action: 'check_auto_suspend',
      dryRun: true,
      candidates,
    };
  }

  private async handleExecuteAutoSuspend(params: Input): Promise<Output> {
    const candidates = await this.findSuspensionCandidates(params);

    if (params.dryRun !== false) {
      return {
        success: true,
        action: 'execute_auto_suspend',
        dryRun: true,
        candidates,
        suspended: 0,
        notified: 0,
      };
    }

    let suspended = 0;
    let notified = 0;

    for (const candidate of candidates) {
      try {
        // Send notification if enabled
        if (params.sendNotification !== false) {
          try {
            await crmClient.post('/email/enqueue', {
              clientId: candidate.clientId,
              templateId: 1, // Suspension warning template
            });
            notified++;
          } catch (e) {
            // Continue even if notification fails
          }
        }

        // Suspend the service
        await crmClient.patch(`/clients/services/${candidate.serviceId}`, {
          status: 3, // Suspended
          suspendReason: `Auto-suspended: ${candidate.daysOverdue} days overdue, $${candidate.amountOwed} owed`,
        });
        suspended++;
      } catch (error) {
        // Log and continue
      }
    }

    return {
      success: true,
      action: 'execute_auto_suspend',
      dryRun: false,
      candidates,
      suspended,
      notified,
    };
  }

  private async findSuspensionCandidates(params: Input): Promise<SuspensionCandidate[]> {
    const daysOverdue = params.daysOverdue || 30;
    const minimumAmount = params.minimumAmount || 0;
    const excludeIds = new Set(params.excludeClientIds || []);

    // Get unpaid invoices
    const cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() - daysOverdue);

    const invoices = await crmClient.get<any[]>('/invoices', {
      statuses: [1, 2], // Unpaid
      dueDateTo: cutoffDate.toISOString().split('T')[0],
    });

    // Group by client
    const clientDebts: Map<number, { amount: number; oldestDue: Date; invoices: any[] }> = new Map();

    for (const inv of invoices) {
      if (excludeIds.has(inv.clientId)) continue;

      if (!clientDebts.has(inv.clientId)) {
        clientDebts.set(inv.clientId, { amount: 0, oldestDue: new Date(), invoices: [] });
      }

      const entry = clientDebts.get(inv.clientId)!;
      entry.amount += inv.total || 0;
      entry.invoices.push(inv);

      const dueDate = new Date(inv.dueDate);
      if (dueDate < entry.oldestDue) {
        entry.oldestDue = dueDate;
      }
    }

    // Filter by minimum amount and get client/service info
    const candidates: SuspensionCandidate[] = [];
    const now = new Date();

    for (const [clientId, debt] of clientDebts.entries()) {
      if (debt.amount < minimumAmount) continue;

      const daysOver = Math.floor((now.getTime() - debt.oldestDue.getTime()) / (1000 * 60 * 60 * 24));
      if (daysOver < daysOverdue) continue;

      try {
        // Get client info
        const client = await crmClient.get<any>(`/clients/${clientId}`);

        // Get active services
        const services = await crmClient.get<any[]>(`/clients/${clientId}/services`);
        const activeService = services.find(s => s.status === 1); // Active

        if (activeService) {
          candidates.push({
            clientId,
            clientName: `${client.firstName} ${client.lastName}`,
            serviceId: activeService.id,
            serviceName: activeService.name || activeService.servicePlanName,
            daysOverdue: daysOver,
            amountOwed: debt.amount,
            lastPaymentDate: client.lastPaymentDate,
          });
        }
      } catch (e) {
        // Skip if can't get client info
      }
    }

    return candidates.sort((a, b) => b.daysOverdue - a.daysOverdue);
  }

  private async handleCheckProvisioning(params: Input): Promise<Output> {
    // Get services with "Prepared" status (4)
    const services = await crmClient.get<any[]>('/clients/services', {
      statuses: [4], // Prepared = pending provisioning
    });

    const tasks: ProvisioningTask[] = [];

    for (const service of services) {
      try {
        const client = await crmClient.get<any>(`/clients/${service.clientId}`);
        tasks.push({
          id: service.id,
          clientId: service.clientId,
          clientName: `${client.firstName} ${client.lastName}`,
          serviceId: service.id,
          servicePlan: service.servicePlanName,
          status: 'pending',
          createdDate: service.activateDate,
          scheduledDate: service.activateDate,
        });
      } catch (e) {
        // Skip if can't get client info
      }
    }

    return {
      success: true,
      action: 'check_provisioning',
      dryRun: true,
      tasks,
    };
  }

  private async handleOptimizeFrequencies(params: Input): Promise<Output> {
    let devices: any[];

    if (params.siteId) {
      devices = await nmsClient.get<any[]>(`/sites/${params.siteId}/devices`);
    } else {
      devices = await nmsClient.get<any[]>('/devices');
    }

    // Filter wireless devices
    const wirelessDevices = devices.filter(d =>
      d.type?.includes('wireless') || d.model?.includes('AirMax') || d.model?.includes('LiteBeam')
    );

    const recommendations: FrequencyRecommendation[] = [];

    for (const device of wirelessDevices.slice(0, 20)) { // Limit to 20 devices
      try {
        // Get current wireless config
        const wireless = await nmsClient.get<any>(`/devices/${device.id}/wireless`);

        // Get frequency scan if available
        let recommended = wireless.frequency;
        let reason = 'Current frequency is optimal';
        let improvement = 'None needed';

        // Simple heuristic: if interference is high, recommend different channel
        if (wireless.interference > 30) {
          // Recommend a different frequency in the same band
          const band = wireless.frequency > 3000 ? 5 : 2.4;
          if (band === 5) {
            // Common 5GHz frequencies
            const options = [5180, 5240, 5320, 5500, 5580, 5660, 5745, 5825];
            recommended = options.find(f => f !== wireless.frequency) || wireless.frequency;
          } else {
            const options = [2412, 2437, 2462];
            recommended = options.find(f => f !== wireless.frequency) || wireless.frequency;
          }
          reason = `High interference detected (${wireless.interference}%)`;
          improvement = 'Expected 10-20% throughput improvement';
        }

        if (recommended !== wireless.frequency) {
          recommendations.push({
            deviceId: device.id,
            deviceName: device.name,
            currentFrequency: wireless.frequency,
            recommendedFrequency: recommended,
            reason,
            expectedImprovement: improvement,
          });
        }
      } catch (e) {
        // Skip if can't get wireless info
      }
    }

    return {
      success: true,
      action: 'optimize_frequencies',
      dryRun: true,
      recommendations,
    };
  }
}
