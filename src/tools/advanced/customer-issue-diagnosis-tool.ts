import { z } from 'zod';
import { BaseTool } from '../base-tool.js';
import { ToolMetadata } from '../../types/index.js';
import { nmsClient, crmClient } from '../../utils/api-client.js';
import { logger } from '../../utils/logger.js';

export const customerIssueDiagnosisSchema = z.object({
  // Customer identification
  phone: z.string().optional().describe('Customer phone number (format: +549XXXXXXXXXX)'),
  clientId: z.number().optional().describe('CRM Client ID'),
  clientName: z.string().optional().describe('Customer name for search'),
  
  // Issue details
  issueType: z.enum(['slow_internet', 'no_internet', 'intermittent', 'general']).default('general'),
  issueDescription: z.string().optional().describe('Customer complaint description'),
  reportedTime: z.string().optional().describe('When issue was reported (ISO timestamp)'),
  
  // Analysis options
  includeRFMetrics: z.boolean().default(true).describe('Include detailed RF analysis'),
  checkHistoricalData: z.boolean().default(true).describe('Compare with historical performance'),
  generateCustomerResponse: z.boolean().default(true).describe('Generate customer-friendly response'),
  createTechnicalReport: z.boolean().default(true).describe('Create detailed technical report'),
});

type CustomerIssueDiagnosisInput = z.infer<typeof customerIssueDiagnosisSchema>;

interface ClientInfo {
  id: number;
  name: string;
  phone: string;
  email?: string;
  address: string;
  servicePlan: string;
  serviceStatus: 'active' | 'suspended' | 'terminated';
  balance: number;
  lastPayment?: string;
}

interface NetworkStatus {
  deviceId: string;
  deviceName: string;
  siteId: string;
  siteName: string;
  deviceStatus: 'online' | 'offline' | 'degraded';
  lastSeen: string;
  currentOutages: any[];
  recentErrors: any[];
}

interface RFMetrics {
  snr: number;
  mcs: number;
  ccq: number;
  signal: number;
  noise: number;
  distance?: number;
  txPower: number;
  connectionStability: number;
  lastDisconnection?: string;
}

interface DiagnosisResult {
  category: 'outage' | 'performance' | 'suspension' | 'equipment' | 'no_issue' | 'unclear';
  severity: 'critical' | 'high' | 'medium' | 'low';
  confidence: number; // 0-100
  issues: string[];
  possibleCauses: string[];
  recommendations: string[];
}

interface CustomerResponse {
  message: string;
  messageType: 'immediate' | 'eta' | 'escalation';
  estimatedResolution?: string;
  actions: string[];
  escalateToTechnician: boolean;
  followUpRequired: boolean;
  ticketId?: string;
}

interface TechnicalReport {
  clientInfo: ClientInfo;
  networkStatus: NetworkStatus;
  rfMetrics?: RFMetrics;
  sectorAnalysis?: {
    clientCount: number;
    airtimeUsage: number;
    averageSnr: number;
    performanceIssues: string[];
  };
  diagnosis: DiagnosisResult;
  immediateActions: string[];
  scheduledActions: string[];
  monitoringRequired: string[];
}

interface CustomerIssueDiagnosisResult {
  success: boolean;
  timestamp: string;
  clientFound: boolean;
  customerResponse?: CustomerResponse;
  technicalReport?: TechnicalReport;
  error?: string;
}

export class CustomerIssueDiagnosisTool extends BaseTool<CustomerIssueDiagnosisInput, CustomerIssueDiagnosisResult> {
  metadata: ToolMetadata = {
    name: 'diagnose_customer_issue',
    description: 'Automatically diagnose customer connectivity issues and generate responses for WhatsApp bot integration',
    category: 'customer_support',
  };

  inputSchema = customerIssueDiagnosisSchema;

