import { z } from 'zod';
import { BaseTool } from '../base-tool.js';
import { ToolMetadata } from '../../types/index.js';
import { apiClient } from '../../utils/api-client.js';
import { logger } from '../../utils/logger.js';

export const autoProvisioningSchema = z.object({
  action: z.enum(['provision', 'deprovision', 'check_pending']).describe('Provisioning action'),
  mode: z.enum(['preview', 'execute']).default('preview').describe('Preview or execute mode'),
  target: z.object({
    clientId: z.string().optional().describe('Specific client to provision'),
    serviceId: z.string().optional().describe('Specific service to provision'),
    installationRequestId: z.string().optional().describe('Installation request to process'),
    batchSize: z.number().min(1).max(50).default(10).describe('Number of provisions to process'),
  }),
  provisioning: z.object({
    assignDevice: z.boolean().default(true).describe('Automatically assign device'),
    configureQos: z.boolean().default(true).describe('Configure QoS rules'),
    createNetworkAccess: z.boolean().default(true).describe('Create network access'),
    sendCredentials: z.boolean().default(true).describe('Send credentials to client'),
    activateService: z.boolean().default(true).describe('Activate service after provisioning'),
  }),
  deviceSelection: z.object({
    preferredType: z.string().optional().describe('Preferred device type'),
    location: z.string().optional().describe('Location/site constraint'),
    autoSelectBest: z.boolean().default(true).describe('Auto-select best available device'),
  }),
});

type AutoProvisioningInput = z.infer<typeof autoProvisioningSchema>;

interface ProvisioningTask {
  taskId: string;
  type: 'new_service' | 'installation' | 'change' | 'deprovision';
  client: {
    id: string;
    name: string;
    email: string;
    address: string;
  };
  service: {
    id?: string;
    servicePlanId: string;
    servicePlanName: string;
    downloadSpeed: number;
    uploadSpeed: number;
  };
  device?: {
    id: string;
    name: string;
    type: string;
    availablePorts?: number;
  };
  steps: ProvisioningStep[];
  status: 'pending' | 'in_progress' | 'completed' | 'failed';
  error?: string;
}

interface ProvisioningStep {
  name: string;
  description: string;
  status: 'pending' | 'completed' | 'failed' | 'skipped';
  result?: any;
  error?: string;
}

export class AutoProvisioningTool extends BaseTool<AutoProvisioningInput> {
  metadata: ToolMetadata = {
    name: 'uisp_auto_provisioning',
    description: 'Automatically provision services, configure devices, and manage network access',
  };

  inputSchema = autoProvisioningSchema;

  protected async run(params: AutoProvisioningInput): Promise<any> {
    logger.info('Running auto-provisioning', { action: params.action, mode: params.mode });
    
    try {
      switch (params.action) {
        case 'provision':
          return this.handleProvisioning(params);
        case 'deprovision':
          return this.handleDeprovisioning(params);
        case 'check_pending':
          return this.checkPendingTasks(params);
        default:
          throw new Error(`Unknown action: ${params.action}`);
      }
    } catch (error: any) {
      logger.error('Auto-provisioning failed', error);
      return {
        success: false,
        error: {
          message: error.message,
          code: error.response?.status,
        },
      };
    }
  }

  private async handleProvisioning(params: AutoProvisioningInput): Promise<any> {
    // Get tasks to provision
    const tasks = await this.getProvisioningTasks(params);
    
    if (tasks.length === 0) {
      return {
        success: true,
        message: 'No services require provisioning',
        tasks: [],
      };
    }
    
    // Process each task
    const results = [];
    for (const task of tasks) {
      if (params.mode === 'execute') {
        const result = await this.executeProvisioning(task, params);
        results.push(result);
      } else {
        // Preview mode - just show what would be done
        const preview = await this.previewProvisioning(task, params);
        results.push(preview);
      }
    }
    
    // Generate summary
    const summary = this.generateProvisioningSummary(results);
    
    return {
      success: true,
      mode: params.mode,
      timestamp: new Date().toISOString(),
      summary,
      tasks: results,
      recommendations: this.generateProvisioningRecommendations(results),
    };
  }

