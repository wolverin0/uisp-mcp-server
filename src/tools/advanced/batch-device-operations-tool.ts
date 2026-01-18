import { z } from 'zod';
import { BaseTool } from '../base-tool.js';
import { ToolMetadata } from '../../types/index.js';
import { apiClient } from '../../utils/api-client.js';
import { logger } from '../../utils/logger.js';

export const batchDeviceOperationsSchema = z.object({
  operations: z.array(z.object({
    deviceId: z.string().describe('Device ID'),
    action: z.enum(['restart', 'update_firmware', 'backup_config', 'restore_config']).describe('Operation to perform'),
    firmwareUrl: z.string().optional().describe('Firmware URL (for update_firmware)'),
    configBackupId: z.string().optional().describe('Config backup ID (for restore_config)'),
    delay: z.number().min(0).default(0).describe('Delay in seconds before operation'),
  })).min(1).max(20).describe('Array of device operations (max 20)'),
  sequential: z.boolean().default(true).describe('Execute operations sequentially'),
  continueOnError: z.boolean().default(true).describe('Continue with remaining operations on error'),
});

type BatchDeviceOperationsInput = z.infer<typeof batchDeviceOperationsSchema>;

interface OperationResult {
  deviceId: string;
  action: string;
  success: boolean;
  startTime: string;
  endTime?: string;
  duration?: number;
  details?: any;
  error?: string;
}

export class BatchDeviceOperationsTool extends BaseTool<BatchDeviceOperationsInput> {
  metadata: ToolMetadata = {
    name: 'uisp_batch_device_operations',
    description: 'Perform batch operations on multiple devices (restart, firmware update, backup/restore)',
  };

  inputSchema = batchDeviceOperationsSchema;

  protected async run(params: BatchDeviceOperationsInput): Promise<any> {
    logger.info('Processing batch device operations', { 
      count: params.operations.length,
      sequential: params.sequential,
    });
    
    const results: OperationResult[] = [];
    let processed = 0;
    let successful = 0;
    let failed = 0;

    if (params.sequential) {
      // Sequential execution
      for (const operation of params.operations) {
        const result = await this.executeOperation(operation);
        results.push(result);
        
        if (result.success) {
          successful++;
        } else {
          failed++;
          if (!params.continueOnError) {
            logger.info('Stopping batch due to error');
            break;
          }
        }
        
        processed++;
      }
    } else {
      // Parallel execution with concurrency limit
      const concurrencyLimit = 5;
      const chunks = this.chunkArray(params.operations, concurrencyLimit);
      
      for (const chunk of chunks) {
        const chunkResults = await Promise.all(
          chunk.map(operation => this.executeOperation(operation))
        );
        
        results.push(...chunkResults);
        
        chunkResults.forEach(result => {
          if (result.success) {
            successful++;
          } else {
            failed++;
          }
          processed++;
        });
        
        if (failed > 0 && !params.continueOnError) {
          logger.info('Stopping batch due to error');
          break;
        }
      }
    }

    return {
      success: failed === 0,
      summary: {
        total: params.operations.length,
        processed,
        successful,
        failed,
        averageDuration: this.calculateAverageDuration(results),
      },
      results,
    };
  }

  private async executeOperation(operation: any): Promise<OperationResult> {
    const startTime = new Date().toISOString();
    const result: OperationResult = {
      deviceId: operation.deviceId,
      action: operation.action,
      success: false,
      startTime,
    };

    try {
      // Apply delay if specified
      if (operation.delay > 0) {
        logger.info(`Waiting ${operation.delay}s before ${operation.action} on ${operation.deviceId}`);
        await new Promise(resolve => setTimeout(resolve, operation.delay * 1000));
      }

      // Get device info first
      const device = await apiClient.request('GET', `/devices/${operation.deviceId}`, {}, {}, false);
      
      switch (operation.action) {
        case 'restart':
          await apiClient.request('POST', `/devices/${operation.deviceId}/restart`, {}, {}, false);
          result.details = { message: 'Device restart initiated' };
          break;

        case 'update_firmware':
          if (!operation.firmwareUrl) {
            throw new Error('firmwareUrl is required for firmware updates');
          }
          
          await apiClient.request('POST', `/devices/${operation.deviceId}/firmware-upgrade`, {
            firmwareUrl: operation.firmwareUrl,
          }, {}, false);
          
          result.details = { 
            message: 'Firmware update initiated',
            firmwareUrl: operation.firmwareUrl,
          };
          break;

        case 'backup_config':
          const backup = await apiClient.request('POST', `/devices/${operation.deviceId}/backup`, {}, {}, false);
          result.details = { 
            message: 'Configuration backup created',
            backupId: backup.id,
            backupSize: backup.size,
          };
          break;

        case 'restore_config':
          if (!operation.configBackupId) {
            throw new Error('configBackupId is required for config restore');
          }
          
          await apiClient.request('POST', `/devices/${operation.deviceId}/restore`, {
            backupId: operation.configBackupId,
          }, {}, false);
          
          result.details = { 
            message: 'Configuration restore initiated',
            backupId: operation.configBackupId,
          };
          break;
      }

      result.success = true;
      result.endTime = new Date().toISOString();
      result.duration = new Date(result.endTime).getTime() - new Date(startTime).getTime();
      
    } catch (error: any) {
      logger.error(`Failed to execute ${operation.action} on device ${operation.deviceId}`, error);
      result.error = error.message;
      result.endTime = new Date().toISOString();
      result.duration = new Date(result.endTime).getTime() - new Date(startTime).getTime();
    }

    return result;
  }

  private chunkArray<T>(array: T[], size: number): T[][] {
    const chunks: T[][] = [];
    for (let i = 0; i < array.length; i += size) {
      chunks.push(array.slice(i, i + size));
    }
    return chunks;
  }

  private calculateAverageDuration(results: OperationResult[]): number {
    const durations = results.filter(r => r.duration).map(r => r.duration!);
    if (durations.length === 0) return 0;
    return Math.round(durations.reduce((sum, d) => sum + d, 0) / durations.length);
  }
}