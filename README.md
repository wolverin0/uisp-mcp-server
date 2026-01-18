# MCP UISP Server

A Model Context Protocol (MCP) server that provides unified access to UISP CRM and NMS APIs. This server consolidates 72+ individual API operations into **13 workflow-oriented tools**, reducing context overhead by 82%.

## Features

- **13 Consolidated Tools** - Down from 72+ individual tools
- **Action-Based Design** - Each tool supports multiple actions (search, get, update, etc.)
- **Smart Type Coercion** - Handles MCP string parameters automatically
- **Output Formats** - JSON, markdown, and concise output options
- **Error Handling** - Consistent error responses with codes and messages
- **CRM + NMS Integration** - Full access to both systems

## Quick Start

### Prerequisites

- Node.js 18.x or later
- npm
- Access to a UISP server (CRM + NMS APIs)

### Installation

```bash
cd mcp-uisp-server
npm install
```

### Configuration

Set these environment variables:

```bash
UISP_CRM_URL=https://your-uisp-server/crm/api/v1.0
UISP_CRM_API_KEY=your-crm-api-key
UISP_NMS_URL=https://your-uisp-server/nms/api/v2.1
UISP_NMS_API_KEY=your-nms-api-key
NODE_TLS_REJECT_UNAUTHORIZED=0  # Only for self-signed certs
```

### Running

```bash
# Development (TypeScript directly)
npm run dev

# Production
npm run build && npm start
```

## Integration with Claude Code

### Option 1: Local `.mcp.json` (Recommended)

Create `.mcp.json` in your project root:

```json
{
  "mcpServers": {
    "uisp": {
      "type": "stdio",
      "command": "node",
      "args": ["/absolute/path/to/mcp-uisp-server/dist/server.js"],
      "env": {
        "UISP_CRM_URL": "https://your-uisp-server/crm/api/v1.0",
        "UISP_CRM_API_KEY": "your-crm-api-key",
        "UISP_NMS_URL": "https://your-uisp-server/nms/api/v2.1",
        "UISP_NMS_API_KEY": "your-nms-api-key",
        "NODE_TLS_REJECT_UNAUTHORIZED": "0"
      }
    }
  }
}
```

### Option 2: Using tsx (Development)

For TypeScript without building, create a wrapper script:

**`uisp-mcp-start.sh`:**
```bash
#!/bin/bash
cd /path/to/mcp-uisp-server
exec node node_modules/tsx/dist/cli.mjs src/server.ts
```

Then in `.mcp.json`:
```json
{
  "mcpServers": {
    "uisp": {
      "type": "stdio",
      "command": "/path/to/uisp-mcp-start.sh",
      "args": [],
      "env": {
        "UISP_CRM_URL": "...",
        "UISP_CRM_API_KEY": "...",
        "UISP_NMS_URL": "...",
        "UISP_NMS_API_KEY": "...",
        "NODE_TLS_REJECT_UNAUTHORIZED": "0"
      }
    }
  }
}
```

### Option 3: Claude Desktop Config

Add to `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "uisp": {
      "command": "node",
      "args": ["/path/to/mcp-uisp-server/dist/server.js"],
      "env": {
        "UISP_CRM_URL": "...",
        "UISP_CRM_API_KEY": "...",
        "UISP_NMS_URL": "...",
        "UISP_NMS_API_KEY": "..."
      }
    }
  }
}
```

## The 13 Consolidated Tools

### CRM Tools (6 tools)

| Tool | Actions | Description |
|------|---------|-------------|
| `uisp_client` | search, get, update | Client management |
| `uisp_payment` | create, list, get_methods | Payment processing |
| `uisp_invoice` | list, send, generate_pdf | Invoice operations |
| `uisp_service` | get_plans, get, suspend, unsuspend, change_plan, get_stats | Service management |
| `uisp_communication` | send_email, send_sms, create_ticket, get_tickets, get_email_queue | Messaging |

### NMS Tools (4 tools)

| Tool | Actions | Description |
|------|---------|-------------|
| `uisp_site` | list, get, get_devices, get_path | Site operations |
| `uisp_device` | list, get, restart, get_stats | Device management |
| `uisp_diagnostics` | speed_test, trace_route, cable_test, get_outages, get_link_quality | Network diagnostics |
| `uisp_wireless` | get_stations, get_signal, scan_frequencies, get_capacity, get_interference | Wireless management |

### Utility Tools (4 tools)

