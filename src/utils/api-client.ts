import axios, { AxiosInstance, AxiosRequestConfig, AxiosError } from 'axios';
import https from 'https';
import { config } from '../config';
import { logger, logAPICall } from './logger';
import { APIError } from '../types';
import PQueue from 'p-queue';
import NodeCache from 'node-cache';

// Create HTTPS agent for self-signed certificates
const httpsAgent = new https.Agent({
  rejectUnauthorized: config.ssl.rejectUnauthorized,
});

// Create cache instance
const cache = new NodeCache({
  stdTTL: config.cache.ttl,
  checkperiod: config.cache.checkPeriod,
  useClones: true,
});

// Create rate limiter queue
const queue = new PQueue({
  concurrency: config.rateLimit.concurrent,
  interval: 60000, // 1 minute
  intervalCap: config.rateLimit.perMinute,
});

// Base API client class
export class APIClient {
  private client: AxiosInstance;
  private apiType: 'CRM' | 'NMS';

  constructor(apiType: 'CRM' | 'NMS') {
    this.apiType = apiType;
    
    const baseConfig: AxiosRequestConfig = {
      baseURL: apiType === 'CRM' ? config.crm.url : config.nms.url,
      httpsAgent,
      timeout: 30000, // 30 seconds
      headers: {
        'Content-Type': 'application/json',
      },
    };

    // Set authentication header based on API type
    if (apiType === 'CRM') {
      baseConfig.headers!['X-Auth-App-Key'] = config.crm.apiKey;
    } else {
      // For NMS, we'll need to login first to get token
      // This will be handled in a separate auth method
      baseConfig.headers!['x-auth-token'] = config.nms.apiKey;
    }

    this.client = axios.create(baseConfig);

    // Add request interceptor for logging
    this.client.interceptors.request.use(
      (config) => {
        logger.debug('API request', {
          method: config.method,
          url: config.url,
          params: config.params,
          data: config.data,
        });
        return config;
      },
      (error) => {
        logger.error('Request interceptor error', error);
        return Promise.reject(error);
      }
    );

    // Add response interceptor for logging and error handling
    this.client.interceptors.response.use(
      (response) => {
        const duration = response.config.metadata?.startTime
          ? Date.now() - response.config.metadata.startTime
          : undefined;
        
        logAPICall(
          response.config.method?.toUpperCase() || 'GET',
          response.config.url || '',
          response.status,
          duration
        );
        
        return response;
      },
      (error: AxiosError) => {
        const duration = error.config?.metadata?.startTime
          ? Date.now() - error.config.metadata.startTime
          : undefined;
        
        logAPICall(
          error.config?.method?.toUpperCase() || 'GET',
          error.config?.url || '',
          error.response?.status,
          duration,
          error
        );
        
        return Promise.reject(this.transformError(error));
      }
    );
  }

  // Transform Axios error to our APIError format
  private transformError(error: AxiosError): APIError {
    if (error.response) {
      // Server responded with error
      return {
        code: `${this.apiType}_${error.response.status}`,
        message: error.response.data?.message || error.message,
        details: error.response.data,
      };
    } else if (error.request) {
      // Request made but no response
      return {
        code: `${this.apiType}_NETWORK_ERROR`,
        message: 'Network error - no response from server',
        details: { originalError: error.message },
      };
    } else {
      // Request setup error
      return {
        code: `${this.apiType}_REQUEST_ERROR`,
        message: error.message,
        details: { originalError: error },
      };
    }
  }

  // Generate cache key
  private getCacheKey(method: string, url: string, params?: any): string {
    return `${this.apiType}:${method}:${url}:${JSON.stringify(params || {})}`;
  }

  // Retry logic with exponential backoff
  private async retryRequest<T>(
    requestFn: () => Promise<T>,
    attempt = 1
  ): Promise<T> {
    try {
      return await requestFn();
    } catch (error: any) {
      const isRetryableError = this.isRetryableError(error);
      
      if (!isRetryableError || attempt >= config.retry.maxRetries) {
        throw error;
      }

      const delay = Math.min(
        config.retry.initialDelay * Math.pow(config.retry.backoffMultiplier, attempt - 1),
        config.retry.maxDelay
      );

      logger.warn(`Request failed, retrying in ${delay}ms (attempt ${attempt}/${config.retry.maxRetries})`, {
        apiType: this.apiType,
        error: error.message,
        attempt,
      });

      await this.sleep(delay);
      return this.retryRequest(requestFn, attempt + 1);
    }
  }

  // Check if error is retryable
  private isRetryableError(error: any): boolean {
    // Network errors (no response from server)
    if (error.code === 'ECONNREFUSED' || error.code === 'ENOTFOUND' || error.code === 'ETIMEDOUT') {
      return true;
    }
    
    // HTTP status codes that should be retried
    if (error.response?.status) {
      const status = error.response.status;
      return status >= 500 || status === 429; // Server errors and rate limiting
    }

    return false;
  }

  // Sleep utility
  private sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  // Calculate response size in bytes
  private getResponseSizeBytes(data: any): number {
    return Buffer.byteLength(JSON.stringify(data), 'utf8');
  }

