import winston from 'winston';
import path from 'path';
import fs from 'fs';
import { logConfig } from '../config';

// Ensure log directory exists
const logDir = path.dirname(logConfig.filePath);
if (!fs.existsSync(logDir)) {
  fs.mkdirSync(logDir, { recursive: true });
}

// Create logger instance
export const logger = winston.createLogger({
  level: logConfig.level,
  format: winston.format.combine(
    winston.format.timestamp(),
    winston.format.errors({ stack: true }),
    winston.format.splat(),
    winston.format.json()
  ),
  defaultMeta: { service: 'mcp-uisp-server' },
  transports: [
    // Write all logs to file
    new winston.transports.File({ 
      filename: logConfig.filePath,
      maxsize: 5242880, // 5MB
      maxFiles: 5,
    }),
    // Write errors to separate file
    new winston.transports.File({ 
      filename: path.join(logDir, 'error.log'),
      level: 'error',
      maxsize: 5242880, // 5MB
      maxFiles: 5,
    }),
  ],
});

// Only log to console if not running as MCP server (MCP uses stdio for JSON-RPC)
if (process.env.NODE_ENV !== 'production' && !process.env.MCP_SERVER_MODE) {
  logger.add(new winston.transports.Console({
    format: winston.format.combine(
      winston.format.colorize(),
      winston.format.simple()
    ),
  }));
}

// Helper functions for structured logging
export const logAPICall = (
  method: string,
  url: string,
  statusCode?: number,
  duration?: number,
  error?: any
) => {
  const logData = {
    method,
    url,
    statusCode,
    duration,
    error: error?.message || error,
  };

  if (error) {
    logger.error('API call failed', logData);
  } else {
    logger.info('API call completed', logData);
  }
};

export const logToolExecution = (
  toolName: string,
  params: any,
  result?: any,
  error?: any,
  duration?: number
) => {
  const logData = {
    tool: toolName,
    params,
    duration,
    success: !error,
    error: error?.message || error,
  };

  if (error) {
    logger.error('Tool execution failed', logData);
  } else {
    logger.debug('Tool executed successfully', { ...logData, result });
  }
};