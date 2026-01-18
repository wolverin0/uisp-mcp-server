import { z } from 'zod';
import { BaseTool } from '../base-tool.js';
import { ToolMetadata } from '../../types/index.js';
import { apiClient } from '../../utils/api-client.js';
import { logger } from '../../utils/logger.js';

export const autoSuspensionSchema = z.object({
  mode: z.enum(['preview', 'execute']).default('preview').describe('Preview or execute suspensions'),
  criteria: z.object({
    daysOverdue: z.number().min(1).default(30).describe('Days overdue before suspension'),
    minimumAmount: z.number().min(0).default(100).describe('Minimum amount owed'),
    excludeTags: z.array(z.string()).optional().describe('Client tags to exclude'),
    includeOnly: z.array(z.string()).optional().describe('Only include clients with these tags'),
  }),
  notifications: z.object({
    sendEmail: z.boolean().default(true).describe('Send email notification'),
    sendSms: z.boolean().default(false).describe('Send SMS notification'),
    warningDays: z.number().default(7).describe('Send warning X days before suspension'),
  }),
  schedule: z.object({
    immediate: z.boolean().default(false).describe('Execute immediately'),
    dayOfWeek: z.number().min(0).max(6).optional().describe('Day of week (0=Sunday)'),
    hourOfDay: z.number().min(0).max(23).optional().describe('Hour of day (24h format)'),
  }),
});

type AutoSuspensionInput = z.infer<typeof autoSuspensionSchema>;

interface SuspensionCandidate {
  clientId: string;
  clientName: string;
  email: string;
  phone?: string;
  accountBalance: number;
  daysOverdue: number;
  oldestUnpaidInvoice: {
    id: string;
    amount: number;
    dueDate: string;
  };
  services: Array<{
    id: string;
    name: string;
    status: string;
    monthlyPrice: number;
  }>;
  action: 'suspend' | 'warning' | 'skip';
  reason?: string;
}

export class AutoSuspensionTool extends BaseTool<AutoSuspensionInput> {
  metadata: ToolMetadata = {
    name: 'uisp_auto_suspension',
    description: 'Automatically suspend services for overdue accounts based on configurable criteria',
  };

  inputSchema = autoSuspensionSchema;

  protected async run(params: AutoSuspensionInput): Promise<any> {
    logger.info('Running auto-suspension process', { mode: params.mode });
    
    try {
      // Get all clients with negative balance
      const clients = await apiClient.request('GET', '/clients', {
        limit: 10000,
      });
      
      const overdueClients = clients.filter((c: any) => c.accountBalance < 0);
      
      // Analyze each client
      const candidates: SuspensionCandidate[] = [];
      
      for (const client of overdueClients) {
        const candidate = await this.analyzeClient(client, params);
        if (candidate) {
          candidates.push(candidate);
        }
      }
      
      // Sort by amount owed (highest first)
      candidates.sort((a, b) => a.accountBalance - b.accountBalance);
      
      // Execute actions if not in preview mode
      let executionResults = null;
      if (params.mode === 'execute') {
        executionResults = await this.executeActions(candidates, params);
      }
      
      // Generate summary
      const summary = this.generateSummary(candidates, executionResults);
      
      // Schedule future runs if requested
      let scheduleInfo = null;
      if (params.schedule && !params.schedule.immediate) {
        scheduleInfo = this.scheduleNextRun(params.schedule);
      }
      
      return {
        success: true,
        mode: params.mode,
        timestamp: new Date().toISOString(),
        criteria: params.criteria,
        summary,
        candidates: candidates.map(c => ({
          clientId: c.clientId,
          clientName: c.clientName,
          accountBalance: c.accountBalance,
          daysOverdue: c.daysOverdue,
          action: c.action,
          reason: c.reason,
          services: c.services.length,
        })),
        executionResults,
        scheduleInfo,
        recommendations: this.generateRecommendations(candidates, summary),
      };
      
    } catch (error: any) {
      logger.error('Auto-suspension process failed', error);
      return {
        success: false,
        error: {
          message: error.message,
          code: error.response?.status,
        },
      };
    }
  }

