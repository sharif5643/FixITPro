import { Injectable } from '@nestjs/common';
import { ThrottlerGuard, ThrottlerRequest } from '@nestjs/throttler';

/**
 * RC2-002: Global rate-limit guard registered as APP_GUARD.
 *
 * Enforces ONLY the 'default' throttler (300 req/min per IP) on every route.
 * Named throttlers (auth_login, auth_register, auth_change_pwd, public_tracking)
 * are intentionally skipped here so they remain per-route opt-in via explicit
 * @UseGuards(ThrottlerGuard) / @UseGuards(AuthThrottlerGuard) decorators on
 * the specific controllers that need them — preventing overly tight limits from
 * leaking onto general API endpoints.
 */
@Injectable()
export class GlobalThrottlerGuard extends ThrottlerGuard {
  protected override async handleRequest(requestProps: ThrottlerRequest): Promise<boolean> {
    if (requestProps.throttler.name !== 'default') return true;
    return super.handleRequest(requestProps);
  }
}
