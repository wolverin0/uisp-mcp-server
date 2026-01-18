/**
 * uisp_batch_operation - Unified Batch Operations Tool
 *
 * Consolidates: batch_payments, batch_service_changes, batch_client_updates,
 * batch_device_operations
 *
 * Actions:
 * - batch_payments: Create multiple payments
 * - batch_suspend: Suspend multiple services
 * - batch_unsuspend: Unsuspend multiple services
 * - batch_email: Send email to multiple clients
 * - batch_device_restart: Restart multiple devices
 */

import { z } from 'zod';
import { BaseTool, ToolMetadata } from '../base-tool.js';
import { crmClient, nmsClient } from '../../utils/api-client.js';
import { coerceBool } from '../../utils/zodCoerce.js';

const inputSchema = z.object({
  action: z.enum(['batch_payments', 'batch_suspend', 'batch_unsuspend', 'batch_email', 'batch_device_restart'])
    .describe('Batch operation to perform'),

  // Batch payments
  payments: z.preprocess((val) => {
    if (typeof val === 'string') {
      try { return JSON.parse(val); } catch { return []; }
    }
    return val;
  }, z.array(z.object({
    clientId: z.number(),
    amount: z.number(),
    method: z.string().optional(),
    note: z.string().optional(),
  })).optional()).describe('Array of payments to create'),

  // Batch service operations
  serviceIds: z.preprocess((val) => {
    if (typeof val === 'string') {
      try { return JSON.parse(val); } catch { return []; }
    }
    return val;
  }, z.array(z.number()).optional()).describe('Array of service IDs'),
  reason: z.string().optional().describe('Reason for suspend/unsuspend'),

  // Batch email
  clientIds: z.preprocess((val) => {
    if (typeof val === 'string') {
      try { return JSON.parse(val); } catch { return []; }
    }
    return val;
  }, z.array(z.number()).optional()).describe('Array of client IDs'),
  subject: z.string().optional().describe('Email subject'),
  body: z.string().optional().describe('Email body'),
  templateId: z.coerce.number().optional().describe('Email template ID'),

  // Batch device operations
  deviceIds: z.preprocess((val) => {
    if (typeof val === 'string') {
      try { return JSON.parse(val); } catch { return val.split(',').map((s: string) => s.trim()); }
    }
    return val;
  }, z.array(z.string()).optional()).describe('Array of device IDs'),

  // Dry run option
  dryRun: coerceBool.optional().default(false)
    .describe('If true, validate without executing'),

  // Output format
  format: z.enum(['json', 'markdown', 'concise']).default('json'),
});

type Input = z.infer<typeof inputSchema>;

interface BatchResult {
  total: number;
  successful: number;
  failed: number;
  results: Array<{
    id: string | number;
    success: boolean;
    error?: string;
  }>;
}

interface Output {
  success: boolean;
  action: string;
  dryRun: boolean;
  batchResult?: BatchResult;
  error?: {
    message: string;
    code: string;
  };
}

export class BatchOperationTool extends BaseTool<Input, Output> {
  metadata: ToolMetadata = {
    name: 'uisp_batch_operation',
    description: `Batch operations: bulk payments, service changes, emails, device restarts.

ACTIONS:
- batch_payments: Create multiple payments at once
- batch_suspend: Suspend multiple services
- batch_unsuspend: Unsuspend multiple services
- batch_email: Send email to multiple clients
- batch_device_restart: Restart multiple devices

Use dryRun=true to validate without executing.

EXAMPLES:
- Batch payments: { action: "batch_payments", payments: [{ clientId: 1, amount: 100 }, { clientId: 2, amount: 150 }] }
- Batch suspend: { action: "batch_suspend", serviceIds: [1, 2, 3], reason: "Non-payment" }
- Batch email: { action: "batch_email", clientIds: [1, 2, 3], subject: "Notice", body: "..." }
- Dry run: { action: "batch_suspend", serviceIds: [1, 2], dryRun: true }`,
    category: 'utility',
  };

  inputSchema = inputSchema;

  protected async run(params: Input): Promise<Output> {
    try {
      switch (params.action) {
        case 'batch_payments':
          return await this.handleBatchPayments(params);
        case 'batch_suspend':
          return await this.handleBatchSuspend(params);
        case 'batch_unsuspend':
          return await this.handleBatchUnsuspend(params);
        case 'batch_email':
          return await this.handleBatchEmail(params);
        case 'batch_device_restart':
          return await this.handleBatchDeviceRestart(params);
        default:
          throw new Error(`Unknown action: ${params.action}`);
      }
    } catch (error: any) {
      return {
        success: false,
        action: params.action,
        dryRun: params.dryRun || false,
        error: {
          message: error.message || 'Operation failed',
          code: error.code || 'BATCH_ERROR',
        },
      };
    }
  }

