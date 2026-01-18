# UISP MCP Server Setup Guide

This guide walks you through setting up the UISP MCP Server to work with your own UISP installation and Claude Code.

## Prerequisites

1. **Node.js 18.x or later**
   ```bash
   node --version  # Should be v18.x or higher
   ```

2. **A UISP Server** with:
   - CRM API access (API key with read/write permissions)
   - NMS API access (API key)
   - Network access from your machine to the UISP server

3. **Claude Code** installed

## Step 1: Get Your UISP API Keys

### CRM API Key

1. Log into your UISP CRM dashboard
2. Go to **System → Security → App Keys**
3. Click **Add** to create a new key
4. Give it a name like "MCP Server"
5. Set permissions as needed (recommend read/write for full functionality)
6. Copy the generated API key

### NMS API Key

1. Log into your UISP NMS dashboard
2. Go to **Settings → Users**
3. Select or create a user
4. Go to the **API Keys** tab
5. Generate a new key
6. Copy the generated API key

## Step 2: Clone and Install

```bash
# Clone the repository (or copy the mcp-uisp-server folder)
git clone <repository-url>
cd mcp-uisp-server

# Install dependencies
npm install

# Build (optional - can use tsx for development)
npm run build
```

## Step 3: Test Locally

Before integrating with Claude, test that the server works:

```bash
# Set environment variables
export UISP_CRM_URL="https://your-uisp-server/crm/api/v1.0"
export UISP_CRM_API_KEY="your-crm-api-key"
export UISP_NMS_URL="https://your-uisp-server/nms/api/v2.1"
export UISP_NMS_API_KEY="your-nms-api-key"
export NODE_TLS_REJECT_UNAUTHORIZED="0"  # Only if self-signed cert

# Test the server
npm run dev
```

In another terminal, send a test request:

```bash
echo '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"uisp_health_check","arguments":{"action":"test_connection","checkCrm":"true","checkNms":"true"}}}' | \
  UISP_CRM_URL="..." UISP_CRM_API_KEY="..." \
  node node_modules/tsx/dist/cli.mjs src/server.ts
```

You should see a response with CRM and NMS connection status.

## Step 4: Configure Claude Code

### Option A: Local Project Config (Recommended)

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

**Important:** Use absolute paths! Relative paths may not work.

### Option B: Wrapper Script (Development)

If you want to run TypeScript directly without building:

1. Create `uisp-mcp-start.sh`:

```bash
#!/bin/bash
cd /absolute/path/to/mcp-uisp-server
exec node node_modules/tsx/dist/cli.mjs src/server.ts
```

2. Make it executable:
```bash
chmod +x uisp-mcp-start.sh
```

3. Create `.mcp.json`:

```json
{
  "mcpServers": {
    "uisp": {
      "type": "stdio",
      "command": "/absolute/path/to/uisp-mcp-start.sh",
      "args": [],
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

## Step 5: Restart Claude Code

After creating/modifying `.mcp.json`, restart Claude Code to pick up the new configuration.

## Step 6: Verify Integration

In Claude Code, try asking:

> "Check the UISP connection status"

Claude should use the `uisp_health_check` tool and show you the CRM and NMS connection status.

Try a few more commands:

> "Search for clients named Garcia"
> "Show me the service plans"
> "Get recent network outages"

## Finding Your UISP API Endpoints

### CRM API URL

Format: `https://{uisp-server}/crm/api/v1.0`

Examples:
- `https://192.168.1.100/crm/api/v1.0`
- `https://uisp.mycompany.com/crm/api/v1.0`

### NMS API URL

Format: `https://{uisp-server}/nms/api/v2.1`

Examples:
- `https://192.168.1.100/nms/api/v2.1`
- `https://uisp.mycompany.com/nms/api/v2.1`

## Self-Signed Certificates

If your UISP server uses a self-signed SSL certificate, you need:

```json
"NODE_TLS_REJECT_UNAUTHORIZED": "0"
```

**Warning:** This disables SSL verification. Only use for internal servers.

## Troubleshooting

### "Connection refused" or "ECONNREFUSED"

- Check that the UISP server is accessible from your machine
- Verify the URL is correct (no trailing slashes)
- Check firewall rules

### "401 Unauthorized"

- Verify your API keys are correct
- Check that the API keys have appropriate permissions
- Try regenerating the API keys

### "404 Not Found"

- Verify the API URL path is correct
- Some UISP installations use different paths

### "CERT_HAS_EXPIRED" or SSL errors

- Add `NODE_TLS_REJECT_UNAUTHORIZED=0` to environment
- Or install a valid SSL certificate on your UISP server

### Tools not appearing in Claude

- Restart Claude Code
- Check `.mcp.json` syntax (valid JSON?)
- Verify paths are absolute
- Check that the server starts successfully

### Server crashes on startup

- Run `npm run dev` manually to see errors
- Check Node.js version (need 18+)
- Run `npm install` to ensure dependencies

## Security Considerations

1. **API Keys**: Keep your API keys secure. Don't commit `.mcp.json` to public repositories.

2. **Network**: Consider running the MCP server on a secure network with access to UISP.

3. **Permissions**: Create API keys with minimum necessary permissions.

4. **SSL**: In production, use valid SSL certificates instead of disabling verification.

## Available Tools Reference

| Tool | Description |
|------|-------------|
| `uisp_health_check` | Test connections, get alerts |
| `uisp_client` | Search, get, update clients |
| `uisp_payment` | Create payments, list payment history |
| `uisp_invoice` | List invoices, generate PDFs |
| `uisp_service` | Manage service plans, suspend/unsuspend |
| `uisp_communication` | Send emails, SMS, manage tickets |
| `uisp_site` | List sites, get devices |
| `uisp_device` | List devices, restart, get stats |
| `uisp_diagnostics` | Speed tests, trace routes, outages |
| `uisp_wireless` | Wireless stations, signal quality |
| `uisp_batch_operation` | Batch payments, suspensions |
| `uisp_analytics` | Revenue, performance reports |
| `uisp_automation` | Auto-suspension, provisioning |

## Support

If you encounter issues:

1. Check the troubleshooting section above
2. Verify your UISP API access works independently
3. Test the server manually before Claude integration
4. Open an issue on GitHub with:
   - Error message
   - UISP version
   - Node.js version
   - Steps to reproduce
