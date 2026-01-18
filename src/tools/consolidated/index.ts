/**
 * Consolidated UISP MCP Tools
 *
 * This module exports all consolidated, workflow-oriented tools.
 * Each tool combines multiple related operations to reduce context bloat.
 *
 * Tool Count: 13 (reduced from 72)
 *
 * CRM Domain (5 tools):
 * - uisp_client: Search, get, update clients (replaces 7 tools)
 * - uisp_payment: Create, list, get payment methods (replaces 4 tools)
 * - uisp_invoice: List, send, generate PDF (replaces 3 tools)
 * - uisp_service: Plans, suspend, unsuspend (replaces 6 tools)
 * - uisp_communication: Email, SMS, tickets (replaces 5 tools)
 *
 * NMS Domain (4 tools):
 * - uisp_site: List, get, devices, path (replaces 9 tools)
 * - uisp_device: List, get, restart, stats (replaces 7 tools)
 * - uisp_diagnostics: Speed test, trace, outages (replaces 8 tools)
 * - uisp_wireless: Stations, signal, frequencies (replaces 5 tools)
 *
 * Utility Domain (4 tools):
 * - uisp_health_check: Connection test, service health, alerts
 * - uisp_batch_operation: Bulk payments, suspensions, emails
 * - uisp_analytics: Revenue, performance, usage reports
 * - uisp_automation: Auto-suspend, provisioning, optimization
 */

import { BaseTool } from '../base-tool.js';

// CRM Tools
import { ClientTool } from './client.js';
import { PaymentTool } from './payment.js';
import { InvoiceTool } from './invoice.js';
import { ServiceTool } from './service.js';
import { CommunicationTool } from './communication.js';

// NMS Tools
import { SiteTool } from './site.js';
import { DeviceTool } from './device.js';
import { DiagnosticsTool } from './diagnostics.js';
import { WirelessTool } from './wireless.js';

// Utility Tools
import { HealthCheckTool } from './health.js';
import { BatchOperationTool } from './batch.js';
import { AnalyticsTool } from './analytics.js';
import { AutomationTool } from './automation.js';

// Export all consolidated tools
export const consolidatedTools: BaseTool[] = [
  // CRM Domain
  new ClientTool(),
  new PaymentTool(),
  new InvoiceTool(),
  new ServiceTool(),
  new CommunicationTool(),

  // NMS Domain
  new SiteTool(),
  new DeviceTool(),
  new DiagnosticsTool(),
  new WirelessTool(),

  // Utility Domain
  new HealthCheckTool(),
  new BatchOperationTool(),
  new AnalyticsTool(),
  new AutomationTool(),
];

// Export tool map for easy access
export const consolidatedToolMap = consolidatedTools.reduce((acc, tool) => {
  acc[tool.metadata.name] = tool;
  return acc;
}, {} as Record<string, BaseTool>);

// Re-export individual tool classes for direct use
export { ClientTool } from './client.js';
export { PaymentTool } from './payment.js';
export { InvoiceTool } from './invoice.js';
export { ServiceTool } from './service.js';
export { CommunicationTool } from './communication.js';
export { SiteTool } from './site.js';
export { DeviceTool } from './device.js';
export { DiagnosticsTool } from './diagnostics.js';
export { WirelessTool } from './wireless.js';
export { HealthCheckTool } from './health.js';
export { BatchOperationTool } from './batch.js';
export { AnalyticsTool } from './analytics.js';
export { AutomationTool } from './automation.js';