  private async analyzeClient(client: any, params: AutoSuspensionInput): Promise<SuspensionCandidate | null> {
    try {
      // Check if client should be excluded
      if (params.criteria.excludeTags && client.tags) {
        const hasExcludedTag = client.tags.some((tag: string) => 
          params.criteria.excludeTags!.includes(tag)
        );
        if (hasExcludedTag) return null;
      }
      
      // Check if client should be included
      if (params.criteria.includeOnly && params.criteria.includeOnly.length > 0) {
        const hasRequiredTag = client.tags?.some((tag: string) => 
          params.criteria.includeOnly!.includes(tag)
        );
        if (!hasRequiredTag) return null;
      }
      
      // Check minimum amount
      if (Math.abs(client.accountBalance) < params.criteria.minimumAmount) {
        return null;
      }
      
      // Get unpaid invoices
      const invoices = await apiClient.request('GET', '/invoices', {
        clientId: client.id,
        statuses: ['unpaid', 'partially_paid'],
      });
      
      if (invoices.length === 0) return null;
      
      // Find oldest unpaid invoice
      const oldestInvoice = invoices.sort((a: any, b: any) => 
        new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime()
      )[0];
      
      const daysOverdue = Math.floor(
        (Date.now() - new Date(oldestInvoice.dueDate).getTime()) / (1000 * 60 * 60 * 24)
      );
      
      // Get client services
      const services = await apiClient.request('GET', `/clients/${client.id}/services`);
      const activeServices = services.filter((s: any) => s.status === 'active');
      
      // Determine action
      let action: 'suspend' | 'warning' | 'skip' = 'skip';
      let reason = '';
      
      if (daysOverdue >= params.criteria.daysOverdue) {
        action = 'suspend';
        reason = `Account ${daysOverdue} days overdue`;
      } else if (daysOverdue >= params.criteria.daysOverdue - params.notifications.warningDays) {
        action = 'warning';
        const daysUntilSuspension = params.criteria.daysOverdue - daysOverdue;
        reason = `Will be suspended in ${daysUntilSuspension} days`;
      }
      
      // Don't process if no active services
      if (activeServices.length === 0 && action === 'suspend') {
        return null;
      }
      
      return {
        clientId: client.id,
        clientName: `${client.firstName || ''} ${client.lastName || ''}`.trim() || 'Unknown',
        email: client.email,
        phone: client.phone,
        accountBalance: client.accountBalance,
        daysOverdue,
        oldestUnpaidInvoice: {
          id: oldestInvoice.id,
          amount: oldestInvoice.total,
          dueDate: oldestInvoice.dueDate,
        },
        services: activeServices.map((s: any) => ({
          id: s.id,
          name: s.name || s.servicePlan?.name || 'Unknown',
          status: s.status,
          monthlyPrice: s.price || 0,
        })),
        action,
        reason,
      };
      
    } catch (error) {
      logger.warn(`Failed to analyze client ${client.id}`, error);
      return null;
    }
  }

  private async executeActions(candidates: SuspensionCandidate[], params: AutoSuspensionInput): Promise<any> {
    const results = {
      suspended: 0,
      warned: 0,
      failed: 0,
      notifications: {
        emailsSent: 0,
        smsSent: 0,
        failed: 0,
      },
      errors: [] as any[],
    };
    
    for (const candidate of candidates) {
      try {
        if (candidate.action === 'suspend') {
          // Suspend all active services
          for (const service of candidate.services) {
            if (service.status === 'active') {
              await apiClient.request('PATCH', `/clients/services/${service.id}/suspend`, {
                reason: candidate.reason,
              });
            }
          }
          results.suspended++;
          
          // Send suspension notification
          if (params.notifications.sendEmail) {
            await this.sendNotification(candidate, 'suspension', params);
            results.notifications.emailsSent++;
          }
          
        } else if (candidate.action === 'warning') {
          // Send warning notification only
          if (params.notifications.sendEmail) {
            await this.sendNotification(candidate, 'warning', params);
            results.notifications.emailsSent++;
          }
          results.warned++;
        }
        
        // Send SMS if enabled
        if (params.notifications.sendSms && candidate.phone) {
          await this.sendSmsNotification(candidate, candidate.action);
          results.notifications.smsSent++;
        }
        
      } catch (error: any) {
        logger.error(`Failed to process candidate ${candidate.clientId}`, error);
        results.failed++;
        results.errors.push({
          clientId: candidate.clientId,
          error: error.message,
        });
      }
      
      // Add delay between operations to avoid overwhelming the API
      await new Promise(resolve => setTimeout(resolve, 500));
    }
    
    return results;
  }

  private async sendNotification(candidate: SuspensionCandidate, type: 'suspension' | 'warning', params: AutoSuspensionInput): Promise<void> {
    const subject = type === 'suspension' 
      ? 'Service Suspension Notice' 
      : 'Payment Reminder - Action Required';
    
    const body = this.generateEmailBody(candidate, type, params);
    
    await apiClient.request('POST', `/clients/${candidate.clientId}/send-email`, {
      subject,
      body,
    });
  }