  private async findClient(input: CustomerIssueDiagnosisInput): Promise<ClientInfo | null> {
    try {
      let clientData: any = null;

      if (input.clientId) {
        const response = await crmClient.get(`/clients/${input.clientId}`);
        clientData = response.data;
      } else if (input.phone) {
        // Search by phone number
        const response = await crmClient.get('/clients', {
          params: {
            phone: input.phone.replace(/[\s\-\(\)]/g, ''), // Clean phone format
            limit: 1
          }
        });
        clientData = response.data?.[0];
      } else if (input.clientName) {
        // Search by name
        const response = await crmClient.get('/clients', {
          params: {
            query: input.clientName,
            limit: 1
          }
        });
        clientData = response.data?.[0];
      }

      if (!clientData) return null;

      // Get service details
      const servicesResponse = await crmClient.get(`/clients/${clientData.id}/services`);
      const services = servicesResponse.data || [];
      const activeService = services.find((s: any) => s.status === 'active') || services[0];

      return {
        id: clientData.id,
        name: `${clientData.user?.firstName || ''} ${clientData.user?.lastName || ''}`.trim(),
        phone: clientData.contacts?.[0]?.phone || input.phone || '',
        email: clientData.user?.email,
        address: this.formatAddress(clientData),
        servicePlan: activeService?.servicePlan?.name || 'Unknown',
        serviceStatus: activeService?.status || 'unknown',
        balance: clientData.accountOutstanding || 0,
        lastPayment: clientData.lastPaymentDate
      };
    } catch (error) {
      logger.error('Failed to find client', error);
      return null;
    }
  }

  private formatAddress(clientData: any): string {
    const addr = clientData.contacts?.[0] || {};
    return [addr.street1, addr.city, addr.state, addr.country]
      .filter(Boolean)
      .join(', ') || 'Address not available';
  }

  private async getNetworkStatus(clientInfo: ClientInfo): Promise<NetworkStatus | null> {
    try {
      // Find client's site in NMS
      const sitesResponse = await nmsClient.get('/sites', {
        params: {
          ucrmDetails: true
        }
      });

      const clientSite = sitesResponse.data.find((site: any) => 
        site.ucrm?.client?.id === clientInfo.id
      );

      if (!clientSite) {
        logger.warn(`No NMS site found for client ${clientInfo.id}`);
        return null;
      }

      // Get devices at the site
      const devicesResponse = await nmsClient.get('/devices', {
        params: {
          siteId: clientSite.identification.id
        }
      });

      const apDevice = devicesResponse.data.find((device: any) => 
        device.identification?.role === 'ap'
      );

      if (!apDevice) {
        return {
          deviceId: '',
          deviceName: 'No AP found',
          siteId: clientSite.identification.id,
          siteName: clientSite.identification.name,
          deviceStatus: 'offline',
          lastSeen: '',
          currentOutages: [],
          recentErrors: []
        };
      }

      // Check for current outages
      const outagesResponse = await nmsClient.get('/outages', {
        params: {
          deviceId: apDevice.identification.id,
          inProgress: true,
          count: 10,
          page: 1
        }
      });

      // Get recent error logs
      const logsResponse = await nmsClient.get('/logs', {
        params: {
          deviceId: apDevice.identification.id,
          level: 'error',
          period: 48 * 60 * 60 * 1000, // 48 hours
          count: 20,
          page: 1
        }
      });

      return {
        deviceId: apDevice.identification.id,
        deviceName: apDevice.identification.name,
        siteId: clientSite.identification.id,
        siteName: clientSite.identification.name,
        deviceStatus: apDevice.overview?.status || 'unknown',
        lastSeen: apDevice.overview?.lastSeen || '',
        currentOutages: outagesResponse.data?.data || [],
        recentErrors: logsResponse.data?.data || []
      };

    } catch (error) {
      logger.error('Failed to get network status', error);
      return null;
    }
  }

  private async getRFMetrics(networkStatus: NetworkStatus, clientInfo: ClientInfo): Promise<RFMetrics | null> {
    try {
      if (!networkStatus.deviceId) return null;

      // Get wireless stations for the AP
      const stationsResponse = await nmsClient.get(`/devices/${networkStatus.deviceId}/stations`);
      
      // Find client's station (match by IP or name if possible)
      const clientStation = stationsResponse.data.find((station: any) => 
        station.name?.includes(clientInfo.name) || 
        station.ip?.includes(clientInfo.id.toString()) // Assuming some correlation
      ) || stationsResponse.data[0]; // Fallback to first station if no clear match

      if (!clientStation) return null;

      return {
        snr: clientStation.signal?.snr || 0,
        mcs: clientStation.wireless?.mcs || 0,
        ccq: clientStation.wireless?.ccq || 0,
        signal: clientStation.signal?.signal || 0,
        noise: clientStation.signal?.noise || 0,
        distance: clientStation.distance,
        txPower: clientStation.wireless?.txPower || 0,
        connectionStability: this.calculateStability(clientStation),
        lastDisconnection: clientStation.lastDisconnection
      };

    } catch (error) {
      logger.error('Failed to get RF metrics', error);
      return null;
    }
  }

