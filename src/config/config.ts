import dotenv from 'dotenv';
import { z } from 'zod';
import { join } from 'path';

// Load environment variables
dotenv.config();

// Configuration schema
const configSchema = z.object({
  crm: z.object({
    baseUrl: z.string().url(),
    apiKey: z.string().min(1),
  }),
  nms: z.object({
    baseUrl: z.string().url(),
    apiKey: z.string().min(1),
  }),
  cache: z.object({
    ttl: z.number().positive(),
  }),
  rateLimit: z.object({
    maxRequests: z.number().positive(),
    perSeconds: z.number().positive(),
  }),
  logging: z.object({
    level: z.enum(['error', 'warn', 'info', 'debug']),
  }),
});

// Load and validate configuration
export async function loadConfig() {
  const config = {
    crm: {
      baseUrl: process.env.UISP_CRM_URL || 'https://192.168.2.197/crm/api/v1.0',
      apiKey: process.env.UISP_CRM_API_KEY || '',
    },
    nms: {
      baseUrl: process.env.UISP_NMS_URL || 'https://192.168.2.197/nms/api/v2.1',
      apiKey: process.env.UISP_NMS_API_KEY || '',
    },
    cache: {
      ttl: parseInt(process.env.CACHE_TTL_SECONDS || '300', 10) * 1000, // Convert seconds to milliseconds
    },
    rateLimit: {
      maxRequests: parseInt(process.env.RATE_LIMIT_PER_MINUTE || '60', 10),
      perSeconds: 60, // Per minute
    },
    logging: {
      level: (process.env.LOG_LEVEL || 'info') as 'error' | 'warn' | 'info' | 'debug',
    },
  };

  // Validate configuration
  return configSchema.parse(config);
}

// Export default config for synchronous access
export const defaultConfig = {
  crm: {
    baseUrl: process.env.UISP_CRM_URL || 'https://192.168.2.197/crm/api/v1.0',
    apiKey: process.env.UISP_CRM_API_KEY || '',
  },
  nms: {
    baseUrl: process.env.UISP_NMS_URL || 'https://192.168.2.197/nms/api/v2.1',
    apiKey: process.env.UISP_NMS_API_KEY || '',
  },
  cache: {
    ttl: parseInt(process.env.CACHE_TTL_SECONDS || '300', 10) * 1000, // Convert seconds to milliseconds
  },
  rateLimit: {
    maxRequests: parseInt(process.env.RATE_LIMIT_PER_MINUTE || '60', 10),
    perSeconds: 60, // Per minute
  },
  logging: {
    level: (process.env.LOG_LEVEL || 'info') as 'error' | 'warn' | 'info' | 'debug',
  },
};