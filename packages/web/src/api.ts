import axios, { AxiosError } from 'axios';
import type {
  ApiKeyItem,
  BackendItem,
  CreatedKey,
  ModelItem,
  Overview,
  Paged,
  UsageGroup,
  UsageLog,
  UsageSummary,
  User,
} from './types';

const ADMIN_KEY_STORAGE = 'llmr_admin_key';

export function getAdminKey(): string {
  return localStorage.getItem(ADMIN_KEY_STORAGE) ?? '';
}

export function setAdminKey(key: string): void {
  localStorage.setItem(ADMIN_KEY_STORAGE, key.trim());
}

export function clearAdminKey(): void {
  localStorage.removeItem(ADMIN_KEY_STORAGE);
}

const client = axios.create({ baseURL: '/admin', timeout: 15_000 });

client.interceptors.request.use((config) => {
  const key = getAdminKey();
  if (key) config.headers.Authorization = `Bearer ${key}`;
  return config;
});

// 凭证失效（token 过期 / 账号被停用降权）时自动退回登录页；登录/验证码接口除外，避免误伤。
client.interceptors.response.use(
  (res) => res,
  (error) => {
    const url: string = error?.config?.url ?? '';
    const status = error?.response?.status;
    if (!url.includes('/auth/') && (status === 401 || status === 403)) {
      clearAdminKey();
      if (typeof window !== 'undefined') window.location.reload();
    }
    return Promise.reject(error);
  },
);

export function isUnauthorized(e: unknown): boolean {
  return axios.isAxiosError(e) && (e.response?.status === 401 || e.response?.status === 403);
}

export function errorMessage(e: unknown): string {
  if (axios.isAxiosError(e)) {
    const detail = (e as AxiosError<{ error?: { message?: string } }>).response?.data?.error?.message;
    return detail ?? e.message;
  }
  return e instanceof Error ? e.message : String(e);
}

export const api = {
  overview: () => client.get<Overview>('/stats/overview').then((r) => r.data),
  usageGroups: (params?: { from?: string; to?: string; modelId?: string }) =>
    client.get<{ data: UsageGroup[] }>('/stats/usage', { params }).then((r) => r.data.data),

  listUsers: (params?: { page?: number; pageSize?: number; q?: string }) =>
    client.get<Paged<User>>('/users', { params }).then((r) => r.data),
  createUser: (body: {
    name: string;
    username?: string;
    password?: string;
    email?: string;
    role?: 'user' | 'admin';
  }) => client.post<User>('/users', body).then((r) => r.data),
  patchUser: (
    id: string,
    body: {
      name?: string;
      username?: string;
      password?: string;
      status?: 'ACTIVE' | 'DISABLED';
      email?: string;
      role?: 'user' | 'admin';
    },
  ) => client.patch<{ id: string; status: string }>(`/users/${id}`, body).then((r) => r.data),
  recharge: (id: string, body: { amount: number; note?: string }) =>
    client.post<{ id: string; balanceAfter: string }>(`/users/${id}/recharge`, body).then((r) => r.data),
  userUsage: (id: string, params?: { page?: number; pageSize?: number; modelId?: string; from?: string; to?: string }) =>
    client.get<Paged<UsageLog>>(`/users/${id}/usage`, { params }).then((r) => r.data),
  getUser: (id: string) => client.get<User>(`/users/${id}`).then((r) => r.data),
  userUsageSummary: (id: string) =>
    client.get<UsageSummary>(`/users/${id}/usage-summary`).then((r) => r.data),

  listKeys: (params?: { page?: number; pageSize?: number; userId?: string }) =>
    client.get<Paged<ApiKeyItem>>('/keys', { params }).then((r) => r.data),
  createKey: (body: {
    userId: string;
    name: string;
    expiresAt?: string | null;
    rateLimit?: { qps?: number; rpm?: number; tpm?: number; concurrency?: number } | null;
    modelScope?: string[] | null;
  }) => client.post<CreatedKey>('/keys', body).then((r) => r.data),
  patchKey: (
    id: string,
    body: {
      name?: string;
      status?: 'ACTIVE' | 'REVOKED' | 'EXPIRED';
      rateLimit?: { qps?: number; rpm?: number; tpm?: number; concurrency?: number } | null;
      modelScope?: string[] | null;
      expiresAt?: string | null;
    },
  ) => client.patch<{ id: string; status: string }>(`/keys/${id}`, body).then((r) => r.data),
  revokeKey: (id: string) => client.delete(`/keys/${id}`),

  listModels: () => client.get<{ data: ModelItem[] }>('/models').then((r) => r.data.data),
  createModel: (body: {
    name: string;
    provider?: string;
    pricingInput: number;
    pricingOutput: number;
    pricingRequest?: number;
    contextWindow?: number;
  }) => client.post<ModelItem>('/models', body).then((r) => r.data),
  patchModel: (id: string, body: Partial<Pick<ModelItem, 'provider' | 'enabled' | 'contextWindow'>> & {
    pricingInput?: number;
    pricingOutput?: number;
    pricingRequest?: number;
  }) => client.patch<{ id: string; enabled: boolean }>(`/models/${id}`, body).then((r) => r.data),
  deleteModel: (id: string) => client.delete(`/models/${id}`),

  listBackends: () => client.get<{ data: BackendItem[] }>('/backends').then((r) => r.data.data),
  createBackend: (body: {
    modelId: string;
    name: string;
    url: string;
    protocol: 'openai' | 'anthropic' | 'native' | 'grpc';
    priority?: number;
    weight?: number;
    maxConcurrency?: number;
  }) => client.post<BackendItem>('/backends', body).then((r) => r.data),
  patchBackend: (id: string, body: Partial<Pick<BackendItem, 'name' | 'url' | 'priority' | 'weight' | 'maxConcurrency' | 'status'>>) =>
    client.patch<{ id: string; status: string }>(`/backends/${id}`, body).then((r) => r.data),
  deleteBackend: (id: string) => client.delete(`/backends/${id}`),
};

export async function getCaptcha() {
  return client.get<{ id: string; svg: string }>('/auth/captcha').then((r) => r.data);
}

export async function login(body: {
  username: string;
  password: string;
  captchaId: string;
  captcha: string;
}) {
  return client
    .post<{ token: string; user: { id: string; name: string; username?: string | null; role: string; status: string } }>(
      '/auth/login',
      body,
    )
    .then((r) => r.data);
}