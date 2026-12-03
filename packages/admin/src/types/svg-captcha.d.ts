declare module 'svg-captcha' {
  interface CaptchaResult {
    data: string;
    text: string;
  }
  export function create(options?: Record<string, any>): CaptchaResult;
  export function createMathExpr(options?: Record<string, any>): CaptchaResult;
}