| Tool | Actions | Description |
|------|---------|-------------|
| `uisp_health_check` | test_connection, service_health, get_alerts, get_outage_summary | System health |
| `uisp_batch_operation` | batch_payments, batch_suspend, batch_unsuspend, batch_email, batch_device_restart | Batch operations |
| `uisp_analytics` | revenue, network_performance, client_usage, invoice_aging | Reports & analytics |
| `uisp_automation` | check_auto_suspend, execute_auto_suspend, check_provisioning, optimize_frequencies | Automation |

## Tool Usage Examples

### Client Search

```json
{ "action": "search", "query": "Garcia" }
{ "action": "search", "phone": "+5491155551234" }
{ "action": "get", "clientId": 123, "include": ["services", "balance"] }
```

### Payment Creation

```json
{ "action": "create", "clientId": 123, "amount": 5000, "method": "transfer" }
{ "action": "list", "clientId": 123, "limit": 10 }
```

### Service Management

```json
{ "action": "get_plans", "activeOnly": true }
{ "action": "suspend", "serviceId": 123, "reason": "Non-payment" }
{ "action": "change_plan", "serviceId": 123, "newPlanId": 5 }
```

### Network Diagnostics

```json
{ "action": "get_outages", "includeResolved": false, "limit": 10 }
{ "action": "speed_test", "deviceId": "abc-123", "duration": 15 }
```

### Analytics

```json
{ "action": "revenue", "period": "month" }
{ "action": "invoice_aging" }
```

### Automation (Use with caution!)

```json
{ "action": "check_auto_suspend", "daysOverdue": 30, "minimumAmount": 1000 }
{ "action": "execute_auto_suspend", "daysOverdue": 30, "dryRun": true }
```

## API Reference

### Common Parameters

All tools support:
- `format`: `"json"` | `"markdown"` | `"concise"` (default: `"json"`)

### Error Response Format

```json
{
  "success": false,
  "action": "action_name",
  "error": {
    "message": "Human-readable error message",
    "code": "ERROR_CODE"
  }
}
```

### Status Codes

**Service Status (UISP):**
- 1 = Active
- 2 = Ended
- 3 = Suspended
- 4 = Prepared
- 5 = Quoted

**Invoice Status:**
- 1 = Unpaid
- 2 = Partially Paid
- 3 = Overdue
- 4 = Paid
- 5 = Void

## Project Structure

```
mcp-uisp-server/
├── src/
│   ├── server.ts              # MCP server entry point
│   ├── tools/
│   │   ├── base-tool.ts       # Base tool class
│   │   └── consolidated/      # 13 unified tools
│   │       ├── client.ts
│   │       ├── payment.ts
│   │       ├── invoice.ts
│   │       ├── service.ts
│   │       ├── communication.ts
│   │       ├── site.ts
│   │       ├── device.ts
│   │       ├── diagnostics.ts
│   │       ├── wireless.ts
│   │       ├── health.ts
│   │       ├── batch.ts
│   │       ├── analytics.ts
│   │       └── automation.ts
│   ├── types/                 # TypeScript types
│   └── utils/
│       ├── api-client.ts      # UISP API client
│       └── zodCoerce.ts       # Type coercion helpers
├── test-outputs/              # Sample JSON outputs
├── package.json
└── tsconfig.json
```

## Troubleshooting

### SSL Certificate Errors

For self-signed certificates:
```bash
NODE_TLS_REJECT_UNAUTHORIZED=0
```

### MCP Connection Fails

1. Verify the server starts manually:
   ```bash
   cd mcp-uisp-server && npm run dev
   ```
2. Check environment variables are set
3. Ensure paths in `.mcp.json` are absolute

### "Cannot read properties of undefined"

- Check UISP API keys are correct
- Verify UISP server is accessible
- Some API responses may have null fields (we handle most cases)

### Tools Not Appearing

- Restart Claude Code after modifying `.mcp.json`
- Check for JSON syntax errors in config
- Verify the server process can execute

## Testing

```bash
# List all tools
npm run test:list

# Test specific tool
npm run test:tool uisp_client

# Interactive test client
npm run test:interactive

# Run test scenarios
npm test
```

## Development

### Adding New Tools

1. Create file in `src/tools/consolidated/`
2. Extend `BaseTool` class
3. Define Zod input schema
4. Implement action handlers
5. Export from `src/tools/index.ts`

### Building

```bash
npm run build
```

## License

MIT

## Support

For issues and feature requests, please open a GitHub issue.
