export class AuthError extends Error {
  constructor(status,code,message,retryAfter){super(message);this.status=status;this.code=code;this.retryAfter=retryAfter;}
}
export const unauthenticated=()=>new AuthError(401,'AUTH_REQUIRED','请先登录');
export const badCredentials=()=>new AuthError(401,'INVALID_CREDENTIALS','用户名或密码错误');
export const forbidden=()=>new AuthError(403,'FORBIDDEN','没有权限执行此操作');
export const invalid=message=>new AuthError(400,'INVALID_INPUT',message);