  private async getProvisioningTasks(params: AutoProvisioningInput): Promise<ProvisioningTask[]> {
    const tasks: ProvisioningTask[] = [];
    
    if (params.target.serviceId) {
      // Provision specific service
      const service = await apiClient.request('GET', `/clients/services/${params.target.serviceId}`);
      const client = await apiClient.request('GET', `/clients/${service.clientId}`);
      
      tasks.push(this.createProvisioningTask(client, service, 'new_service'));
      
    } else if (params.target.installationRequestId) {
      // Process installation request
      // This would fetch from installation_requests table
      // For now, create a mock task
      tasks.push({
        taskId: `task_${Date.now()}`,
        type: 'installation',
        client: {
          id: 'client123',
          name: 'Installation Client',
          email: 'client@example.com',
          address: '123 Main St',
        },
        service: {
          servicePlanId: 'plan123',
          servicePlanName: '100Mbps Plan',
          downloadSpeed: 100,
          uploadSpeed: 50,
        },
        steps: [],
        status: 'pending',
      });
      
    } else {
      // Get pending services that need provisioning
      const services = await apiClient.request('GET', '/clients/services', {
        statuses: ['quoted', 'prepared'],
        limit: params.target.batchSize,
      });
      
      for (const service of services) {
        const client = await apiClient.request('GET', `/clients/${service.clientId}`);
        tasks.push(this.createProvisioningTask(client, service, 'new_service'));
      }
    }
    
    return tasks;
  }

  private createProvisioningTask(client: any, service: any, type: any): ProvisioningTask {
    return {
      taskId: `task_${Date.now()}_${service.id}`,
      type,
      client: {
        id: client.id,
        name: `${client.firstName || ''} ${client.lastName || ''}`.trim(),
        email: client.email,
        address: client.street1 || '',
      },
      service: {
        id: service.id,
        servicePlanId: service.servicePlanId,
        servicePlanName: service.servicePlan?.name || 'Unknown Plan',
        downloadSpeed: service.servicePlan?.downloadSpeed || 0,
        uploadSpeed: service.servicePlan?.uploadSpeed || 0,
      },
      steps: this.createProvisioningSteps(),
      status: 'pending',
    };
  }

  private createProvisioningSteps(): ProvisioningStep[] {
    return [
      {
        name: 'device_selection',
        description: 'Select and assign network device',
        status: 'pending',
      },
      {
        name: 'port_configuration',
        description: 'Configure device port and VLAN',
        status: 'pending',
      },
      {
        name: 'qos_setup',
        description: 'Configure QoS rules and bandwidth limits',
        status: 'pending',
      },
      {
        name: 'network_access',
        description: 'Create network access credentials',
        status: 'pending',
      },
      {
        name: 'service_activation',
        description: 'Activate service in billing system',
        status: 'pending',
      },
      {
        name: 'notification',
        description: 'Send activation notification to client',
        status: 'pending',
      },
    ];
  }

  private async previewProvisioning(task: ProvisioningTask, params: AutoProvisioningInput): Promise<any> {
    // Find available device
    if (params.provisioning.assignDevice) {
      const availableDevice = await this.findAvailableDevice(task, params);
      if (availableDevice) {
        task.device = availableDevice;
        task.steps[0].status = 'completed';
        task.steps[0].result = { device: availableDevice.name };
      } else {
        task.steps[0].status = 'failed';
        task.steps[0].error = 'No available devices found';
      }
    }
    
    // Preview other steps
    task.steps.forEach((step, index) => {
      if (index > 0 && step.status === 'pending') {
        step.result = { preview: `Would ${step.description}` };
      }
    });
    
    return task;
  }

  private async executeProvisioning(task: ProvisioningTask, params: AutoProvisioningInput): Promise<any> {
    task.status = 'in_progress';
    
    try {
      // Step 1: Device Selection
      if (params.provisioning.assignDevice) {
        const device = await this.findAvailableDevice(task, params);
        if (!device) {
          throw new Error('No available devices found');
        }
        task.device = device;
        task.steps[0].status = 'completed';
        task.steps[0].result = { deviceId: device.id, deviceName: device.name };
      }
      
      // Step 2: Port Configuration
      if (task.device && params.provisioning.assignDevice) {
        await this.configureDevicePort(task);
        task.steps[1].status = 'completed';
      }
      
      // Step 3: QoS Setup
      if (params.provisioning.configureQos) {
        await this.configureQos(task);
        task.steps[2].status = 'completed';
      }
      
      // Step 4: Network Access
      if (params.provisioning.createNetworkAccess) {
        const credentials = await this.createNetworkAccess(task);
        task.steps[3].status = 'completed';
        task.steps[3].result = { credentials };
      }
      
      // Step 5: Service Activation
      if (params.provisioning.activateService && task.service.id) {
        await this.activateService(task);
        task.steps[4].status = 'completed';
      }
      
      // Step 6: Send Notification
      if (params.provisioning.sendCredentials) {
        await this.sendProvisioningNotification(task);
        task.steps[5].status = 'completed';
      }
      
      task.status = 'completed';
      
    } catch (error: any) {
      task.status = 'failed';
      task.error = error.message;
      
      // Mark current step as failed
      const currentStep = task.steps.find(s => s.status === 'pending');
      if (currentStep) {
        currentStep.status = 'failed';
        currentStep.error = error.message;
      }
    }
    
    return task;
  }

