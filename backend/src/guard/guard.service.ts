import { Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../database/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { LineMessagingService } from '../line-messaging/line-messaging.service';
import {
  DAY, GuardReason, LIMITS, NETWORK_BLOCK_MS, NETWORK_SCANNERS, QUIET_RESET_MS, REASON_TH,
  SCAN_PATH, SHOP_IP_DAYS, WINDOW_MS, isPrivateIp, networkOf, normalizeIp, stepMs,
} from './guard-rules';

export type GuardMode = 'OFF' | 'WATCH' | 'ENFORCE';
export const GUARD_MODES: GuardMode[] = ['OFF', 'WATCH', 'ENFORCE'];

/** What the middleware needs to know about one finished request */
export interface SeenRequest {
  ip: string;
  method: string;
  path: string;          // without the query string
  status: number;
  userId?: string | null;
  tenantId?: string | null;
  /** The request carried a session (cookie or token), even an expired one */
  hadSession?: boolean;
}

const MAX_TRACKED = 50_000;
const SHOP_TOUCH_MS = 30 * 60 * 1000;

/**
 * FixIT Guard — remembers addresses that attack the site and blocks them in steps
 * (15 min → 1 h → 1 day → 7 days; a quiet week starts again from the bottom).
 *
 * Shops come first: an address a signed-in shop used in the last 30 days is never blocked outright
 * (many shops share one mobile-network address), and loopback / private addresses never are.
 * In WATCH mode it only notes what it would block, so the list can be checked before blocking
 * for real. Whole networks: only a /24 where 3+ addresses scanned within a day and no shop uses
 * it, for one day. A whole internet provider is never blocked.
 */
@Injectable()
export class GuardService implements OnModuleInit {
  private readonly logger = new Logger('FixITGuard');
  private mode: GuardMode = 'WATCH';
  /** Hits per address and reason in the current window */
  private hits = new Map<string, { n: number; since: number }>();
  /** Address or network → blocked until (ms), only real blocks (ENFORCE) */
  private blocked = new Map<string, number>();
  /** Shop addresses → last seen (ms) */
  private shopIps = new Map<string, number>();
  private alerted = new Set<string>();
  /** Address → until (ms) after an offense, in any mode: its requests are not counted again
   *  meanwhile, so a bot that keeps going in watch mode does not fill the tables */
  private cooling = new Map<string, number>();
  /** Tests turn this off to block 127.0.0.1-style addresses */
  exemptPrivate = process.env.GUARD_EXEMPT_PRIVATE !== 'false';
  now: () => number = () => Date.now();

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly notif?: NotificationsService,
    @Optional() private readonly line?: LineMessagingService,
  ) {}

  async onModuleInit() {
    await this.reload().catch((e) => this.logger.warn(`could not load guard state: ${(e as Error).message}`));
  }

  /** Mode, real blocks and shop addresses from the database */
  async reload() {
    const s = await this.prisma.guardSetting.findUnique({ where: { id: 1 } });
    this.mode = (GUARD_MODES as string[]).includes(s?.mode ?? '') ? (s!.mode as GuardMode) : 'WATCH';
    const now = new Date(this.now());
    const rows = await this.prisma.guardIp.findMany({
      where: { enforced: true, blockedUntil: { gt: now } }, select: { ip: true, blockedUntil: true },
    });
    this.blocked = new Map(rows.map((r) => [r.ip, r.blockedUntil!.getTime()]));
    const shops = await this.prisma.guardShopIp.findMany({
      where: { lastSeenAt: { gt: new Date(this.now() - SHOP_IP_DAYS * DAY) } }, select: { ip: true, lastSeenAt: true },
    });
    this.shopIps = new Map(shops.map((r) => [r.ip, r.lastSeenAt.getTime()]));
  }

  getMode() { return this.mode; }

  async setMode(mode: GuardMode, actorId: string) {
    await this.prisma.guardSetting.upsert({
      where: { id: 1 }, create: { id: 1, mode, updatedBy: actorId }, update: { mode, updatedBy: actorId },
    });
    this.mode = mode;
    // Leaving ENFORCE lifts every block at once; entering it does not block anyone retroactively
    if (mode !== 'ENFORCE') this.blocked.clear();
    this.cooling.clear();
    return mode;
  }

  private exempt(ip: string) { return this.exemptPrivate && isPrivateIp(ip); }

  isShopIp(ip: string): boolean {
    const t = this.shopIps.get(ip);
    return t !== undefined && this.now() - t < SHOP_IP_DAYS * DAY;
  }

  /** Blocked right now (ENFORCE only): until when, or null */
  blockedUntil(rawIp: string): number | null {
    if (this.mode !== 'ENFORCE') return null;
    const ip = normalizeIp(rawIp);
    if (this.exempt(ip) || this.isShopIp(ip)) return null;
    const now = this.now();
    for (const key of [ip, networkOf(ip)]) {
      if (!key) continue;
      const until = this.blocked.get(key);
      if (until && until > now) return until;
      if (until) this.blocked.delete(key);
    }
    return null;
  }

  /** Called once per finished request. Never throws, never slows the answer. */
  seen(r: SeenRequest): void {
    if (this.mode === 'OFF') return;
    const ip = normalizeIp(r.ip);
    if (!ip) return;
    try {
      if (r.userId && r.status < 400) { this.touchShop(ip, r.tenantId ?? null); return; }
      if (this.exempt(ip)) return;
      const cool = this.cooling.get(ip);
      if (cool !== undefined) {
        if (cool > this.now()) return;
        this.cooling.delete(ip);
      }
      const reason = this.classify(r);
      if (!reason) return;
      if (this.count(ip, reason) >= LIMITS[reason]) {
        this.hits.delete(`${ip}|${reason}`);
        void this.offense(ip, reason, r.path).catch((e) => this.logger.warn(`guard offense failed: ${(e as Error).message}`));
      }
    } catch (e) {
      this.logger.warn(`guard check failed: ${(e as Error).message}`);
    }
  }

  private classify(r: SeenRequest): GuardReason | null {
    if (SCAN_PATH.test(r.path)) return 'SCAN';
    if (r.method === 'POST' && /\/auth\/login\/?$/.test(r.path) && (r.status === 401 || r.status === 429)) return 'LOGIN_FAIL';
    if (r.status === 429) return 'RATE_LIMIT';
    // A device with a session, even an expired one, is a shop's device waiting to sign in again
    // (a SUNMI left on overnight keeps asking): only requests without one count as a flood
    if (r.hadSession) return null;
    if (r.status === 404 && r.path.startsWith('/api/')) return 'NOT_FOUND_FLOOD';
    if ((r.status === 401 || r.status === 403) && r.path.startsWith('/api/')) return 'DENIED_FLOOD';
    return null;
  }

  private count(ip: string, reason: GuardReason): number {
    const key = `${ip}|${reason}`;
    const now = this.now();
    const h = this.hits.get(key);
    if (!h || now - h.since > WINDOW_MS) {
      if (this.hits.size >= MAX_TRACKED) this.prune();
      this.hits.set(key, { n: 1, since: now });
      return 1;
    }
    h.n++;
    return h.n;
  }

  private prune() {
    const now = this.now();
    for (const [k, h] of this.hits) if (now - h.since > WINDOW_MS) this.hits.delete(k);
    if (this.hits.size >= MAX_TRACKED) this.hits.clear();
    for (const [k, t] of this.cooling) if (t <= now) this.cooling.delete(k);
  }

  private touchShop(ip: string, tenantId: string | null) {
    const last = this.shopIps.get(ip);
    const now = this.now();
    this.shopIps.set(ip, now);
    if (last !== undefined && now - last < SHOP_TOUCH_MS) return;
    void this.prisma.guardShopIp.upsert({
      where: { ip }, create: { ip, tenantId, lastSeenAt: new Date(now) }, update: { tenantId: tenantId ?? undefined, lastSeenAt: new Date(now) },
    }).catch(() => undefined);
  }

  /** One offense: climb the stair (or note it in WATCH, or spare a shop's address) */
  async offense(ip: string, reason: GuardReason, path?: string) {
    const now = this.now();
    const cleanPath = path ? path.slice(0, 200) : null;
    if (this.isShopIp(ip)) {
      this.cooling.set(ip, now + stepMs(1));
      const shop = await this.prisma.guardShopIp.findUnique({ where: { ip }, select: { tenantId: true } });
      await this.prisma.guardEvent.create({ data: { ip, reason, path: cleanPath, action: 'SPARED_SHOP', tenantId: shop?.tenantId ?? null } });
      await this.alert(`spared:${ip}`, `ที่อยู่ IP ของร้านค้ามีพฤติกรรมผิดปกติ (${REASON_TH[reason]})`,
        `IP ${ip} เป็นของร้านที่ใช้ระบบอยู่ จึงไม่ถูกบล็อก — ลองถามร้านว่ามีปัญหาอะไรไหม`);
      return { action: 'SPARED_SHOP' as const };
    }
    const prev = await this.prisma.guardIp.findUnique({ where: { ip } });
    const fresh = !prev || now - prev.lastOffenseAt.getTime() > QUIET_RESET_MS;
    const level = fresh ? 1 : Math.min(prev!.level + 1, 4);
    const until = new Date(now + stepMs(level));
    const enforced = this.mode === 'ENFORCE';
    const data = { level, lastOffenseAt: new Date(now), lastReason: reason, lastPath: cleanPath, blockedUntil: until, enforced };
    await this.prisma.guardIp.upsert({ where: { ip }, create: { ip, ...data }, update: data });
    await this.prisma.guardEvent.create({
      data: { ip, reason, path: cleanPath, action: enforced ? 'BLOCK' : 'WOULD_BLOCK', level, until },
    });
    if (enforced) this.blocked.set(ip, until.getTime());
    this.cooling.set(ip, until.getTime());
    if (level >= 3) {
      await this.alert(`ip:${ip}:${level}`, `${enforced ? 'บล็อก' : 'จะบล็อก (โหมดดูอย่างเดียว)'} IP ${ip} ขั้นที่ ${level}`,
        `${REASON_TH[reason]} — ${level === 3 ? '1 วัน' : '7 วัน'}`);
    }
    if (reason === 'SCAN') await this.maybeNetwork(ip, now);
    return { action: enforced ? 'BLOCK' as const : 'WOULD_BLOCK' as const, level, until };
  }

  /** 3+ scanners in one /24 within a day, and no shop in it: the /24 for one day */
  private async maybeNetwork(ip: string, now: number) {
    const net = networkOf(ip);
    if (!net) return;
    const prefix = net.endsWith('/24') ? net.slice(0, -4).replace(/0$/, '') : net.slice(0, -4);
    const since = new Date(now - DAY);
    const scanners = await this.prisma.guardIp.count({
      where: { isNetwork: false, lastReason: 'SCAN', lastOffenseAt: { gt: since }, ip: { startsWith: prefix } },
    });
    if (scanners < NETWORK_SCANNERS) return;
    const shopInside = [...this.shopIps.keys()].some((s) => networkOf(s) === net && this.isShopIp(s))
      || (await this.prisma.guardShopIp.count({ where: { ip: { startsWith: prefix }, lastSeenAt: { gt: new Date(now - SHOP_IP_DAYS * DAY) } } })) > 0;
    if (shopInside) return;
    const existing = await this.prisma.guardIp.findUnique({ where: { ip: net } });
    if (existing?.blockedUntil && existing.blockedUntil.getTime() > now) return;
    const until = new Date(now + NETWORK_BLOCK_MS);
    const enforced = this.mode === 'ENFORCE';
    const data = { isNetwork: true, level: 1, lastOffenseAt: new Date(now), lastReason: 'NETWORK', lastPath: null, blockedUntil: until, enforced };
    await this.prisma.guardIp.upsert({ where: { ip: net }, create: { ip: net, ...data }, update: data });
    await this.prisma.guardEvent.create({ data: { ip: net, reason: 'NETWORK', action: enforced ? 'BLOCK' : 'WOULD_BLOCK', level: 1, until } });
    if (enforced) this.blocked.set(net, until.getTime());
    await this.alert(`net:${net}`, `${enforced ? 'บล็อก' : 'จะบล็อก (โหมดดูอย่างเดียว)'} ทั้งวง ${net} 1 วัน`,
      `${scanners} เครื่องในวงเดียวกันสแกนหาช่องโหว่ภายใน 1 วัน และไม่มีร้านค้าใช้วงนี้`);
  }

  /** Admin lifts a block; the address starts again from the first step */
  async unblock(ip: string, actorId: string) {
    const row = await this.prisma.guardIp.findUnique({ where: { ip } });
    if (!row) return { ok: false };
    await this.prisma.guardIp.update({ where: { ip }, data: { blockedUntil: null, level: 0, enforced: false } });
    await this.prisma.guardEvent.create({ data: { ip, reason: 'ADMIN', action: 'UNBLOCK', actorId } });
    this.blocked.delete(ip);
    this.cooling.delete(ip);
    return { ok: true };
  }

  /** What the super admin page shows */
  async overview() {
    const now = new Date(this.now());
    const since7 = new Date(this.now() - 7 * DAY);
    const since24 = new Date(this.now() - DAY);
    const [active, events, offenses24h, byAction7d, shopIps] = await Promise.all([
      this.prisma.guardIp.findMany({ where: { blockedUntil: { gt: now } }, orderBy: { lastOffenseAt: 'desc' }, take: 200 }),
      this.prisma.guardEvent.findMany({ orderBy: { createdAt: 'desc' }, take: 100 }),
      this.prisma.guardEvent.count({ where: { createdAt: { gt: since24 }, action: { in: ['BLOCK', 'WOULD_BLOCK', 'SPARED_SHOP'] } } }),
      this.prisma.guardEvent.groupBy({ by: ['action'], where: { createdAt: { gt: since7 } }, _count: { _all: true } }),
      this.prisma.guardShopIp.count({ where: { lastSeenAt: { gt: new Date(this.now() - SHOP_IP_DAYS * DAY) } } }),
    ]);
    const tenantIds = [...new Set(events.map((e) => e.tenantId).filter((t): t is string => !!t))];
    const shops = tenantIds.length
      ? await this.prisma.tenant.findMany({ where: { id: { in: tenantIds } }, select: { id: true, shopName: true } })
      : [];
    const shopName = new Map(shops.map((s) => [s.id, s.shopName]));
    const count = (a: string) => byAction7d.find((x) => x.action === a)?._count._all ?? 0;
    return {
      mode: this.mode,
      stats: {
        offenses24h,
        blocked7d: count('BLOCK'),
        wouldBlock7d: count('WOULD_BLOCK'),
        sparedShops7d: count('SPARED_SHOP'),
        shopIps,
      },
      active: active.map((r) => ({
        ip: r.ip, isNetwork: r.isNetwork, level: r.level, reason: r.lastReason, path: r.lastPath,
        lastOffenseAt: r.lastOffenseAt, blockedUntil: r.blockedUntil, enforced: r.enforced,
      })),
      events: events.map((e) => ({
        id: e.id, ip: e.ip, reason: e.reason, path: e.path, action: e.action, level: e.level,
        until: e.until, createdAt: e.createdAt, shopName: e.tenantId ? shopName.get(e.tenantId) ?? null : null,
      })),
    };
  }

  private async alert(key: string, title: string, message: string) {
    const day = new Date(this.now()).toISOString().slice(0, 10);
    const k = `${key}:${day}`;
    if (this.alerted.has(k)) return;
    this.alerted.add(k);
    if (this.alerted.size > 5000) this.alerted.clear();
    try {
      await this.notif?.notify({
        type: 'SECURITY_GUARD', title: `🛡️ ${title}`, message, severity: 'WARNING',
        entityType: 'Guard', entityId: k, tenantId: null,
      } as any);
      if (this.line) {
        const admins = await this.prisma.user.findMany({
          where: { role: 'SUPER_ADMIN', isActive: true, lineChatId: { not: null } }, select: { lineChatId: true },
        });
        for (const a of admins) await this.line.pushCentral(a.lineChatId!, `🛡️ ${title}\n${message}`).catch(() => false);
      }
    } catch (e) {
      this.logger.warn(`guard alert failed: ${(e as Error).message}`);
    }
  }

  /** Every night: drop old events and addresses nobody needs to remember */
  @Cron('0 40 3 * * *', { timeZone: 'Asia/Bangkok' })
  async cleanup() {
    const now = this.now();
    await this.prisma.guardEvent.deleteMany({ where: { createdAt: { lt: new Date(now - 90 * DAY) } } });
    await this.prisma.guardShopIp.deleteMany({ where: { lastSeenAt: { lt: new Date(now - SHOP_IP_DAYS * DAY) } } });
    await this.prisma.guardIp.deleteMany({
      where: { lastOffenseAt: { lt: new Date(now - 30 * DAY) }, OR: [{ blockedUntil: null }, { blockedUntil: { lt: new Date(now) } }] },
    });
    await this.reload();
  }
}
