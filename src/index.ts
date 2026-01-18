#!/usr/bin/env node
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  ToolSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { logger } from './utils/logger';
import { serverInfo } from './config';
import { tools, toolMap } from './tools';

// Create MCP server
const server = new Server(
  {
    name: serverInfo.name,
    version: serverInfo.version,
  },
  {
    capabilities: {
      tools: {},
    },
  }
);

// Handle tool listing
server.setRequestHandler(ListToolsRequestSchema, async () => {
  const toolSchemas: ToolSchema[] = tools.map(tool => ({
    name: tool.metadata.name,
    description: tool.metadata.description,
    inputSchema: tool.inputSchema as any,
  }));

  return {
    tools: toolSchemas,
  };
});

// Handle tool execution
server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;

  // Find the tool
  const tool = toolMap[name];
  if (!tool) {
    throw new Error(`Tool not found: ${name}`);
  }

  try {
    // Execute the tool
    const result = await tool.execute(args);
    
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(result, null, 2),
        },
      ],
    };
  } catch (error: any) {
    logger.error('Tool execution error', {
      tool: name,
      error: error.message,
      stack: error.stack,
    });

    // Return error in a structured format
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify({
            success: false,
            error: {
              message: error.message,
              code: error.code || 'EXECUTION_ERROR',
            },
          }, null, 2),
        },
      ],
      isError: true,
    };
  }
});

// Start the server
async function main() {
  logger.info('Starting MCP UISP Server', {
    name: serverInfo.name,
    version: serverInfo.version,
    toolCount: tools.length,
  });

  const transport = new StdioServerTransport();
  await server.connect(transport);
  
  logger.info('MCP UISP Server started successfully');
}

// Handle errors
process.on('uncaughtException', (error) => {
  logger.error('Uncaught exception', error);
  process.exit(1);
});

process.on('unhandledRejection', (reason, promise) => {
  logger.error('Unhandled rejection', { reason, promise });
  process.exit(1);
});

// Run the server
main().catch((error) => {
  logger.error('Failed to start server', error);
  process.exit(1);
});