  private generateEmailBody(candidate: SuspensionCandidate, type: 'suspension' | 'warning', params: AutoSuspensionInput): string {
    if (type === 'suspension') {
      return `
Dear ${candidate.clientName},

We regret to inform you that your internet service has been suspended due to an outstanding balance of $${Math.abs(candidate.accountBalance).toFixed(2)}.

Your account is currently ${candidate.daysOverdue} days overdue, with the oldest unpaid invoice dating from ${new Date(candidate.oldestUnpaidInvoice.dueDate).toLocaleDateString()}.

Suspended Services:
${candidate.services.map(s => `- ${s.name} ($${s.monthlyPrice}/month)`).join('\n')}

To restore your service, please pay the outstanding balance immediately. You can:
- Pay online at our customer portal
- Call our billing department
- Visit our office

We value your business and look forward to resolving this matter promptly.

Best regards,
Billing Department
      `.trim();
    } else {
      const daysUntilSuspension = params.criteria.daysOverdue - candidate.daysOverdue;
      return `
Dear ${candidate.clientName},

This is a friendly reminder that your account has an outstanding balance of $${Math.abs(candidate.accountBalance).toFixed(2)}.

Your account is currently ${candidate.daysOverdue} days overdue. If payment is not received within ${daysUntilSuspension} days, your services will be automatically suspended.

To avoid service interruption, please pay the outstanding balance as soon as possible. You can:
- Pay online at our customer portal
- Call our billing department
- Visit our office

If you have already made a payment, please disregard this notice. If you're experiencing financial difficulties, please contact us to discuss payment arrangements.

Thank you for your prompt attention to this matter.

Best regards,
Billing Department
      `.trim();
    }
  }

  private async sendSmsNotification(candidate: SuspensionCandidate, action: 'suspend' | 'warning'): Promise<void> {
    const message = action === 'suspend'
      ? `Your internet service has been suspended due to overdue balance of $${Math.abs(candidate.accountBalance).toFixed(2)}. Please pay immediately to restore service.`
      : `Payment reminder: Your account is $${Math.abs(candidate.accountBalance).toFixed(2)} overdue. Please pay to avoid service suspension.`;
    
    await apiClient.request('POST', `/clients/${candidate.clientId}/send-sms`, {
      message,
    });
  }

  private generateSummary(candidates: SuspensionCandidate[], executionResults: any): any {
    const toSuspend = candidates.filter(c => c.action === 'suspend');
    const toWarn = candidates.filter(c => c.action === 'warning');
    const skipped = candidates.filter(c => c.action === 'skip');
    
    const totalRevenueLoss = toSuspend.reduce((sum, c) => 
      sum + c.services.reduce((serviceSum, s) => serviceSum + s.monthlyPrice, 0), 0
    );
    
    const totalDebt = candidates.reduce((sum, c) => sum + Math.abs(c.accountBalance), 0);
    
    return {
      totalCandidates: candidates.length,
      actions: {
        suspend: toSuspend.length,
        warning: toWarn.length,
        skip: skipped.length,
      },
      financial: {
        totalDebt: totalDebt,
        averageDebt: candidates.length > 0 ? totalDebt / candidates.length : 0,
        potentialMonthlyRevenueLoss: totalRevenueLoss,
      },
      execution: executionResults || {
        suspended: 0,
        warned: 0,
        failed: 0,
      },
    };
  }

  private scheduleNextRun(schedule: any): any {
    const now = new Date();
    let nextRun = new Date();
    
    if (schedule.dayOfWeek !== undefined) {
      // Calculate next occurrence of specified day
      const daysUntilTarget = (schedule.dayOfWeek - now.getDay() + 7) % 7 || 7;
      nextRun.setDate(now.getDate() + daysUntilTarget);
    }
    
    if (schedule.hourOfDay !== undefined) {
      nextRun.setHours(schedule.hourOfDay, 0, 0, 0);
      
      // If the time has passed today, move to next occurrence
      if (nextRun <= now) {
        nextRun.setDate(nextRun.getDate() + (schedule.dayOfWeek !== undefined ? 7 : 1));
      }
    }
    
    return {
      nextRun: nextRun.toISOString(),
      frequency: schedule.dayOfWeek !== undefined ? 'weekly' : 'daily',
      description: `Next run scheduled for ${nextRun.toLocaleString()}`,
    };
  }

  private generateRecommendations(candidates: SuspensionCandidate[], summary: any): string[] {
    const recommendations: string[] = [];
    
    // Financial impact recommendations
    if (summary.financial.potentialMonthlyRevenueLoss > 10000) {
      recommendations.push(`Suspending services will result in $${summary.financial.potentialMonthlyRevenueLoss.toFixed(2)} monthly revenue loss - consider payment plans`);
    }
    
    // High debt recommendations
    const highDebtClients = candidates.filter(c => Math.abs(c.accountBalance) > 1000);
    if (highDebtClients.length > 5) {
      recommendations.push(`${highDebtClients.length} clients owe more than $1000 - prioritize collection efforts`);
    }
    
    // Warning effectiveness
    const previouslyWarned = candidates.filter(c => c.action === 'suspend' && c.daysOverdue > 45);
    if (previouslyWarned.length > 10) {
      recommendations.push('Warning notifications may need improvement - many clients ignoring payment reminders');
    }
    
    // Suspension timing
    const longOverdue = candidates.filter(c => c.daysOverdue > 60);
    if (longOverdue.length > 0) {
      recommendations.push(`${longOverdue.length} clients are 60+ days overdue - consider more aggressive collection or write-off`);
    }
    
    return recommendations;
  }
}