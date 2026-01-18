// Override console methods first to prevent any stdout pollution
import './utils/console-override.js';

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { ListToolsRequestSchema, CallToolRequestSchema, Tool } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { tools, toolMap } from './tools/index.js';
import { logger } from './utils/logger.js';
import { loadConfig } from './config/config.js';
import { smartConvertParams } from './utils/paramConverter.js';

class MCPUISPServer {
  private server: Server;
  private config: any;

  constructor() {
    this.server = new Server(
      {
        name: 'mcp-uisp-server',
        version: '1.0.0',
      },
      {
        capabilities: {
          tools: {},
        },
      }
    );

    this.setupHandlers();
  }

  private setupHandlers() {
    // Handle list tools request
    this.server.setRequestHandler(ListToolsRequestSchema, async () => {
      const toolList: Tool[] = tools.map(tool => {
        // Get the raw schema shape if it's a Zod object
        let properties = {};
        let required: string[] = [];
        
        if (tool.inputSchema && 'shape' in tool.inputSchema) {
          const shape = (tool.inputSchema as any).shape;
          
          // Convert Zod schemas to JSON Schema-like format
          for (const [key, value] of Object.entries(shape || {})) {
            properties[key] = { type: 'string' }; // Simplified for now
            
            // Check if field is optional
            if (value && typeof value === 'object' && '_def' in value) {
              const def = (value as any)._def;
              if (def.typeName !== 'ZodOptional') {
                required.push(key);
              }
            }
          }
        }
        
        return {
          name: tool.metadata.name,
          description: tool.metadata.description,
          inputSchema: {
            type: 'object',
            properties,
            required,
          },
        };
      });

      return { tools: toolList };
    });

    // Handle tool execution
    this.server.setRequestHandler(CallToolRequestSchema, async (request) => {
      const { name, arguments: args } = request.params;

      const tool = toolMap[name];
      if (!tool) {
        throw new Error(`Unknown tool: ${name}`);
      }

      try {
        // Convert string parameters to proper types
        const convertedArgs = smartConvertParams(args || {});
        logger.info(`Executing tool: ${name}`, { originalArgs: args, convertedArgs });
        
        const result = await tool.execute(convertedArgs);
        logger.info(`Tool executed successfully: ${name}`, { result });
        
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(result, null, 2),
            },
          ],
        };
      } catch (error: any) {
        logger.error(`Tool execution failed: ${name}`, { error: error.message, args });
        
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
  }

  async start() {
    try {
      // Load configuration
      this.config = await loadConfig();
      logger.info('Configuration loaded', { 
        crmUrl: this.config.crm.baseUrl,
        nmsUrl: this.config.nms.baseUrl,
      });

      // Start the server
      const transport = new StdioServerTransport();
      await this.server.connect(transport);
      
      logger.info('MCP UISP Server started successfully');
    } catch (error: any) {
      logger.error('Failed to start server', { error: error.message });
      process.exit(1);
    }
  }
}

// Start the server
const server = new MCPUISPServer();
server.start().catch((error) => {
  logger.error('Fatal error:', error);
  process.exit(1);
});