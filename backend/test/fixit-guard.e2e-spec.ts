/**
 * FixIT Guard: addresses that attack the site are remembered and blocked in steps, shops are
 * never blocked outright, and nothing is blocked for real until the admin switches from watch
 * to block. Addresses come in through X-Forwarded-For, as they do behind Traefik.
 */
import { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import * as request from 'supertest';
import { createTestApp } from './helpers/app.helper';
import { loginAs, authGet } from './helpers/auth.helper';
import { CREDS, testPrisma } from './helpers/seed.helper';
import { GuardService } from '../src/guard/guard.service';

describe('FixIT Guard (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let guard: GuardService;
  let admin: string;
  let clock = 0;
  const pw = 'E2eTest@2026!';
  const r = (n: number) => 100 + (Date.now() % 50) + n;   // a fresh last part each run
  const from = (ip: string) => ({
    get: (p: string) => request(app.getHttpServer()).get(p).set('X-Forwarded-For', ip),
    post: (p: string, b: object) => request(app.getHttpServer()).post(p).set('X-Forwarded-For', ip).send(b),
  });
  const ips: string[] = [];
  const ip = (a: string) => { ips.push(a); return a; };

  beforeAll(async () => {
    prisma = testPrisma();
    app = await createTestApp();
    (app.getHttpAdapter().getInstance() as { set: (k: string, v: unknown) => void }).set('trust proxy', 1);
    guard = app.get(GuardService);
    guard.now = () => Date.now() + clock;
    const email = `sa-guard-${Date.now()}@e2e.test`;
    await prisma.user.create({ data: { email, name: 'SA Guard', password: await bcrypt.hash(pw, 10), role: 'SUPER_ADMIN', isActive: true } as any });
    admin = (await loginAs(app, email, pw)).cookies;
  });

  afterAll(async () => {
    await request(app.getHttpServer()).patch('/api/v1/super-admin/guard/mode').set('Cookie', admin).send({ mode: 'WATCH' });
    await prisma.guardEvent.deleteMany({ where: { OR: [{ ip: { in: ips } }, { ip: { startsWith: '192.0.2.' } }] } });
    await prisma.guardIp.deleteMany({ where: { OR: [{ ip: { in: ips } }, { ip: { startsWith: '192.0.2.' } }] } });
    await prisma.guardShopIp.deleteMany({ where: { ip: { in: ips } } });
    await app?.close();
    await prisma?.$disconnect();
  });

  const settle = () => new Promise((res) => setTimeout(res, 150));

  it('G-01: watch mode notes a scanner but blocks nobody', async () => {
    await request(app.getHttpServer()).patch('/api/v1/super-admin/guard/mode').set('Cookie', admin).send({ mode: 'WATCH' }).expect(200);
    const bot = from(ip(`203.0.113.${r(1)}`));
    await bot.get('/api/v1/wp-login.php').expect(404);
    await bot.get('/api/v1/.env').expect(404);
    await settle();
    const row = await prisma.guardIp.findUnique({ where: { ip: ips[ips.length - 1] } });
    expect(row?.level).toBe(1);
    expect(row?.enforced).toBe(false);
    expect(row?.lastReason).toBe('SCAN');
    // still answered normally
    await bot.get('/api/v1/health-nothing').expect(404);
    const ev = await prisma.guardEvent.findFirst({ where: { ip: row!.ip } });
    expect(ev?.action).toBe('WOULD_BLOCK');
    // a bot that keeps going is not written down again while its (would-be) block lasts
    for (let i = 0; i < 6; i++) await bot.get('/api/v1/wp-admin/x' + i);
    await settle();
    expect(await prisma.guardEvent.count({ where: { ip: row!.ip } })).toBe(1);
  });

  it('G-01b: a shop device with an expired session asking over and over is not an attacker', async () => {
    const dev = ip(`198.51.100.${r(6)}`);
    for (let i = 0; i < 65; i++) {
      await request(app.getHttpServer()).get('/api/v1/auth/me').set('X-Forwarded-For', dev).set('Cookie', 'access_token=expired.jwt.value');
    }
    const bot = ip(`198.51.100.${r(7)}`);
    for (let i = 0; i < 60; i++) await request(app.getHttpServer()).get('/api/v1/auth/me').set('X-Forwarded-For', bot);
    await settle();
    expect(await prisma.guardIp.findUnique({ where: { ip: dev } })).toBeNull();
    expect((await prisma.guardIp.findUnique({ where: { ip: bot } }))?.lastReason).toBe('DENIED_FLOOD');
  });

  it('G-02: block mode climbs the stair — 15 minutes, then 1 hour', async () => {
    await request(app.getHttpServer()).patch('/api/v1/super-admin/guard/mode').set('Cookie', admin).send({ mode: 'ENFORCE' }).expect(200);
    const addr = ip(`203.0.113.${r(2)}`);
    const bot = from(addr);
    await bot.get('/api/v1/phpmyadmin/index.php');
    await bot.get('/api/v1/.git/config');
    await settle();
    const blocked = await bot.get('/api/v1/auth/me').expect(403);
    expect(blocked.body.message).toContain('ระงับชั่วคราว');
    expect(blocked.headers['retry-after']).toBeDefined();

    clock += 16 * 60 * 1000;                       // the first step is over
    await bot.get('/api/v1/auth/me').expect(401);
    await bot.get('/api/v1/wp-admin/');
    await bot.get('/api/v1/xmlrpc.php');
    await settle();
    await bot.get('/api/v1/auth/me').expect(403);
    const row = await prisma.guardIp.findUniqueOrThrow({ where: { ip: addr } });
    expect(row.level).toBe(2);
    expect(row.blockedUntil!.getTime() - row.lastOffenseAt.getTime()).toBe(60 * 60 * 1000);
  });

  it('G-03: wrong passwords over and over block the address, the shop next door keeps working', async () => {
    const addr = ip(`198.51.100.${r(3)}`);
    const bot = from(addr);
    for (let i = 0; i < 10; i++) await bot.post('/api/v1/auth/login', { email: CREDS.ownerA.email, password: 'wrong-' + i });
    await settle();
    await bot.post('/api/v1/auth/login', { email: CREDS.ownerA.email, password: pw }).expect(403);
    // another address logs in fine
    await from(ip(`198.51.100.${r(4)}`)).post('/api/v1/auth/login', { email: CREDS.ownerA.email, password: pw }).expect(201);
  });

  it('G-04: an address a signed-in shop uses is never blocked, and the admin is told', async () => {
    const addr = ip(`198.51.100.${r(5)}`);
    const shop = from(addr);
    const login = await shop.post('/api/v1/auth/login', { email: CREDS.ownerA.email, password: pw }).expect(201);
    const cookie = (login.headers['set-cookie'] as unknown as string[]).map((c) => c.split(';')[0]).join('; ');
    await request(app.getHttpServer()).get('/api/v1/auth/me').set('X-Forwarded-For', addr).set('Cookie', cookie).expect(200);
    await settle();
    await shop.get('/api/v1/wp-login.php');
    await shop.get('/api/v1/.env');
    await settle();
    await request(app.getHttpServer()).get('/api/v1/auth/me').set('X-Forwarded-For', addr).set('Cookie', cookie).expect(200);
    const ev = await prisma.guardEvent.findFirst({ where: { ip: addr }, orderBy: { createdAt: 'desc' } });
    expect(ev?.action).toBe('SPARED_SHOP');
    expect(ev?.tenantId).toBeTruthy();
    expect(await prisma.guardIp.findUnique({ where: { ip: addr } })).toBeNull();
  });

  it('G-05: three scanners in one /24 block the /24 for a day; a whole provider never', async () => {
    const net = `192.0.2.`;
    for (const last of [11, 12, 13]) {
      const bot = from(ip(`${net}${last}`));
      await bot.get('/api/v1/wp-login.php');
      await bot.get('/api/v1/.env');
      await settle();
    }
    const row = await prisma.guardIp.findUnique({ where: { ip: '192.0.2.0/24' } });
    expect(row?.isNetwork).toBe(true);
    expect(row!.blockedUntil!.getTime() - row!.lastOffenseAt.getTime()).toBe(24 * 60 * 60 * 1000);
    await from(ip(`${net}99`)).get('/api/v1/auth/me').expect(403);
    await from(ip('192.0.3.99')).get('/api/v1/auth/me').expect(401);
  });

  it('G-06: the admin sees it all and can lift a block; nobody else can', async () => {
    const owner = (await loginAs(app, CREDS.ownerA.email, pw)).cookies;
    await authGet(app, '/api/v1/super-admin/guard', owner).expect(403);
    const view = (await authGet(app, '/api/v1/super-admin/guard', admin).expect(200)).body;
    expect(view.mode).toBe('ENFORCE');
    expect(view.active.length).toBeGreaterThan(0);
    expect(view.stats.sparedShops7d).toBeGreaterThan(0);
    expect(view.events.some((e: { shopName: string | null }) => e.shopName)).toBe(true);

    const blockedIp = ips[3];   // G-02
    await request(app.getHttpServer()).post('/api/v1/super-admin/guard/unblock').set('Cookie', admin).send({ ip: blockedIp }).expect(201);
    await from(blockedIp).get('/api/v1/auth/me').expect(401);
    await request(app.getHttpServer()).post('/api/v1/super-admin/guard/unblock').set('Cookie', admin).send({ ip: '203.0.113.250' }).expect(404);

    // back to watch: every block is lifted at once
    await request(app.getHttpServer()).patch('/api/v1/super-admin/guard/mode').set('Cookie', admin).send({ mode: 'WATCH' }).expect(200);
    await from(`${'192.0.2.'}99`).get('/api/v1/auth/me').expect(401);
    await request(app.getHttpServer()).patch('/api/v1/super-admin/guard/mode').set('Cookie', admin).send({ mode: 'BLOCK_ALL' }).expect(400);
  });
});
