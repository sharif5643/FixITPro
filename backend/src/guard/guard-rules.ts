/**
 * FixIT Guard rules: what counts as an attack, and how long each step of the stair blocks.
 * Kept apart from the service so the numbers are easy to read and to test.
 */

/** Paths no FixITPro page or app ever asks for: only a bot looking for holes does. */
export const SCAN_PATH = new RegExp(
  [
    String.raw`\.(php\d?|asp|aspx|jsp|cgi|env|git|svn|htaccess|htpasswd|DS_Store|sql|bak|old|swp|ini)(\/|$|\?)`,
    String.raw`\/wp-(admin|login|content|includes|json)`,
    String.raw`\/(xmlrpc|wlwmanifest)`,
    String.raw`\/(phpmyadmin|pma|myadmin|adminer|phpinfo)`,
    String.raw`\/(cgi-bin|boaform|HNAP1|GponForm|setup\.cgi|shell|cmd)(\/|$|\?)`,
    String.raw`\/vendor\/phpunit`,
    String.raw`\/\.(aws|ssh|docker|vscode|idea)(\/|$)`,
    String.raw`\/actuator(\/|$)`,
    String.raw`\/(server-status|config\.json|credentials|id_rsa)`,
    String.raw`\.\.\/|%2e%2e`,
  ].join('|'),
  'i',
);

export type GuardReason = 'SCAN' | 'LOGIN_FAIL' | 'NOT_FOUND_FLOOD' | 'DENIED_FLOOD' | 'RATE_LIMIT';

/** Within this window, this many hits of a kind make one offense */
export const WINDOW_MS = 10 * 60 * 1000;
export const LIMITS: Record<GuardReason, number> = {
  SCAN: 2,              // two looks for a hole (one could be a typo in a link)
  LOGIN_FAIL: 10,       // the same 10 wrong passwords that already make logins wait
  NOT_FOUND_FLOOD: 40,  // asking for data that does not exist, over and over
  DENIED_FLOOD: 60,     // refused again and again (an expired session refreshes after a few)
  RATE_LIMIT: 3,        // told to slow down 3 times
};

export const REASON_TH: Record<GuardReason | 'NETWORK' | 'ADMIN', string> = {
  SCAN: 'สแกนหาช่องโหว่',
  LOGIN_FAIL: 'ใส่รหัสผ่านผิดรัว ๆ',
  NOT_FOUND_FLOOD: 'ขอข้อมูลที่ไม่มีอยู่รัว ๆ',
  DENIED_FLOOD: 'ถูกปฏิเสธสิทธิ์รัว ๆ',
  RATE_LIMIT: 'ยิงคำขอถี่เกินกำหนด',
  NETWORK: 'หลายเครื่องในวงเดียวกันสแกนพร้อมกัน',
  ADMIN: 'แอดมินปลดบล็อก',
};

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
export const DAY = 24 * HOUR;

/** The stair: 1st offense 15 min, 2nd 1 hour, 3rd 1 day, then 7 days */
export const STEPS_MS = [15 * MIN, HOUR, DAY, 7 * DAY];
/** A week with no offense and the address starts again from the first step */
export const QUIET_RESET_MS = 7 * DAY;
/** An address a signed-in shop used within this time is never blocked outright */
export const SHOP_IP_DAYS = 30;
/** A /24 is blocked (one day, no stair) when this many of its addresses scan within a day */
export const NETWORK_SCANNERS = 3;
export const NETWORK_BLOCK_MS = DAY;

export function stepMs(level: number): number {
  return STEPS_MS[Math.min(Math.max(level, 1), STEPS_MS.length) - 1];
}

/** "::ffff:1.2.3.4" → "1.2.3.4" */
export function normalizeIp(ip: string | undefined | null): string {
  const s = (ip ?? '').trim();
  return s.startsWith('::ffff:') && s.includes('.') ? s.slice(7) : s;
}

/** The /24 of an IPv4 address, or the /64 of an IPv6 one */
export function networkOf(ip: string): string | null {
  if (/^\d+\.\d+\.\d+\.\d+$/.test(ip)) return `${ip.split('.').slice(0, 3).join('.')}.0/24`;
  if (ip.includes(':')) {
    const parts = ip.split('::')[0].split(':').filter(Boolean);
    if (parts.length < 4) return null;
    return `${parts.slice(0, 4).join(':')}::/64`;
  }
  return null;
}

/** Loopback and private addresses: the server itself, Docker, the shop's own LAN. Never blocked. */
export function isPrivateIp(ip: string): boolean {
  if (!ip || ip === 'unknown') return true;
  if (ip === '::1' || ip.startsWith('127.')) return true;
  if (ip.startsWith('10.') || ip.startsWith('192.168.')) return true;
  const m = /^172\.(\d+)\./.exec(ip);
  if (m && +m[1] >= 16 && +m[1] <= 31) return true;
  if (/^f[cd][0-9a-f]{2}:/i.test(ip) || /^fe80:/i.test(ip)) return true;
  return false;
}
