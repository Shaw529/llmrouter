export class AppError extends Error {
  constructor(
    public status: number,
    public code: string,
    public type: string,
    message: string,
    public param: string | null = null,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export const errors = {
  invalidApiKey: (msg = 'Invalid API key') =>
    new AppError(401, 'invalid_api_key', 'invalid_request_error', msg),
  expiredApiKey: (msg = 'API key expired') =>
    new AppError(401, 'expired_api_key', 'invalid_request_error', msg),
  revokedApiKey: (msg = 'API key revoked') =>
    new AppError(401, 'revoked_api_key', 'invalid_request_error', msg),
  userDisabled: (msg = 'User is disabled') =>
    new AppError(403, 'user_disabled', 'permission_error', msg),
  noModelPermission: (msg = 'No permission for model') =>
    new AppError(403, 'no_model_permission', 'permission_error', msg),
  modelNotFound: (msg = 'Model not found') =>
    new AppError(404, 'model_not_found', 'invalid_request_error', msg),
  invalidRequest: (msg = 'Invalid request', param: string | null = null) =>
    new AppError(400, 'invalid_request', 'invalid_request_error', msg, param),
  rateLimitExceeded: (msg = 'Rate limit exceeded') =>
    new AppError(429, 'rate_limit_exceeded', 'rate_limit_error', msg),
  insufficientBalance: (msg = 'Insufficient balance') =>
    new AppError(429, 'insufficient_balance', 'billing_error', msg),
  backendUnavailable: (msg = 'No available backend') =>
    new AppError(502, 'backend_unavailable', 'server_error', msg),
  backendTimeout: (msg = 'Backend timeout') =>
    new AppError(504, 'backend_timeout', 'server_error', msg),
  forbidden: (msg = 'Forbidden') =>
    new AppError(403, 'forbidden', 'permission_error', msg),
  notFound: (msg = 'Not found') =>
    new AppError(404, 'not_found', 'invalid_request_error', msg),
  internal: (msg = 'Internal error') =>
    new AppError(500, 'internal_error', 'server_error', msg),
};
