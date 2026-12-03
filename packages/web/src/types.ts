export interface User {
  id: string;
  name: string;
  username?: string | null;
  email: string | null;
  role: 'user' | 'admin';
  status: 'ACTIVE' | 'DISABLED';
  balance: string;
  createdAt: string;
  keyCount?: number;
  quotaConfig?: Record<string, unknown> | null;
}

export interface ApiKeyItem {
  id: string;
  userId: string;
  userName: string;
  name: string;
  keyPrefix: string;
  status: 'ACTIVE' | 'REVOKED' | 'EXPIRED';
  expiresAt: string | null;
  rateLimit: Record<string, unknown> | null;
  modelScope: string[] | null;
  lastUsedAt: string | null;
  createdAt: string;
}

export interface CreatedKey extends ApiKeyItem {
  key: string;
}

export interface ModelItem {
  id: string;
  name: string;
  provider: string | null;
  pricingInput: string;
  pricingOutput: string;
  pricingRequest: string;
  contextWindow: number;
  enabled: boolean;
  createdAt: string;
}

export interface BackendItem {
  id: string;
  modelId: string;
  modelName: string;
  name: string;
  url: string;
  protocol: 'OPENAI' | 'ANTHROPIC' | 'NATIVE' | 'GRPC';
  priority: number;
  weight: number;
  maxConcurrency: number;
  status: 'ONLINE' | 'OFFLINE' | 'DEGRADED';
  healthCheck: Record<string, unknown> | null;
  createdAt: string;
}

export interface Overview {
  userCount: number;
  keyCount: number;
  totalRequests: number;
  totalTokens: number;
  totalRevenue: number;
  todayRequests: number;
  todayTokens: number;
}

export interface UsageGroup {
  modelId: string | null;
  modelName: string | null;
  requests: number;
  promptTokens: number;
  completionTokens: number;
  cost: string;
}

export interface UsageLog {
  id: string;
  requestId: string;
  model: string | null;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  latencyMs: number;
  statusCode: number;
  cost: string;
  status: string;
  createdAt: string;
}

export interface UsageSummary {
  user: {
    id: string;
    name: string;
    username: string | null;
    balance: string;
    status: 'ACTIVE' | 'DISABLED';
    quotaConfig?: Record<string, unknown> | null;
  };
  total: { requests: number; promptTokens: number; completionTokens: number; cost: number };
  month: { requests: number; promptTokens: number; completionTokens: number; cost: number };
  rechargeTotal: number;
}

export interface Paged<T> {
  data: T[];
  total: number;
  page: number;
  pageSize: number;
}