  private calculateStability(station: any): number {
    // Calculate connection stability based on uptime, disconnections, etc.
    const uptime = station.connectionTime || 0;
    const errors = station.statistics?.errors || 0;
    const retransmissions = station.statistics?.retransmissions || 0;
    
    // Simple stability score (0-100)
    let stability = 100;
    
    if (uptime < 3600000) stability -= 20; // Less than 1 hour uptime
    if (errors > 10) stability -= 15;
    if (retransmissions > 5) stability -= 15;
    if (station.signal?.snr < 20) stability -= 25;
    if (station.wireless?.ccq < 80) stability -= 25;
    
    return Math.max(0, stability);
  }

  private async performDiagnosis(
    clientInfo: ClientInfo,
    networkStatus: NetworkStatus | null,
    rfMetrics: RFMetrics | null,
    issueType: string
  ): Promise<DiagnosisResult> {
    const issues: string[] = [];
    const possibleCauses: string[] = [];
    const recommendations: string[] = [];
    let category: DiagnosisResult['category'] = 'unclear';
    let severity: DiagnosisResult['severity'] = 'medium';
    let confidence = 50;

    // Check for service suspension
    if (clientInfo.serviceStatus === 'suspended' || clientInfo.balance > 0) {
      category = 'suspension';
      severity = 'high';
      confidence = 95;
      issues.push('Service suspended due to outstanding balance');
      possibleCauses.push('Payment overdue');
      recommendations.push('Process payment to restore service');
      return { category, severity, confidence, issues, possibleCauses, recommendations };
    }

    // Check for network outages
    if (networkStatus?.currentOutages.length > 0) {
      category = 'outage';
      severity = 'critical';
      confidence = 90;
      issues.push('Active network outage detected');
      possibleCauses.push('Infrastructure failure or maintenance');
      recommendations.push('Monitor outage resolution progress');
      return { category, severity, confidence, issues, possibleCauses, recommendations };
    }

    // Check device status
    if (networkStatus?.deviceStatus === 'offline') {
      category = 'outage';
      severity = 'critical';
      confidence = 85;
      issues.push('Access point is offline');
      possibleCauses.push('Power failure', 'Equipment failure', 'Connectivity loss');
      recommendations.push('Check device power and connectivity');
      return { category, severity, confidence, issues, possibleCauses, recommendations };
    }

    // Analyze RF metrics if available
    if (rfMetrics) {
      if (rfMetrics.snr < 15) {
        category = 'performance';
        severity = 'high';
        confidence = 80;
        issues.push(`Very poor signal quality (SNR: ${rfMetrics.snr} dB)`);
        possibleCauses.push('Antenna misalignment', 'Interference', 'Distance too far');
        recommendations.push('Schedule technician visit for antenna realignment');
      } else if (rfMetrics.snr < 20) {
        category = 'performance';
        severity = 'medium';
        confidence = 70;
        issues.push(`Poor signal quality (SNR: ${rfMetrics.snr} dB)`);
        possibleCauses.push('Antenna misalignment', 'Weather conditions');
        recommendations.push('Monitor signal quality, consider antenna adjustment');
      }

      if (rfMetrics.mcs < 3) {
        category = 'performance';
        severity = 'high';
        confidence = 75;
        issues.push(`Very low data rate (MCS: ${rfMetrics.mcs})`);
        possibleCauses.push('Poor signal quality', 'Interference');
        recommendations.push('Optimize RF conditions');
      }

      if (rfMetrics.connectionStability < 50) {
        category = 'equipment';
        severity = 'medium';
        confidence = 65;
        issues.push('Unstable connection detected');
        possibleCauses.push('Equipment malfunction', 'Power issues');
        recommendations.push('Check customer equipment');
      }
    }

    // Check for recent errors
    if (networkStatus?.recentErrors.length > 5) {
      if (category === 'unclear') category = 'equipment';
      severity = 'medium';
      confidence = Math.max(confidence, 60);
      issues.push('Multiple error events detected');
      possibleCauses.push('Equipment instability', 'Network congestion');
      recommendations.push('Investigate error patterns');
    }

    // If no clear issues found
    if (category === 'unclear') {
      category = 'no_issue';
      severity = 'low';
      confidence = 30;
      issues.push('No obvious technical issues detected');
      possibleCauses.push('Temporary connectivity issue', 'Customer equipment problem');
      recommendations.push('Request more specific issue details', 'Check customer equipment');
    }

    return { category, severity, confidence, issues, possibleCauses, recommendations };
  }

