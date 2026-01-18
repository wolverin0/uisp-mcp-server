/**
 * uisp_analytics - Unified Analytics Tool
 *
 * Consolidates: revenue_analytics, network_performance_report, client_usage_analytics
 *
 * Actions:
 * - revenue: Get revenue statistics and trends
 * - network_performance: Get network performance metrics
 * - client_usage: Get client usage statistics
 * - invoice_aging: Get invoice aging report
 */

import { z } from 'zod';
import { BaseTool, ToolMetadata } from '../base-tool.js';
import { crmClient, nmsClient } from '../../utils/api-client.js';

const inputSchema = z.object({
  action: z.enum(['revenue', 'network_performance', 'client_usage', 'invoice_aging'])
    .describe('Analytics operation to perform'),

  // Time period
  period: z.enum(['day', 'week', 'month', 'quarter', 'year']).optional().default('month'),
  startDate: z.string().optional().describe('Start date (ISO format)'),
  endDate: z.string().optional().describe('End date (ISO format)'),

  // Filters
  clientId: z.coerce.number().optional().describe('Filter by client ID'),
  siteId: z.string().optional().describe('Filter by site ID'),
  servicePlanId: z.coerce.number().optional().describe('Filter by service plan'),

  // Grouping
  groupBy: z.enum(['day', 'week', 'month', 'client', 'plan', 'site']).optional(),

  // Output format
  format: z.enum(['json', 'markdown', 'concise']).default('json'),
});

type Input = z.infer<typeof inputSchema>;

interface RevenueData {
  period: string;
  totalRevenue: number;
  paidInvoices: number;
  unpaidInvoices: number;
  paymentsReceived: number;
  averagePaymentTime: number;
  byPlan?: Array<{ planName: string; revenue: number; clients: number }>;
  trend?: Array<{ date: string; revenue: number }>;
}

interface NetworkPerformance {
  period: string;
  averageUptime: number;
  averageLatency: number;
  packetLoss: number;
  bandwidth: {
    download: number;
    upload: number;
    peak: number;
  };
  outages: number;
  affectedClients: number;
  bySite?: Array<{ siteName: string; uptime: number; latency: number }>;
}

interface ClientUsage {
  clientId?: number;
  period: string;
  totalClients: number;
  activeClients: number;
  suspendedClients: number;
  newClients: number;
  churnedClients: number;
  averageDataUsage: number;
  topUsers?: Array<{ clientId: number; name: string; usage: number }>;
}

interface InvoiceAging {
  current: { count: number; amount: number };
  days30: { count: number; amount: number };
  days60: { count: number; amount: number };
  days90: { count: number; amount: number };
  days90plus: { count: number; amount: number };
  total: { count: number; amount: number };
}

interface Output {
  success: boolean;
  action: string;
  revenue?: RevenueData;
  networkPerformance?: NetworkPerformance;
  clientUsage?: ClientUsage;
  invoiceAging?: InvoiceAging;
  error?: {
    message: string;
    code: string;
  };
}

export class AnalyticsTool extends BaseTool<Input, Output> {
  metadata: ToolMetadata = {
    name: 'uisp_analytics',
    description: `Analytics: revenue, network performance, client usage, invoice aging.

ACTIONS:
- revenue: Get revenue statistics and trends
- network_performance: Get network performance metrics
- client_usage: Get client usage statistics
- invoice_aging: Get invoice aging report

EXAMPLES:
- Revenue this month: { action: "revenue", period: "month" }
- Revenue by plan: { action: "revenue", period: "month", groupBy: "plan" }
- Network performance: { action: "network_performance", period: "week" }
- Client usage: { action: "client_usage", period: "month" }
- Invoice aging: { action: "invoice_aging" }`,
    category: 'utility',
  };

  inputSchema = inputSchema;

