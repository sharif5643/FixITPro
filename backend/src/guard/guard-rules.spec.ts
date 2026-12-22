import { SCAN_PATH, isPrivateIp, networkOf, normalizeIp, stepMs } from './guard-rules';

describe('FixIT Guard rules', () => {
  it('knows a hole-hunting path', () => {
    for (const p of ['/wp-login.php', '/api/v1/.env', '/.git/config', '/wp-admin/', '/xmlrpc.php', '/phpmyadmin/',
      '/vendor/phpunit/src/Util/PHP/eval-stdin.php', '/cgi-bin/luci', '/.aws/credentials', '/actuator/health', '/api/v1/../../etc/passwd']) {
      expect(SCAN_PATH.test(p)).toBe(true);
    }
  });

  it('never mistakes a FixITPro page or file for one', () => {
    for (const p of ['/api/v1/repairs/abc', '/api/v1/auth/login', '/api/v1/super-admin/settings', '/api/v1/admin/accounting/journal',
      '/api/v1/formal-documents/draft', '/api/v1/uploads/logo-123.png', '/api/v1/public/line/webhook', '/api/v1/sales?search=env',
      '/api/v1/products/sku-php-case', '/api/v1/environment', '/.github', '/api/v1/settings/shell-color']) {
      expect(SCAN_PATH.test(p)).toBe(false);
    }
  });

  it('climbs 15 min → 1 h → 1 day → 7 days and stays there', () => {
    expect([1, 2, 3, 4, 9].map(stepMs).map((ms) => ms / 60000)).toEqual([15, 60, 1440, 10080, 10080]);
  });

  it('reads addresses the way Express gives them', () => {
    expect(normalizeIp('::ffff:203.0.113.5')).toBe('203.0.113.5');
    expect(networkOf('203.0.113.5')).toBe('203.0.113.0/24');
    expect(networkOf('2001:db8:1:2:3:4:5:6')).toBe('2001:db8:1:2::/64');
    expect(['127.0.0.1', '::1', '10.0.1.5', '172.18.0.3', '192.168.1.20', 'fd00::1', 'unknown'].every(isPrivateIp)).toBe(true);
    expect(['203.0.113.5', '172.32.0.1', '49.228.1.1', '2001:db8::1'].some(isPrivateIp)).toBe(false);
  });
});
