import { Sarabun } from 'next/font/google'

/**
 * Sarabun — the usual font of Thai official documents. Bundled with the site at build time:
 * the site's CSP allows fonts only from itself, so loading it from Google at print time was
 * blocked and documents fell back to the browser's own sans-serif.
 */
export const sarabun = Sarabun({
  subsets: ['thai', 'latin'],
  weight:  ['400', '600', '700'],
  display: 'swap',
})

/** Use as a CSS font-family value */
export const sarabunFamily = `${sarabun.style.fontFamily}, sans-serif`
