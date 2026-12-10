/**
 * Regenerate every logo/icon asset from the GINFORM Analytics mark - the SVGs
 * in public/ (logo, dark, mono, favicon) plus all raster favicons and the
 * touch icon.
 *
 * The mark: three ascending bars on a denim tile, the tallest in GINFORM's
 * leaf green. Flat shapes only; the tile carries the brand on light grounds.
 *
 * Run: node scripts/generate-logos.js  (from apps/platform/web)
 */
import sharp from 'sharp';
import pngToIco from 'png-to-ico';
import path from 'node:path';
import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const PUB = p => path.join(path.dirname(fileURLToPath(import.meta.url)), '../public', p);

const DENIM = '#021D42';
const MID = '#094D9A';
const LIT = '#1374E1';
const LEAF = '#3F9D4F';
const OFF_WHITE = '#F7F8FA';

/** The mark on a 64 grid: three bars, ascending. */
const bars = (a = MID, b = LIT, c = LEAF) => `
  <rect x="14" y="35" width="8" height="15" rx="2.5" fill="${a}"/>
  <rect x="28" y="27" width="8" height="23" rx="2.5" fill="${b}"/>
  <rect x="42" y="15" width="8" height="35" rx="2.5" fill="${c}"/>`;

const svg = body => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none">${body}
</svg>`;

const tile = (inner, ground = DENIM, rx = 15) =>
  svg(`<rect width="64" height="64" rx="${rx}" fill="${ground}"/>${inner}`);

const markMono = `
  <rect x="14" y="35" width="8" height="15" rx="2.5" fill="currentColor"/>
  <rect x="28" y="27" width="8" height="23" rx="2.5" fill="currentColor"/>
  <rect x="42" y="15" width="8" height="35" rx="2.5" fill="currentColor"/>`;

const faviconSvg = tile(bars());

const touchIcon = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 180 180">
  <rect width="180" height="180" fill="${DENIM}"/>
  <g transform="translate(37.2,37.2) scale(1.65)">${bars()}</g>
</svg>`;

const ogSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630"
  font-family="Helvetica Neue, Helvetica, Arial, sans-serif">
  <rect width="1200" height="630" fill="${DENIM}"/>
  <g transform="translate(96,196) scale(3.1)">${bars()}</g>
  <text x="418" y="299" font-size="64" font-weight="bold" letter-spacing="-1.5" fill="#FFFFFF">GINFORM Analytics</text>
  <text x="418" y="357" font-size="27" fill="#B9C6D8">Privacy-first web analytics, self-hosted on Cloudflare</text>
  <text x="418" y="410" font-size="21" font-weight="bold" fill="#8FD19A">no cookies<tspan dx="16" fill="#7E8FA6" font-weight="normal">&#183;</tspan><tspan dx="16" fill="#B9C6D8">your data, your account</tspan></text>
</svg>`;

async function render(src, size, out) {
  await sharp(Buffer.from(src), { density: 300 }).resize(size, size).png().toFile(PUB(out));
  console.log(`  public/${out} (${size}px)`);
}

// ── vector sources ──
await writeFile(PUB('logo.svg'), tile(bars()) + '\n');
await writeFile(PUB('logo-dark.svg'), tile(bars(), OFF_WHITE) + '\n');
await writeFile(PUB('logo-mono.svg'), svg(markMono) + '\n');
await writeFile(PUB('favicon.svg'), faviconSvg + '\n');
console.log('  public/logo.svg, logo-dark.svg, logo-mono.svg, favicon.svg');

// ── rasters ──
await render(tile(bars()), 16, 'favicon-16x16.png');
await render(tile(bars()), 32, 'favicon-32x32.png');
await render(tile(bars()), 48, 'favicon-48x48.png');
await render(tile(bars()), 96, 'favicon.png');
await render(touchIcon, 180, 'apple-touch-icon.png');

await sharp(Buffer.from(ogSvg)).png().toFile(PUB('og.png'));
console.log('  public/og.png (1200x630)');

const ico = await pngToIco(
  ['favicon-16x16.png', 'favicon-32x32.png', 'favicon-48x48.png'].map(PUB)
);
await writeFile(PUB('favicon.ico'), ico);
console.log('  public/favicon.ico');