  protected async run(params: Input): Promise<Output> {
    try {
      switch (params.action) {
        case 'revenue':
          return await this.handleRevenue(params);
        case 'network_performance':
          return await this.handleNetworkPerformance(params);
        case 'client_usage':
          return await this.handleClientUsage(params);
        case 'invoice_aging':
          return await this.handleInvoiceAging(params);
        default:
          throw new Error(`Unknown action: ${params.action}`);
      }
    } catch (error: any) {
      return {
        success: false,
        action: params.action,
        error: {
          message: error.message || 'Operation failed',
          code: error.code || 'ANALYTICS_ERROR',
        },
      };
    }
  }

  private getDateRange(period: string, startDate?: string, endDate?: string): { start: Date; end: Date } {
    const end = endDate ? new Date(endDate) : new Date();
    let start: Date;

    if (startDate) {
      start = new Date(startDate);
    } else {
      switch (period) {
        case 'day':
          start = new Date(end.getTime() - 24 * 60 * 60 * 1000);
          break;
        case 'week':
          start = new Date(end.getTime() - 7 * 24 * 60 * 60 * 1000);
          break;
        case 'month':
          start = new Date(end.getTime() - 30 * 24 * 60 * 60 * 1000);
          break;
        case 'quarter':
          start = new Date(end.getTime() - 90 * 24 * 60 * 60 * 1000);
          break;
        case 'year':
          start = new Date(end.getTime() - 365 * 24 * 60 * 60 * 1000);
          break;
        default:
          start = new Date(end.getTime() - 30 * 24 * 60 * 60 * 1000);
      }
    }

    return { start, end };
  }

  private async handleRevenue(params: Input): Promise<Output> {
    const { start, end } = this.getDateRange(params.period || 'month', params.startDate, params.endDate);

    // Get invoices for the period
    const invoices = await crmClient.get<any[]>('/invoices', {
      createdDateFrom: start.toISOString().split('T')[0],
      createdDateTo: end.toISOString().split('T')[0],
    });

    // Get payments for the period
    const payments = await crmClient.get<any[]>('/payments', {
      createdDateFrom: start.toISOString().split('T')[0],
      createdDateTo: end.toISOString().split('T')[0],
    });

    const paidInvoices = invoices.filter(i => i.status === 3); // Paid
    const unpaidInvoices = invoices.filter(i => i.status !== 3);
    const totalRevenue = paidInvoices.reduce((sum, i) => sum + (i.total || 0), 0);
    const paymentsReceived = payments.reduce((sum, p) => sum + (p.amount || 0), 0);

    // Calculate average payment time
    const paymentTimes = paidInvoices
      .filter(i => i.paidDate && i.createdDate)
      .map(i => {
        const created = new Date(i.createdDate).getTime();
        const paid = new Date(i.paidDate).getTime();
        return (paid - created) / (1000 * 60 * 60 * 24); // Days
      });
    const averagePaymentTime = paymentTimes.length > 0
      ? paymentTimes.reduce((sum, t) => sum + t, 0) / paymentTimes.length
      : 0;

    const result: RevenueData = {
      period: params.period || 'month',
      totalRevenue,
      paidInvoices: paidInvoices.length,
      unpaidInvoices: unpaidInvoices.length,
      paymentsReceived,
      averagePaymentTime: Math.round(averagePaymentTime),
    };

    // Group by plan if requested
    if (params.groupBy === 'plan') {
      const plans = await crmClient.get<any[]>('/service-plans');
      const planMap = new Map(plans.map(p => [p.id, p.name]));

      const byPlan: Map<number, { revenue: number; clients: Set<number> }> = new Map();
      for (const inv of paidInvoices) {
        const planId = inv.servicePlanId;
        if (!byPlan.has(planId)) {
          byPlan.set(planId, { revenue: 0, clients: new Set() });
        }
        const entry = byPlan.get(planId)!;
        entry.revenue += inv.total || 0;
        entry.clients.add(inv.clientId);
      }

      result.byPlan = Array.from(byPlan.entries()).map(([planId, data]) => ({
        planName: planMap.get(planId) || `Plan ${planId}`,
        revenue: data.revenue,
        clients: data.clients.size,
      }));
    }

    return {
      success: true,
      action: 'revenue',
      revenue: result,
    };
  }

