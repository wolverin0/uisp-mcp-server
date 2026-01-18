/**
 * Override console methods to prevent output to stdout when running as MCP server
 * This is critical because MCP uses stdio for JSON-RPC communication
 */

import { logger } from './logger.js';

// Save original console methods
const originalConsole = {
  log: console.log,
  error: console.error,
  warn: console.warn,
  info: console.info,
  debug: console.debug,
};

// Override console methods if in MCP server mode
if (process.env.MCP_SERVER_MODE === 'true') {
  console.log = (...args: any[]) => {
    logger.info('Console.log:', args);
  };
  
  console.error = (...args: any[]) => {
    logger.error('Console.error:', args);
  };
  
  console.warn = (...args: any[]) => {
    logger.warn('Console.warn:', args);
  };
  
  console.info = (...args: any[]) => {
    logger.info('Console.info:', args);
  };
  
  console.debug = (...args: any[]) => {
    logger.debug('Console.debug:', args);
  };
}

// Export originals in case they're needed
export { originalConsole };