  private generateCustomerResponse(
    diagnosis: DiagnosisResult,
    clientInfo: ClientInfo,
    networkStatus: NetworkStatus | null
  ): CustomerResponse {
    let message = '';
    let messageType: CustomerResponse['messageType'] = 'immediate';
    let estimatedResolution: string | undefined;
    let actions: string[] = [];
    let escalateToTechnician = false;
    let followUpRequired = true;

    switch (diagnosis.category) {
      case 'outage':
        message = `Hemos detectado un corte en su zona (${networkStatus?.siteName || 'su área'}). Nuestros técnicos están trabajando para resolver el problema.`;
        messageType = 'eta';
        estimatedResolution = '2-4 horas';
        actions = ['Monitoreando resolución del corte', 'Le notificaremos cuando se restablezca'];
        escalateToTechnician = true;
        break;

      case 'suspension':
        message = `Su servicio está suspendido por mora. Balance pendiente: $${clientInfo.balance.toFixed(2)}. Para reactivar, envíe comprobante de pago o escriba 'PAGO' para ver opciones de pago.`;
        actions = ['Procesar pago pendiente'];
        followUpRequired = false;
        break;

      case 'performance':
        if (diagnosis.severity === 'high') {
          message = 'Detectamos problemas de señal en su ubicación. Un técnico lo contactará para optimizar su conexión.';
          escalateToTechnician = true;
          estimatedResolution = '24-48 horas';
        } else {
          message = 'Detectamos una leve degradación en su señal. Estamos monitoreando la situación y optimizando la red.';
          actions = ['Optimización automática en curso'];
        }
        break;

      case 'equipment':
        message = 'Detectamos posibles problemas con el equipo. Un técnico lo contactará para coordinar revisión/reemplazo.';
        escalateToTechnician = true;
        estimatedResolution = '24-48 horas';
        actions = ['Programar visita técnica'];
        break;

      case 'no_issue':
        message = 'No detectamos problemas técnicos en nuestros sistemas. ¿Puede decirnos más detalles sobre el problema? (¿Qué dispositivos están afectados? ¿Desde cuándo?)';
        messageType = 'escalation';
        escalateToTechnician = true;
        actions = ['Solicitar más información del cliente'];
        break;

      default:
        message = 'Estamos analizando su reporte. Un técnico lo contactará pronto para brindar asistencia.';
        messageType = 'escalation';
        escalateToTechnician = true;
        break;
    }

    return {
      message,
      messageType,
      estimatedResolution,
      actions,
      escalateToTechnician,
      followUpRequired,
      ticketId: `TK${Date.now()}`
    };
  }

  async execute(input: CustomerIssueDiagnosisInput): Promise<CustomerIssueDiagnosisResult> {
    try {
      logger.info('Starting customer issue diagnosis', input);
      
      const timestamp = new Date().toISOString();
      
      // Find client
      const clientInfo = await this.findClient(input);
      if (!clientInfo) {
        return {
          success: false,
          timestamp,
          clientFound: false,
          error: 'Client not found'
        };
      }

      // Get network status
      const networkStatus = await this.getNetworkStatus(clientInfo);
      
      // Get RF metrics if requested
      let rfMetrics: RFMetrics | null = null;
      if (input.includeRFMetrics && networkStatus) {
        rfMetrics = await this.getRFMetrics(networkStatus, clientInfo);
      }

      // Perform diagnosis
      const diagnosis = await this.performDiagnosis(
        clientInfo,
        networkStatus,
        rfMetrics,
        input.issueType
      );

      // Generate customer response
      let customerResponse: CustomerResponse | undefined;
      if (input.generateCustomerResponse) {
        customerResponse = this.generateCustomerResponse(diagnosis, clientInfo, networkStatus);
      }

      // Generate technical report
      let technicalReport: TechnicalReport | undefined;
      if (input.createTechnicalReport) {
        technicalReport = {
          clientInfo,
          networkStatus: networkStatus!,
          rfMetrics: rfMetrics || undefined,
          diagnosis,
          immediateActions: diagnosis.recommendations.filter(r => 
            r.includes('immediate') || r.includes('monitor') || r.includes('check')
          ),
          scheduledActions: diagnosis.recommendations.filter(r => 
            r.includes('schedule') || r.includes('visit') || r.includes('technician')
          ),
          monitoringRequired: diagnosis.recommendations.filter(r => 
            r.includes('track') || r.includes('follow')
          )
        };
      }

      return {
        success: true,
        timestamp,
        clientFound: true,
        customerResponse,
        technicalReport
      };

    } catch (error) {
      logger.error('Customer issue diagnosis failed', error);
      return {
        success: false,
        timestamp: new Date().toISOString(),
        clientFound: false,
        error: error instanceof Error ? error.message : 'Unknown error occurred'
      };
    }
  }
}