  // Truncate large arrays while preserving structure
  private truncateResponse(data: any): { data: any; wasTruncated: boolean; originalCount: number } {
    if (Array.isArray(data)) {
      const originalCount = data.length;
      if (originalCount > config.responseSize.truncateLimit) {
        return {
          data: data.slice(0, config.responseSize.truncateLimit),
          wasTruncated: true,
          originalCount,
        };
      }
    } else if (data && typeof data === 'object') {
      // Handle nested objects with arrays
      const result = { ...data };
      let wasTruncated = false;
      let originalCount = 0;

      for (const [key, value] of Object.entries(result)) {
        if (Array.isArray(value)) {
          originalCount = value.length;
          if (originalCount > config.responseSize.truncateLimit) {
            result[key] = value.slice(0, config.responseSize.truncateLimit);
            wasTruncated = true;
            break; // Only truncate the first large array found
          }
        }
      }

      return { data: result, wasTruncated, originalCount };
    }

    return { data, wasTruncated: false, originalCount: 0 };
  }

  // Process response with size management
  private processResponse<T>(data: T): T {
    const sizeBytes = this.getResponseSizeBytes(data);
    
    // Log size warnings
    if (sizeBytes >= config.responseSize.warnThresholdBytes) {
      logger.warn('Large response detected', {
        apiType: this.apiType,
        sizeBytes,
        sizeMB: (sizeBytes / 1024 / 1024).toFixed(2),
        threshold: (config.responseSize.warnThresholdBytes / 1024 / 1024).toFixed(2),
      });
    }

    // Truncate if too large
    if (sizeBytes >= config.responseSize.maxSizeBytes) {
      const { data: truncatedData, wasTruncated, originalCount } = this.truncateResponse(data);
      
      if (wasTruncated) {
        logger.warn('Response truncated due to size limit', {
          apiType: this.apiType,
          originalSizeMB: (sizeBytes / 1024 / 1024).toFixed(2),
          originalCount,
          truncatedTo: config.responseSize.truncateLimit,
          newSizeMB: (this.getResponseSizeBytes(truncatedData) / 1024 / 1024).toFixed(2),
        });

        // Add metadata about truncation
        if (typeof truncatedData === 'object' && truncatedData !== null) {
          (truncatedData as any)._metadata = {
            truncated: true,
            originalCount,
            truncatedAt: config.responseSize.truncateLimit,
            message: `Response truncated. Showing ${config.responseSize.truncateLimit} of ${originalCount} items.`,
          };
        }

        return truncatedData as T;
      }
    }

    return data;
  }

  // Main request method with caching, rate limiting, and retry logic
  async request<T>(
    method: string,
    url: string,
    data?: any,
    params?: any,
    useCache = true
  ): Promise<T> {
    const cacheKey = this.getCacheKey(method, url, params);

    // Check cache for GET requests
    if (method === 'GET' && useCache) {
      const cachedData = cache.get<T>(cacheKey);
      if (cachedData) {
        logger.debug('Cache hit', { cacheKey });
        return cachedData;
      }
    }

    // Execute request with rate limiting and retry logic
    const result = await queue.add(async () => {
      return this.retryRequest(async () => {
        const startTime = Date.now();
        
        // Add metadata for timing
        const requestConfig: AxiosRequestConfig = {
          method,
          url,
          data,
          params,
          metadata: { startTime },
        };

        const response = await this.client.request<T>(requestConfig);
        
        // Process response for size management
        const processedData = this.processResponse(response.data);
        
        // Cache successful GET requests (processed data)
        if (method === 'GET' && useCache) {
          cache.set(cacheKey, processedData);
        }

        return processedData;
      });
    });

    return result as T;
  }

  // Convenience methods
  async get<T>(url: string, params?: any, useCache = true): Promise<T> {
    return this.request<T>('GET', url, undefined, params, useCache);
  }

  async post<T>(url: string, data?: any, params?: any): Promise<T> {
    return this.request<T>('POST', url, data, params, false);
  }

  async put<T>(url: string, data?: any, params?: any): Promise<T> {
    return this.request<T>('PUT', url, data, params, false);
  }

  async patch<T>(url: string, data?: any, params?: any): Promise<T> {
    return this.request<T>('PATCH', url, data, params, false);
  }

  async delete<T>(url: string, params?: any): Promise<T> {
    return this.request<T>('DELETE', url, undefined, params, false);
  }

  // Clear cache
  clearCache(pattern?: string): void {
    if (pattern) {
      const keys = cache.keys();
      const keysToDelete = keys.filter(key => key.includes(pattern));
      cache.del(keysToDelete);
      logger.info('Cache cleared', { pattern, count: keysToDelete.length });
    } else {
      cache.flushAll();
      logger.info('All cache cleared');
    }
  }

  // Get cache statistics
  getCacheStats() {
    return {
      keys: cache.keys().length,
      hits: cache.getStats().hits,
      misses: cache.getStats().misses,
      ksize: cache.getStats().ksize,
      vsize: cache.getStats().vsize,
    };
  }

  // Get response size configuration
  getResponseSizeConfig() {
    return {
      maxSizeMB: (config.responseSize.maxSizeBytes / 1024 / 1024).toFixed(2),
      warnThresholdMB: (config.responseSize.warnThresholdBytes / 1024 / 1024).toFixed(2),
      truncateLimit: config.responseSize.truncateLimit,
    };
  }
}

// Create singleton instances
export const crmClient = new APIClient('CRM');
export const nmsClient = new APIClient('NMS');

// Export a generic client for backward compatibility
export const apiClient = crmClient;