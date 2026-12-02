import { Injectable, NestInterceptor, ExecutionContext, CallHandler, Logger } from '@nestjs/common';
import { Observable } from 'rxjs';
import { tap } from 'rxjs/operators';
import { Request, Response } from 'express';

interface AuthUser {
  id?: string;
  tenantId?: string | null;
  branchId?: string | null;
}

/**
 * RC2-002: Global HTTP access log — logs every request/response with timing.
 *
 * Logs:  timestamp, method, path, status, latency (ms), userId, tenantId, branchId.
 * Never logs: request bodies, cookies, Authorization headers, or any token values.
 *
 * Production logs only warnings and errors, so a slow request (over SLOW_MS) is also logged as a
 * warning with the same fields: the speed check can then find the pages people wait on.
 */
const SLOW_MS = 1500;

@Injectable()
export class HttpLoggingInterceptor implements NestInterceptor {
  private readonly logger = new Logger('HTTP');

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req  = context.switchToHttp().getRequest<Request & { user?: AuthUser }>();
    const { method, url } = req;
    const t0 = Date.now();

    const finish = (status: number) => {
      const user = req.user;
      const ms = Date.now() - t0;
      const line = JSON.stringify({
          ts:       new Date().toISOString(),
          method,
          path:     url,
          status,
          ms,
          uid:      user?.id       ?? null,
          tenantId: user?.tenantId ?? null,
          branchId: user?.branchId ?? null,
        });
      if (ms >= SLOW_MS) this.logger.warn(`slow ${line}`);
      else this.logger.log(line);
    };

    return next.handle().pipe(
      tap({
        next:  () => finish(context.switchToHttp().getResponse<Response>().statusCode),
        error: (err: unknown) => finish((err as any)?.status ?? (err as any)?.statusCode ?? 500),
      }),
    );
  }
}