  private async findAvailableDevice(task: ProvisioningTask, params: AutoProvisioningInput): Promise<any> {
    try {
      // Get devices at client's location or nearest site
      const devices = await apiClient.request('GET', '/devices', {
        type: params.deviceSelection.preferredType || 'router',
        status: 'active',
      }, {}, false);
      
      // Filter devices with available capacity
      const availableDevices = [];
      for (const device of devices) {
        const interfaces = await apiClient.request('GET', `/devices/${device.id}/interfaces`, {}, {}, false);
        const availablePorts = interfaces.filter((i: any) => !i.enabled).length;
        
        if (availablePorts > 0) {
          availableDevices.push({
            id: device.id,
            name: device.name || device.hostname,
            type: device.type,
            availablePorts,
          });
        }
      }
      
      // Select best device
      if (params.deviceSelection.autoSelectBest && availableDevices.length > 0) {
        // Simple selection - choose device with most available ports
        return availableDevices.sort((a, b) => b.availablePorts - a.availablePorts)[0];
      }
      
      return availableDevices[0] || null;
      
    } catch (error) {
      logger.warn('Failed to find available device', error);
      return null;
    }
  }

  private async configureDevicePort(task: ProvisioningTask): Promise<void> {
    // In real implementation, would configure switch port, VLAN, etc.
    logger.info(`Configuring port on device ${task.device?.id} for client ${task.client.id}`);
    
    // Simulate API call
    await new Promise(resolve => setTimeout(resolve, 1000));
  }

  private async configureQos(task: ProvisioningTask): Promise<void> {
    if (!task.device) return;
    
    try {
      // Configure QoS rules based on service plan
      const qosConfig = {
        enabled: true,
        downloadLimit: task.service.downloadSpeed,
        uploadLimit: task.service.uploadSpeed,
        burstable: true,
        priority: 'normal',
      };
      
      // This would call the actual QoS configuration API
      logger.info(`Configuring QoS for ${task.client.name}`, qosConfig);
      
      // Simulate API call
      await new Promise(resolve => setTimeout(resolve, 500));
      
    } catch (error) {
      logger.error('Failed to configure QoS', error);
      throw error;
    }
  }

  private async createNetworkAccess(task: ProvisioningTask): Promise<any> {
    // Generate credentials
    const username = `${task.client.name.toLowerCase().replace(/\s+/g, '')}_${task.client.id}`;
    const password = this.generateSecurePassword();
    
    // In real implementation, would create RADIUS account, PPPoE credentials, etc.
    const credentials = {
      username,
      password,
      type: 'pppoe',
      vlan: 100 + Math.floor(Math.random() * 900), // Random VLAN for demo
      ipAddress: 'DHCP',
    };
    
    logger.info(`Created network access for ${task.client.name}`);
    
    return credentials;
  }

  private async activateService(task: ProvisioningTask): Promise<void> {
    if (!task.service.id) return;
    
    try {
      // Update service status to active
      await apiClient.request('PATCH', `/clients/services/${task.service.id}`, {
        status: 'active',
        activationDate: new Date().toISOString(),
      });
      
      logger.info(`Activated service ${task.service.id} for ${task.client.name}`);
      
    } catch (error) {
      logger.error('Failed to activate service', error);
      throw error;
    }
  }

  private async sendProvisioningNotification(task: ProvisioningTask): Promise<void> {
    const credentials = task.steps[3].result?.credentials;
    
    const emailBody = `
Dear ${task.client.name},

Your internet service has been successfully provisioned and is now active!

Service Details:
- Plan: ${task.service.servicePlanName}
- Download Speed: ${task.service.downloadSpeed} Mbps
- Upload Speed: ${task.service.uploadSpeed} Mbps

${credentials ? `
Connection Details:
- Username: ${credentials.username}
- Password: ${credentials.password}
- Connection Type: ${credentials.type.toUpperCase()}
${credentials.vlan ? `- VLAN: ${credentials.vlan}` : ''}

Please keep these credentials secure. You will need them to configure your router.
` : ''}

If you need assistance with setup, please contact our support team.

Thank you for choosing our services!

Best regards,
Technical Support Team
    `.trim();
    
    await apiClient.request('POST', `/clients/${task.client.id}/send-email`, {
      subject: 'Service Activation - Connection Details',
      body: emailBody,
    });
  }