  private async handleNetworkPerformance(params: Input): Promise<Output> {
    const { start, end } = this.getDateRange(params.period || 'month', params.startDate, params.endDate);

    // Get devices
    const devices = await nmsClient.get<any[]>('/devices');

    // Get outages
    const outages = await nmsClient.get<any[]>('/outages', {
      start: start.toISOString(),
      end: end.toISOString(),
    });

    // Calculate metrics
    const activeDevices = devices.filter(d => d.status === 'active').length;
    const averageUptime = devices.length > 0 ? (activeDevices / devices.length) * 100 : 0;

    // Get aggregate statistics
    let totalLatency = 0;
    let totalPacketLoss = 0;
    let latencyCount = 0;

    for (const device of devices.slice(0, 50)) { // Sample first 50 devices
      if (device.latency) {
        totalLatency += device.latency;
        latencyCount++;
      }
      if (device.packetLoss) {
        totalPacketLoss += device.packetLoss;
      }
    }

    const affectedDeviceIds = new Set(outages.map(o => o.deviceId));

    return {
      success: true,
      action: 'network_performance',
      networkPerformance: {
        period: params.period || 'month',
        averageUptime: Math.round(averageUptime * 100) / 100,
        averageLatency: latencyCount > 0 ? Math.round(totalLatency / latencyCount) : 0,
        packetLoss: devices.length > 0 ? Math.round((totalPacketLoss / devices.length) * 100) / 100 : 0,
        bandwidth: {
          download: 0, // Would need aggregate stats endpoint
          upload: 0,
          peak: 0,
        },
        outages: outages.length,
        affectedClients: affectedDeviceIds.size,
      },
    };
  }

  private async handleClientUsage(params: Input): Promise<Output> {
    const { start, end } = this.getDateRange(params.period || 'month', params.startDate, params.endDate);

    // Get clients
    const clients = await crmClient.get<any[]>('/clients');

    // Get services
    const services = await crmClient.get<any[]>('/clients/services');

    const activeClients = new Set(
      services.filter(s => s.status === 1).map(s => s.clientId)
    ).size;

    const suspendedClients = new Set(
      services.filter(s => s.status === 3).map(s => s.clientId)
    ).size;

    // New clients in period (approximate)
    const newClients = clients.filter(c => {
      const created = new Date(c.registrationDate);
      return created >= start && created <= end;
    }).length;

    return {
      success: true,
      action: 'client_usage',
      clientUsage: {
        period: params.period || 'month',
        totalClients: clients.length,
        activeClients,
        suspendedClients,
        newClients,
        churnedClients: 0, // Would need historical data
        averageDataUsage: 0, // Would need usage data
      },
    };
  }

  private async handleInvoiceAging(params: Input): Promise<Output> {
    const now = new Date();

    // Get unpaid invoices
    const invoices = await crmClient.get<any[]>('/invoices', {
      statuses: [1, 2], // Unpaid statuses
    });

    const aging: InvoiceAging = {
      current: { count: 0, amount: 0 },
      days30: { count: 0, amount: 0 },
      days60: { count: 0, amount: 0 },
      days90: { count: 0, amount: 0 },
      days90plus: { count: 0, amount: 0 },
      total: { count: 0, amount: 0 },
    };

    for (const invoice of invoices) {
      const dueDate = new Date(invoice.dueDate);
      const daysOverdue = Math.floor((now.getTime() - dueDate.getTime()) / (1000 * 60 * 60 * 24));
      const amount = invoice.total || 0;

      aging.total.count++;
      aging.total.amount += amount;

      if (daysOverdue <= 0) {
        aging.current.count++;
        aging.current.amount += amount;
      } else if (daysOverdue <= 30) {
        aging.days30.count++;
        aging.days30.amount += amount;
      } else if (daysOverdue <= 60) {
        aging.days60.count++;
        aging.days60.amount += amount;
      } else if (daysOverdue <= 90) {
        aging.days90.count++;
        aging.days90.amount += amount;
      } else {
        aging.days90plus.count++;
        aging.days90plus.amount += amount;
      }
    }

    return {
      success: true,
      action: 'invoice_aging',
      invoiceAging: aging,
    };
  }
}
