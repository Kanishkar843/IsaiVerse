import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

const productionHeaders = {
  'Content-Security-Policy': [
    "default-src 'self'",
    "base-uri 'none'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'",
    "style-src 'self' 'unsafe-inline'",
    "worker-src 'self'",
  ].join('; '),
  'Permissions-Policy': 'microphone=(self), camera=(), geolocation=()',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
}

export default defineConfig({
  plugins: [react(), {
    name: 'isaiverse-static-headers',
    apply: 'build',
    generateBundle() {
      const siteHeaders = Object.entries(productionHeaders).map(([key, value]) => `  ${key}: ${value}`)
      this.emitFile({
        type: 'asset',
        fileName: '_headers',
        source: ['/*', ...siteHeaders, '', '/assets/*', '  Cache-Control: public, max-age=31536000, immutable', ''].join('\n'),
      })
    },
  }],
  build: {
    rolldownOptions: {
      input: [resolve(import.meta.dirname, 'index.html'), resolve(import.meta.dirname, 'studio/index.html')],
    },
  },
  preview: { headers: productionHeaders },
  test: { include: ['src/**/*.test.ts'] },
})
