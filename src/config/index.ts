import { UISPConfig } from '../types';
import dotenv from 'dotenv';
import { z } from 'zod';

// Load environment variables
dotenv.config();

// Environment variable schema
const envSchema = z.object({
  UISP_CRM_URL: z.string().url(),
  UISP_CRM_API_KEY: z.string().min(1),
  UISP_NMS_URL: z.string().url(),
  UISP_NMS_API_KEY: z.string().min(1),
  NODE_TLS_REJECT_UNAUTHORIZED: z.string().default('0'),
  CACHE_TTL_SECONDS: z.string().default('300'),
  CACHE_CHECK_PERIOD: z.string().default('600'),
  RATE_LIMIT_PER_MINUTE: z.string().default('60'),
  CONCURRENT_REQUESTS: z.string().default('5'),
  RETRY_MAX_ATTEMPTS: z.string().default('3'),
  RETRY_INITIAL_DELAY: z.string().default('1000'),
  RETRY_MAX_DELAY: z.string().default('10000'),
  RETRY_BACKOFF_MULTIPLIER: z.string().default('2'),
  RESPONSE_MAX_SIZE_MB: z.string().default('10'),
  RESPONSE_WARN_THRESHOLD_MB: z.string().default('5'),
  RESPONSE_TRUNCATE_LIMIT: z.string().default('1000'),
  LOG_LEVEL: z.string().default('info'),
  LOG_FILE_PATH: z.string().default('./logs/mcp-uisp.log'),
  MCP_SERVER_NAME: z.string().default('uisp-server'),
  MCP_SERVER_VERSION: z.string().default('1.0.0'),
});

// Parse and validate environment variables
const env = envSchema.parse(process.env);

// Create configuration object
export const config: UISPConfig = {
  crm: {
    url: env.UISP_CRM_URL,
    apiKey: env.UISP_CRM_API_KEY,
  },
  nms: {
    url: env.UISP_NMS_URL,
    apiKey: env.UISP_NMS_API_KEY,
  },
  ssl: {
    rejectUnauthorized: env.NODE_TLS_REJECT_UNAUTHORIZED === '1',
  },
  cache: {
    ttl: parseInt(env.CACHE_TTL_SECONDS, 10),
    checkPeriod: parseInt(env.CACHE_CHECK_PERIOD, 10),
  },
  rateLimit: {
    perMinute: parseInt(env.RATE_LIMIT_PER_MINUTE, 10),
    concurrent: parseInt(env.CONCURRENT_REQUESTS, 10),
  },
  retry: {
    maxRetries: parseInt(env.RETRY_MAX_ATTEMPTS, 10),
    initialDelay: parseInt(env.RETRY_INITIAL_DELAY, 10),
    maxDelay: parseInt(env.RETRY_MAX_DELAY, 10),
    backoffMultiplier: parseFloat(env.RETRY_BACKOFF_MULTIPLIER),
  },
  responseSize: {
    maxSizeBytes: parseInt(env.RESPONSE_MAX_SIZE_MB, 10) * 1024 * 1024,
    warnThresholdBytes: parseInt(env.RESPONSE_WARN_THRESHOLD_MB, 10) * 1024 * 1024,
    truncateLimit: parseInt(env.RESPONSE_TRUNCATE_LIMIT, 10),
  },
};

// MCP Server metadata
export const serverInfo = {
  name: env.MCP_SERVER_NAME,
  version: env.MCP_SERVER_VERSION,
};

// Logging configuration
export const logConfig = {
  level: env.LOG_LEVEL,
  filePath: env.LOG_FILE_PATH,
};