/**
 * UISP MCP Server Tools
 *
 * CONSOLIDATED TOOLS (v2.0)
 * =========================
 * This module now exports only 7 consolidated workflow-oriented tools,
 * reduced from the original 72 tools to minimize context bloat.
 *
 * Tool Count: 7 (90% reduction!)
 *
 * CRM Domain (4 tools):
 * - uisp_client: Search, get, update clients
 * - uisp_payment: Create, list, get payment methods
 * - uisp_invoice: List, send, generate PDF
 * - uisp_service: Plans, suspend, unsuspend
 *
 * NMS Domain (3 tools):
 * - uisp_site: List, get, devices, path
 * - uisp_device: List, get, restart, stats
 * - uisp_diagnostics: Speed test, trace, outages
 *
 * Each tool uses an "action" parameter to select the operation,
 * and "include" arrays to fetch related data in a single call.
 */

import { BaseTool } from './base-tool.js';
import { consolidatedTools, consolidatedToolMap } from './consolidated/index.js';

// Export consolidated tools as the main tools array
export const tools: BaseTool[] = consolidatedTools;

// Export tool map for easy access
export const toolMap = consolidatedToolMap;

// Re-export from consolidated for backward compatibility
export * from './consolidated/index.js';