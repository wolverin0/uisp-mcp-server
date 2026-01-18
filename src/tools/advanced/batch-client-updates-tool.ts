import { z } from 'zod';
import { BaseTool } from '../base-tool.js';
import { ToolMetadata } from '../../types/index.js';
import { apiClient } from '../../utils/api-client.js';
import { logger } from '../../utils/logger.js';

export const batchClientUpdatesSchema = z.object({
  updates: z.array(z.object({
    clientId: z.string().describe('Client ID'),
    fields: z.object({
      firstName: z.string().optional(),
      lastName: z.string().optional(),
      email: z.string().email().optional(),
      phone: z.string().optional(),
      street1: z.string().optional(),
      street2: z.string().optional(),
      city: z.string().optional(),
      zipCode: z.string().optional(),
      note: z.string().optional(),
      tags: z.array(z.string()).optional(),
      customAttributes: z.record(z.any()).optional(),
    }).describe('Fields to update'),
  })).min(1).max(100).describe('Array of client updates (max 100)'),
  validateOnly: z.boolean().default(false).describe('Only validate without applying changes'),
});

type BatchClientUpdatesInput = z.infer<typeof batchClientUpdatesSchema>;

interface UpdateResult {
  clientId: string;
  success: boolean;
  fieldsUpdated?: string[];
  validationErrors?: string[];
  error?: string;
}

export class BatchClientUpdatesTool extends BaseTool<BatchClientUpdatesInput> {
  metadata: ToolMetadata = {
    name: 'uisp_batch_update_clients',
    description: 'Update multiple client records in batch with validation',
  };

  inputSchema = batchClientUpdatesSchema;

  protected async run(params: BatchClientUpdatesInput): Promise<any> {
    logger.info('Processing batch client updates', { 
      count: params.updates.length,
      validateOnly: params.validateOnly,
    });
    
    const results: UpdateResult[] = [];
    let processed = 0;
    let successful = 0;
    let failed = 0;
    const validationErrors: Array<{ clientId: string; errors: string[] }> = [];

    // Validation phase
    for (const update of params.updates) {
      const errors = await this.validateUpdate(update);
      if (errors.length > 0) {
        validationErrors.push({ clientId: update.clientId, errors });
      }
    }

    if (params.validateOnly) {
      return {
        success: validationErrors.length === 0,
        validationMode: true,
        validationErrors,
        summary: {
          total: params.updates.length,
          valid: params.updates.length - validationErrors.length,
          invalid: validationErrors.length,
        },
      };
    }

    // If validation passed and not in validateOnly mode, proceed with updates
    if (validationErrors.length > 0) {
      return {
        success: false,
        error: 'Validation failed for some updates',
        validationErrors,
      };
    }

    // Update phase
    for (const update of params.updates) {
      try {
        // Build update payload
        const updatePayload: any = {};
        const fieldsUpdated: string[] = [];

        // Map fields to API format
        if (update.fields.firstName !== undefined) {
          updatePayload.firstName = update.fields.firstName;
          fieldsUpdated.push('firstName');
        }
        if (update.fields.lastName !== undefined) {
          updatePayload.lastName = update.fields.lastName;
          fieldsUpdated.push('lastName');
        }
        if (update.fields.email !== undefined) {
          updatePayload.email = update.fields.email;
          fieldsUpdated.push('email');
        }
        if (update.fields.phone !== undefined) {
          updatePayload.phone = update.fields.phone;
          fieldsUpdated.push('phone');
        }
        if (update.fields.street1 !== undefined) {
          updatePayload.street1 = update.fields.street1;
          fieldsUpdated.push('street1');
        }
        if (update.fields.street2 !== undefined) {
          updatePayload.street2 = update.fields.street2;
          fieldsUpdated.push('street2');
        }
        if (update.fields.city !== undefined) {
          updatePayload.city = update.fields.city;
          fieldsUpdated.push('city');
        }
        if (update.fields.zipCode !== undefined) {
          updatePayload.zipCode = update.fields.zipCode;
          fieldsUpdated.push('zipCode');
        }
        if (update.fields.note !== undefined) {
          updatePayload.note = update.fields.note;
          fieldsUpdated.push('note');
        }
        if (update.fields.customAttributes !== undefined) {
          updatePayload.attributes = update.fields.customAttributes;
          fieldsUpdated.push('customAttributes');
        }

        // Update client
        await apiClient.request('PATCH', `/clients/${update.clientId}`, updatePayload);

        // Update tags if provided
        if (update.fields.tags !== undefined) {
          await apiClient.request('PUT', `/clients/${update.clientId}/tags`, update.fields.tags);
          fieldsUpdated.push('tags');
        }

        results.push({
          clientId: update.clientId,
          success: true,
          fieldsUpdated,
        });
        
        successful++;
      } catch (error: any) {
        logger.error(`Failed to update client ${update.clientId}`, error);
        
        results.push({
          clientId: update.clientId,
          success: false,
          error: error.message,
        });
        
        failed++;
      }
      
      processed++;
      
      // Add delay between operations
      if (processed < params.updates.length) {
        await new Promise(resolve => setTimeout(resolve, 100));
      }
    }

    return {
      success: failed === 0,
      summary: {
        total: params.updates.length,
        processed,
        successful,
        failed,
      },
      results,
    };
  }

  private async validateUpdate(update: { clientId: string; fields: any }): Promise<string[]> {
    const errors: string[] = [];

    try {
      // Check if client exists
      await apiClient.request('GET', `/clients/${update.clientId}`);
    } catch (error) {
      errors.push(`Client ${update.clientId} not found`);
      return errors;
    }

    // Validate email format
    if (update.fields.email && !this.isValidEmail(update.fields.email)) {
      errors.push('Invalid email format');
    }

    // Validate phone format
    if (update.fields.phone && !this.isValidPhone(update.fields.phone)) {
      errors.push('Invalid phone format');
    }

    // Check for required fields that shouldn't be empty
    if (update.fields.firstName === '') {
      errors.push('First name cannot be empty');
    }
    if (update.fields.lastName === '') {
      errors.push('Last name cannot be empty');
    }

    return errors;
  }

  private isValidEmail(email: string): boolean {
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    return emailRegex.test(email);
  }

  private isValidPhone(phone: string): boolean {
    // Basic phone validation - adjust based on your requirements
    const phoneRegex = /^\+?[1-9]\d{7,14}$/;
    return phoneRegex.test(phone.replace(/[\s()-]/g, ''));
  }
}