  private async handleBatchPayments(params: Input): Promise<Output> {
    if (!params.payments || params.payments.length === 0) {
      throw new Error('payments array is required for batch_payments action');
    }

    const results: BatchResult['results'] = [];

    for (const payment of params.payments) {
      if (params.dryRun) {
        results.push({ id: payment.clientId, success: true });
        continue;
      }

      try {
        await crmClient.post('/payments', {
          clientId: payment.clientId,
          amount: payment.amount,
          method: payment.method || 'cash',
          note: payment.note || 'Batch payment',
          applyToInvoicesAutomatically: true,
        });
        results.push({ id: payment.clientId, success: true });
      } catch (error: any) {
        results.push({ id: payment.clientId, success: false, error: error.message });
      }
    }

    return {
      success: true,
      action: 'batch_payments',
      dryRun: params.dryRun || false,
      batchResult: {
        total: results.length,
        successful: results.filter(r => r.success).length,
        failed: results.filter(r => !r.success).length,
        results,
      },
    };
  }

  private async handleBatchSuspend(params: Input): Promise<Output> {
    if (!params.serviceIds || params.serviceIds.length === 0) {
      throw new Error('serviceIds array is required for batch_suspend action');
    }

    const results: BatchResult['results'] = [];

    for (const serviceId of params.serviceIds) {
      if (params.dryRun) {
        results.push({ id: serviceId, success: true });
        continue;
      }

      try {
        await crmClient.patch(`/clients/services/${serviceId}`, {
          status: 3, // Suspended
          suspendReason: params.reason || 'Batch suspension',
        });
        results.push({ id: serviceId, success: true });
      } catch (error: any) {
        results.push({ id: serviceId, success: false, error: error.message });
      }
    }

    return {
      success: true,
      action: 'batch_suspend',
      dryRun: params.dryRun || false,
      batchResult: {
        total: results.length,
        successful: results.filter(r => r.success).length,
        failed: results.filter(r => !r.success).length,
        results,
      },
    };
  }

  private async handleBatchUnsuspend(params: Input): Promise<Output> {
    if (!params.serviceIds || params.serviceIds.length === 0) {
      throw new Error('serviceIds array is required for batch_unsuspend action');
    }

    const results: BatchResult['results'] = [];

    for (const serviceId of params.serviceIds) {
      if (params.dryRun) {
        results.push({ id: serviceId, success: true });
        continue;
      }

      try {
        await crmClient.patch(`/clients/services/${serviceId}`, {
          status: 1, // Active
        });
        results.push({ id: serviceId, success: true });
      } catch (error: any) {
        results.push({ id: serviceId, success: false, error: error.message });
      }
    }

    return {
      success: true,
      action: 'batch_unsuspend',
      dryRun: params.dryRun || false,
      batchResult: {
        total: results.length,
        successful: results.filter(r => r.success).length,
        failed: results.filter(r => !r.success).length,
        results,
      },
    };
  }

  private async handleBatchEmail(params: Input): Promise<Output> {
    if (!params.clientIds || params.clientIds.length === 0) {
      throw new Error('clientIds array is required for batch_email action');
    }
    if (!params.subject) {
      throw new Error('subject is required for batch_email action');
    }
    if (!params.body && !params.templateId) {
      throw new Error('Either body or templateId is required for batch_email action');
    }

    const results: BatchResult['results'] = [];

    for (const clientId of params.clientIds) {
      if (params.dryRun) {
        results.push({ id: clientId, success: true });
        continue;
      }

      try {
        const payload: any = {
          clientId,
          subject: params.subject,
        };
        if (params.body) payload.body = params.body;
        if (params.templateId) payload.templateId = params.templateId;

        await crmClient.post('/email/enqueue', payload);
        results.push({ id: clientId, success: true });
      } catch (error: any) {
        results.push({ id: clientId, success: false, error: error.message });
      }
    }

    return {
      success: true,
      action: 'batch_email',
      dryRun: params.dryRun || false,
      batchResult: {
        total: results.length,
        successful: results.filter(r => r.success).length,
        failed: results.filter(r => !r.success).length,
        results,
      },
    };
  }

  private async handleBatchDeviceRestart(params: Input): Promise<Output> {
    if (!params.deviceIds || params.deviceIds.length === 0) {
      throw new Error('deviceIds array is required for batch_device_restart action');
    }

    const results: BatchResult['results'] = [];

    for (const deviceId of params.deviceIds) {
      if (params.dryRun) {
        results.push({ id: deviceId, success: true });
        continue;
      }

      try {
        await nmsClient.post(`/devices/${deviceId}/restart`, {});
        results.push({ id: deviceId, success: true });
      } catch (error: any) {
        results.push({ id: deviceId, success: false, error: error.message });
      }
    }

    return {
      success: true,
      action: 'batch_device_restart',
      dryRun: params.dryRun || false,
      batchResult: {
        total: results.length,
        successful: results.filter(r => r.success).length,
        failed: results.filter(r => !r.success).length,
        results,
      },
    };
  }
}
