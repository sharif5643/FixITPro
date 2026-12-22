/**
 * Paths no FixITPro page ever uses — only a bot looking for holes asks for them. Same list as
 * the backend's FixIT Guard (backend/src/guard/guard-rules.ts); keep the two in step.
 */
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
)

/**
 * The web pages are served by the frontend, so the backend's guard never sees a scan of
 * /wp-login.php. Sending it on to /api/v1/__probe/… lets the guard see the scanner's own
 * address (Traefik routes /api to the backend) and answer 404 there.
 */
export function probePath(pathname: string): string | null {
  return SCAN_PATH.test(pathname) ? `/api/v1/__probe${pathname}` : null
}
