// UISP API Types

export interface UISPConfig {
  crm: {
    url: string;
    apiKey: string;
  };
  nms: {
    url: string;
    apiKey: string;
  };
  ssl: {
    rejectUnauthorized: boolean;
  };
  cache: {
    ttl: number;
    checkPeriod: number;
  };
  rateLimit: {
    perMinute: number;
    concurrent: number;
  };
  retry: {
    maxRetries: number;
    initialDelay: number;
    maxDelay: number;
    backoffMultiplier: number;
  };
  responseSize: {
    maxSizeBytes: number;
    warnThresholdBytes: number;
    truncateLimit: number;
  };
}

// CRM Types
export interface ClientSearchParams {
  phone?: string;
  email?: string;
  userIdent?: string;
  query?: string;
  limit?: number;
  offset?: number;
}

export interface Client {
  id: number;
  userIdent: string;
  companyName?: string;
  firstName: string;
  lastName: string;
  email?: string;
  phone?: string;
  balance: number;
  accountBalance: number;
  accountCredit: number;
  accountOutstanding: number;
  currencyCode: string;
  organizationId: number;
  isLead: boolean;
  isActive: boolean;
  isArchived: boolean;
  createdDate: string;
  tags?: Tag[];
  attributes?: CustomAttribute[];
}

export interface Service {
  id: number;
  clientId: number;
  name: string;
  price: number;
  status: number;
  activeFrom: string;
  activeTo?: string;
  servicePlanId: number;
  servicePlan?: ServicePlan;
}

export interface ServicePlan {
  id: number;
  name: string;
  price: number;
  downloadSpeed: number;
  uploadSpeed: number;
  dataLimit?: number;
}

export interface Payment {
  id: number;
  clientId: number;
  amount: number;
  currency: string;
  method: number;
  note?: string;
  createdDate: string;
  applyToInvoicesAutomatically: boolean;
}

export interface Invoice {
  id: number;
  clientId: number;
  number: string;
  total: number;
  status: number;
  dueDate: string;
  items: InvoiceItem[];
}

export interface InvoiceItem {
  id: number;
  label: string;
  price: number;
  quantity: number;
  total: number;
}

// NMS Types
export interface Device {
  id: string;
  name: string;
  modelName: string;
  mac: string;
  ip: string;
  status: string;
  uptime: number;
  lastSeen: string;
  firmwareVersion: string;
  site?: Site;
}

export interface Site {
  id: string;
  name: string;
  address?: string;
  coordinates?: {
    lat: number;
    lng: number;
  };
  devices?: Device[];
}

export interface DeviceStatistics {
  deviceId: string;
  interfaces: InterfaceStatistics[];
  cpu: number;
  memory: number;
  temperature?: number;
}

export interface InterfaceStatistics {
  name: string;
  rxBytes: number;
  txBytes: number;
  rxRate: number;
  txRate: number;
  errors: number;
  drops: number;
}

export interface SpeedTest {
  id: string;
  deviceId: string;
  download: number;
  upload: number;
  ping: number;
  timestamp: string;
}

// Common Types
export interface Tag {
  id: number;
  name: string;
}

export interface CustomAttribute {
  id: number;
  key: string;
  value: string;
}

export interface APIError {
  code: string;
  message: string;
  details?: any;
}

export interface PaginatedResponse<T> {
  data: T[];
  total: number;
  limit: number;
  offset: number;
}

// Tool Types
export interface ToolMetadata {
  name: string;
  description: string;
}

export interface ToolResponse<T = any> {
  success: boolean;
  data?: T;
  error?: {
    message: string;
    code?: string;
  };
}