import { z } from 'zod';
import { BaseTool, ToolMetadata } from '../base-tool';
import { crmClient } from '../../utils/api-client';
import { Client } from '../../types';

const inputSchema = z.object({
  clientId: z.number().positive(),
  updates: z.object({
    firstName: z.string().optional(),
    lastName: z.string().optional(),
    companyName: z.string().optional(),
    email: z.string().email().optional(),
    phone: z.string().optional(),
    street1: z.string().optional(),
    street2: z.string().optional(),
    city: z.string().optional(),
    countryId: z.number().optional(),
    stateId: z.number().optional(),
    zipCode: z.string().optional(),
    note: z.string().optional(),
    sendInvoiceByPost: z.boolean().optional(),
  }),
});

type Input = z.infer<typeof inputSchema>;

interface Output {
  success: boolean;
  client?: Client;
  error?: {
    message: string;
    code: string;
  };
}

export class UpdateClientTool extends BaseTool<Input, Output> {
  metadata: ToolMetadata = {
    name: 'uisp_update_client',
    description: 'Update client information',
    category: 'crm',
  };

  inputSchema = inputSchema;

  protected async run(params: Input): Promise<Output> {
    try {
      // Update client
      const updatedClient = await crmClient.patch<Client>(
        `/clients/${params.clientId}`,
        params.updates
      );

      return {
        success: true,
        client: updatedClient,
      };
    } catch (error: any) {
      if (error.code === 'CRM_404') {
        return {
          success: false,
          error: {
            message: `Client with ID ${params.clientId} not found`,
            code: 'CLIENT_NOT_FOUND',
          },
        };
      }

      if (error.code === 'CRM_422') {
        return {
          success: false,
          error: {
            message: 'Validation error: ' + (error.details?.message || 'Invalid data provided'),
            code: 'VALIDATION_ERROR',
          },
        };
      }

      return {
        success: false,
        error: {
          message: error.message || 'Failed to update client',
          code: error.code || 'UPDATE_CLIENT_ERROR',
        },
      };
    }
  }
}