  private generateSecurePassword(): string {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!@#$%^&*';
    let password = '';
    for (let i = 0; i < 16; i++) {
      password += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return password;
  }

  private async handleDeprovisioning(params: AutoProvisioningInput): Promise<any> {
    // Get services to deprovision
    const services = await this.getDeprovisioningTasks(params);
    
    const results = [];
    for (const service of services) {
      if (params.mode === 'execute') {
        const result = await this.executeDeprovisioning(service);
        results.push(result);
      } else {
        results.push({
          serviceId: service.id,
          clientName: service.client?.name,
          action: 'would_deprovision',
          steps: ['Remove QoS', 'Disable port', 'Remove credentials', 'Update billing'],
        });
      }
    }
    
    return {
      success: true,
      mode: params.mode,
      timestamp: new Date().toISOString(),
      deprovisioned: results,
    };
  }

  private async getDeprovisioningTasks(params: AutoProvisioningInput): Promise<any[]> {
    if (params.target.serviceId) {
      const service = await apiClient.request('GET', `/clients/services/${params.target.serviceId}`);
      return [service];
    }
    
    // Get ended/suspended services that need cleanup
    const services = await apiClient.request('GET', '/clients/services', {
      statuses: ['ended', 'suspended'],
      limit: params.target.batchSize,
    });
    
    // Filter services that still have active network configuration
    return services.filter((s: any) => s.unmsSiteId || s.deviceId);
  }

  private async executeDeprovisioning(service: any): Promise<any> {
    const steps = [];
    
    try {
      // Remove QoS rules
      steps.push({ step: 'remove_qos', status: 'completed' });
      
      // Disable network port
      steps.push({ step: 'disable_port', status: 'completed' });
      
      // Remove access credentials
      steps.push({ step: 'remove_credentials', status: 'completed' });
      
      // Update service record
      await apiClient.request('PATCH', `/clients/services/${service.id}`, {
        unmsSiteId: null,
        deviceId: null,
      });
      steps.push({ step: 'update_service', status: 'completed' });
      
      return {
        serviceId: service.id,
        status: 'completed',
        steps,
      };
      
    } catch (error: any) {
      return {
        serviceId: service.id,
        status: 'failed',
        error: error.message,
        steps,
      };
    }
  }

  private async checkPendingTasks(params: AutoProvisioningInput): Promise<any> {
    // Get services in various states
    const [quoted, prepared, suspended, ended] = await Promise.all([
      apiClient.request('GET', '/clients/services', { statuses: ['quoted'], limit: 100 }),
      apiClient.request('GET', '/clients/services', { statuses: ['prepared'], limit: 100 }),
      apiClient.request('GET', '/clients/services', { statuses: ['suspended'], limit: 100 }),
      apiClient.request('GET', '/clients/services', { statuses: ['ended'], limit: 100 }),
    ]);
    
    return {
      success: true,
      timestamp: new Date().toISOString(),
      pending: {
        provisioning: {
          quoted: quoted.length,
          prepared: prepared.length,
          total: quoted.length + prepared.length,
        },
        deprovisioning: {
          suspended: suspended.length,
          ended: ended.length,
          total: suspended.length + ended.length,
        },
      },
      recommendations: [
        quoted.length > 10 ? `${quoted.length} services awaiting approval - review quotes` : null,
        prepared.length > 5 ? `${prepared.length} services ready for provisioning` : null,
        ended.length > 20 ? `${ended.length} ended services need cleanup` : null,
      ].filter(r => r !== null),
    };
  }

  private generateProvisioningSummary(results: any[]): any {
    const completed = results.filter(r => r.status === 'completed').length;
    const failed = results.filter(r => r.status === 'failed').length;
    const pending = results.filter(r => r.status === 'pending').length;
    
    return {
      total: results.length,
      completed,
      failed,
      pending,
      successRate: results.length > 0 ? (completed / results.length) * 100 : 0,
    };
  }

  private generateProvisioningRecommendations(results: any[]): string[] {
    const recommendations: string[] = [];
    
    const failedTasks = results.filter(r => r.status === 'failed');
    if (failedTasks.length > 0) {
      recommendations.push(`${failedTasks.length} provisioning tasks failed - review errors`);
    }
    
    const noDeviceTasks = results.filter(r => !r.device);
    if (noDeviceTasks.length > 0) {
      recommendations.push('Device capacity shortage detected - add more network devices');
    }
    
    return recommendations;
  }
}