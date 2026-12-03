import pino from 'pino';

let logger: pino.Logger | null = null;

export function getLogger(opts?: { level?: string }): pino.Logger {
  if (!logger) {
    logger = pino({
      level: opts?.level ?? process.env.LOG_LEVEL ?? 'info',
      base: undefined,
      timestamp: pino.stdTimeFunctions.isoTime,
      redact: {
        paths: [
          'req.headers.authorization',
          '*.body.prompt',
          '*.body.messages[*].content',
          '*.choices[*].message.content',
        ],
        censor: '[REDACTED]',
      },
    });
  }
  return logger;
}
