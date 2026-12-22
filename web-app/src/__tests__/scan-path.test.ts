import { describe, it, expect } from 'vitest'
import { probePath } from '@/lib/scan-path'

describe('scan paths go to FixIT Guard', () => {
  it('sends a hole-hunting path to the API probe', () => {
    expect(probePath('/wp-login.php')).toBe('/api/v1/__probe/wp-login.php')
    expect(probePath('/.env')).toBe('/api/v1/__probe/.env')
    expect(probePath('/phpmyadmin/')).toBe('/api/v1/__probe/phpmyadmin/')
  })
  it('leaves every real page alone', () => {
    for (const p of ['/', '/login', '/dashboard', '/repairs', '/super-admin/guard', '/print/formal/abc', '/sunmi/sales', '/staff/repairs/1', '/r/xyz', '/download', '/manifest.webmanifest']) {
      expect(probePath(p)).toBeNull()
    }
  })
})
