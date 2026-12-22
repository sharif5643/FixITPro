import { Injectable, NestMiddleware } from '@nestjs/common';
import { NextFunction, Request, Response } from 'express';
import { GuardService } from './guard.service';

/**
 * Runs on every request, matched or not (a scanner's /wp-login.php never reaches a route).
 * Refuses a blocked address (ENFORCE only) and, when the answer is sent, tells the guard what
 * happened. It never reads bodies, cookies or tokens.
 */
@Injectable()
export class GuardMiddleware implements NestMiddleware {
  constructor(private readonly guard: GuardService) {}

  use(req: Request & { user?: { id?: string; tenantId?: string | null } }, res: Response, next: NextFunction) {
    const ip = req.ip ?? '';
    const path = (req.originalUrl ?? req.url ?? '').split('?')[0];
    if (path !== '/health') {
      const until = this.guard.blockedUntil(ip);
      if (until) {
        res.setHeader('Retry-After', String(Math.max(1, Math.ceil((until - Date.now()) / 1000))));
        res.status(403).json({
          statusCode: 403,
          error: 'Forbidden',
          message: 'ที่อยู่นี้ถูกระงับชั่วคราวจากพฤติกรรมผิดปกติ ถ้าเป็นร้านค้า กรุณาติดต่อ FixITPro',
          blockedUntil: new Date(until).toISOString(),
        });
        return;
      }
    }
    const cookie = req.headers.cookie ?? '';
    const hadSession = !!req.headers.authorization || /(^|;\s*)(access_token|refresh_token)=/.test(cookie);
    res.on('finish', () => {
      this.guard.seen({
        ip, method: req.method, path, status: res.statusCode,
        userId: req.user?.id ?? null, tenantId: req.user?.tenantId ?? null, hadSession,
      });
    });
    next();
  }
}
