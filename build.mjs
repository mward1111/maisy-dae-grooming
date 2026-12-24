// Builds dist/: index.html holds the whole app; the other files let phones install it.
import { build } from 'esbuild'
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'

const font = f => `data:font/woff2;base64,${readFileSync(`node_modules/@fontsource-variable/${f}/files/${f}-latin-wght-normal.woff2`).toString('base64')}`
const image = (path, type) => JSON.stringify(`data:image/${type};base64,${readFileSync(path).toString('base64')}`)
const css = readFileSync('src/app.css', 'utf8').replace('GABARITO', () => font('gabarito')).replace('FIGTREE', () => font('figtree'))
const js = (await build({ entryPoints: ['src/ui/main.tsx'], bundle: true, minify: true, write: false, format: 'iife', target: 'es2022', charset: 'utf8',
  define: { MAISY: image('src/maisy.webp', 'webp'), ICON: image('static/icon-180.png', 'png') } })).outputFiles[0].text
rmSync('dist', { recursive: true, force: true })
mkdirSync('dist')
cpSync('static', 'dist', { recursive: true })
writeFileSync('dist/index.html', `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Maisy Dae Grooming</title>
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'unsafe-inline'; font-src data:; img-src 'self' data: blob:">
<meta name="theme-color" content="#86d1cb"><meta name="format-detection" content="telephone=no">
<meta name="apple-mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-status-bar-style" content="default"><meta name="apple-mobile-web-app-title" content="Maisy Dae">
<link rel="icon" href="icon-192.png"><link rel="apple-touch-icon" href="icon-180.png">
<script>if(location.protocol.startsWith('http'))document.head.insertAdjacentHTML('beforeend','<link rel="manifest" href="manifest.webmanifest">')</script>
<style>${css}</style></head><body><div id="app"></div><script>${js.replaceAll('</script', '<\\/script')}</script></body></html>`)
console.log(`Built dist/index.html (${Math.round(readFileSync('dist/index.html').length / 1024)} KB)`)

const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript', png: 'image/png', webmanifest: 'application/manifest+json' }
export const serve = port => createServer((q, r) => {
  const name = new URL(q.url, 'http://x').pathname.slice(1) || 'index.html'
  try { const body = readFileSync(`dist/${name.replaceAll('..', '')}`); r.writeHead(200, { 'content-type': TYPES[name.split('.').pop()] ?? 'text/plain' }).end(body) } catch { r.writeHead(404).end('Not found') }
}).listen(port)
if (process.argv.includes('--serve')) { serve(4173); console.log('Open http://localhost:4173') }
