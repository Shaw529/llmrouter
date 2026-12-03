import type { ApiKey, User } from '@prisma/client';

export interface LimitRules {
  qps?: number;
  rpm?: number;
  tpm?: number;
  concurrency?: number;
}

export interface RequestContext {
  userId: string;
  apiKeyId: string;
  requestId: string;
  role: string;
  rateLimit: LimitRules;
  modelScope: string[] | null;
  user: User;
  apiKey: ApiKey;
}

export interface UsageInfo {
  promptTokens: number;
  completionTokens: number;
}

export const BackendProtocolMap = {
  OPENAI: 'openai',
  ANTHROPIC: 'anthropic',
  NATIVE: 'native',
  GRPC: 'grpc',
} as const;

export type OutboundProtocol = 'openai' | 'anthropic';
