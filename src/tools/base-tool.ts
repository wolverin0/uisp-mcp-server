import { z } from 'zod';
import { logger, logToolExecution } from '../utils/logger';

export interface ToolMetadata {
  name: string;
  description: string;
  category: 'crm' | 'nms' | 'system';
}

export abstract class BaseTool<TInput = any, TOutput = any> {
  abstract metadata: ToolMetadata;
  abstract inputSchema: z.ZodSchema<TInput>;

  async execute(params: unknown): Promise<TOutput> {
    const startTime = Date.now();
    let result: TOutput;
    let error: Error | undefined;

    try {
      // Validate input
      const validatedParams = this.inputSchema.parse(params);
      
      // Execute tool logic
      result = await this.run(validatedParams);
      
      return result;
    } catch (err) {
      error = err as Error;
      throw error;
    } finally {
      const duration = Date.now() - startTime;
      logToolExecution(
        this.metadata.name,
        params,
        result!,
        error,
        duration
      );
    }
  }

  protected abstract run(params: TInput): Promise<TOutput>;

  // Helper method for consistent error responses
  protected createErrorResponse(error: Error): any {
    return {
      success: false,
      error: {
        message: error.message,
        code: (error as any).code || 'UNKNOWN_ERROR',
      },
    };
  }

  // Helper method for consistent success responses
  protected createSuccessResponse<T>(data: T, message?: string): any {
    return {
      success: true,
      data,
      message,
    };
  }
}