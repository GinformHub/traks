#!/usr/bin/env node
/**
 * Production promotion guard for GINFORM Traks.
 *
 * Fails when a production instance or a built site still carries staging
 * identifiers, or when the five production sites do not match the plan.
 *
 * Usage:
 *   PROD_TOKEN=... node scripts/check-test-keys.mjs --built ../site-a/dist --built ../site-b/dist
 *
 *   PROD_COOKIE="better-auth.session_token=..." node scripts/check-test-keys.mjs \
 *     --prod-keys .secrets/production-sites.json \
 *     --staging-keys .secrets/staging-keys.txt \
 *     --built dist-a --built dist-b
 *
 * Flags:
 *   --base <url>            default https://analytics.ginform.app
 *   --plan <file>           default scripts/production-sites.plan.json
 *   --prod-keys <file>      provision-production-sites.mjs output (allowlist)
 *   --staging-keys <file>   one staging key per line
 *   --built <dir>           repeatable; scans built client sites
 *   --expect-sites <n>      default = number of clients in the plan
 *
 * Never prints a site key. Exit 1 means do not promote.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const args = process.argv.slice(2);
const values = [];
const builtDirs = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--built') {
    if (!args[i + 1]) {
      console.error('--built needs a directory');
      process.exit(2);
    }
    builtDirs.push(resolve(args[++i]));
  } else if (args[i].startsWith('--')) {
    values.push(args[i], args[i + 1] ?? '');
    i++;
  }
}
const arg = (name, fallback) => {
  const i = values.indexOf(name);
  return i >= 0 && values[i + 1] ? values[i + 1] : fallback;
};
const BASE = String(
  arg('--base', process.env.PROD_BASE || 'https://analytics.ginform.app')
).replace(/\/$/, '');
const PLAN_PATH = resolve(arg('--plan', 'scripts/production-sites.plan.json'));
const PROD_KEYS_PATH = arg('--prod-keys', process.env.PROD_KEYS || '');
const STAGING_KEYS_PATH = arg('--staging-keys', process.env.PROD_STAGING_KEYS || '');
const EXPECT_SITES = Number(arg('--expect-sites', '') || 0);

const problems = [];
const note = message => console.log('note: ' + message);

function fail(message) {
  problems.push(message);
}

let host;
try {
  host = new URL(BASE).hostname.toLowerCase();
} catch {
  console.error('base is not a URL: ' + BASE);
  process.exit(2);
}
if (!BASE.startsWith('https://')) fail('base is not https: ' + BASE);
if (
  host.includes('staging') ||
  host.includes('-test') ||
  host === 'localhost' ||
  host === '127.0.0.1'
) {
  fail('base looks like staging/test: ' + host);
}

const plan = JSON.parse(readFileSync(PLAN_PATH, 'utf8'));
const expectedSites = EXPECT_SITES || plan.clients.length;

function readKeys(path) {
  if (!path) return [];
  return readFileSync(resolve(path), 'utf8')
    .split(/\s+/)
    .map(value => value.trim())
    .filter(Boolean);
}

const stagingKeys = new Set(readKeys(STAGING_KEYS_PATH));
let prodKeys = new Set();
if (PROD_KEYS_PATH) {
  const parsed = JSON.parse(readFileSync(resolve(PROD_KEYS_PATH), 'utf8'));
  for (const site of parsed.sites || []) if (site.key) prodKeys.add(site.key);
}

const headers = {};
if (process.env.PROD_TOKEN) headers.Authorization = 'Bearer ' + process.env.PROD_TOKEN;
else if (process.env.PROD_COOKIE) headers.Cookie = process.env.PROD_COOKIE;
else {
  console.error('Set PROD_TOKEN (personal Traks token, manage scope) or PROD_COOKIE');
  process.exit(2);
}

async function getJson(path) {
  const res = await fetch(BASE + path, { headers, redirect: 'manual' });
  const text = await res.text().catch(() => '');
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  if (!res.ok) {
    fail(
      'GET ' +
        path +
        ' -> HTTP ' +
        res.status +
        ' ' +
        String(typeof body === 'string' ? body : JSON.stringify(body)).slice(0, 200)
    );
    return null;
  }
  return body;
}

const unwrap = value =>
  value && typeof value === 'object' && 'data' in value ? value.data : value;

async function checkInstance() {
  const health = await getJson('/api/health');
  if (!health || health.status !== 'ok') fail('/api/health did not answer ok');

  const config = await getJson('/api/config');
  if (!config) return;
  if (config.collectUrl !== plan.collector) {
    fail('/api/config collectUrl is ' + config.collectUrl + ', expected ' + plan.collector);
  }
  if (config.ssoProvider !== 'authentik')
    fail('/api/config does not advertise the Authentik SSO provider');

  const sites = unwrap(await getJson('/api/sites'));
  if (!Array.isArray(sites)) {
    fail('/api/sites did not return a list');
    return;
  }
  if (sites.length !== expectedSites) {
    fail('expected ' + expectedSites + ' production sites, found ' + sites.length);
  }

  const byDomain = new Map(sites.map(site => [String(site.domain || '').toLowerCase(), site]));
  for (const client of plan.clients) {
    const site = byDomain.get(client.domain.toLowerCase());
    if (!site) {
      fail('missing production site for ' + client.domain);
      continue;
    }
    if (/-test/i.test(String(site.name || ''))) fail('site still marked test: ' + site.name);
    if (/-test/i.test(String(site.domain || ''))) fail('domain still marked test: ' + site.domain);
    if (String(site.domain || '').includes('staging'))
      fail('staging domain in production: ' + site.domain);
  }
  for (const site of sites) {
    if (
      !plan.clients.some(
        client => client.domain.toLowerCase() === String(site.domain || '').toLowerCase()
      )
    ) {
      fail('unexpected site in production: ' + site.domain);
    }
  }

  const seen = new Set();
  for (const site of sites) {
    const detail = unwrap(await getJson('/api/sites/' + site.id));
    const keys = Array.isArray(detail?.apiKeys) ? detail.apiKeys : [];
    const live = keys.filter(
      item => !item.revokedAt && String(item.key || '').startsWith('pb_live_')
    );
    if (live.length === 0) {
      fail('no live site key for ' + site.domain);
      continue;
    }
    for (const item of live) {
      if (stagingKeys.has(item.key)) fail('staging key still attached to ' + site.domain);
      if (seen.has(item.key)) fail('duplicate site key across production sites');
      seen.add(item.key);
    }
  }

  const script = await fetch(plan.collectorScript, { redirect: 'manual' });
  if (!script.ok) fail('collector script ' + plan.collectorScript + ' -> HTTP ' + script.status);
  const type = script.headers.get('content-type') || '';
  if (!type.includes('javascript'))
    fail('collector script content-type is not javascript: ' + type);
}

function textFiles(dir) {
  const out = [];
  const walk = current => {
    for (const entry of readdirSync(current)) {
      if (entry === 'node_modules' || entry === '.git' || entry === '.turbo') continue;
      const full = join(current, entry);
      const stat = statSync(full);
      if (stat.isDirectory()) walk(full);
      else if (/\.(?:html|js|mjs|cjs|ts|tsx|jsx|css|txt|json|webmanifest)$/.test(entry))
        out.push(full);
    }
  };
  walk(dir);
  return out;
}

function scanBuilt() {
  let sawProdCollector = false;
  for (const dir of builtDirs) {
    let stat;
    try {
      stat = statSync(dir);
    } catch {
      fail('built dir not found: ' + dir);
      continue;
    }
    if (!stat.isDirectory()) {
      fail('--built is not a directory: ' + dir);
      continue;
    }
    for (const file of textFiles(dir)) {
      const text = readFileSync(file, 'utf8');
      const label = file.slice(dir.length + 1);
      if (text.includes(plan.collector)) sawProdCollector = true;
      if (
        text.includes('analytics-staging-collect.ginform.app') ||
        text.includes('analytics-staging.ginform.app')
      ) {
        fail('staging analytics host in ' + dir + '\\' + label);
      }
      for (const key of stagingKeys) {
        if (text.includes(key)) fail('staging site key in ' + dir + '\\' + label);
      }
      if (prodKeys.size > 0) {
        const matches = text.match(/pb_live_[a-z0-9]+/g) || [];
        for (const match of matches) {
          if (!prodKeys.has(match)) fail('unknown site key in ' + dir + '\\' + label);
        }
      }
    }
  }
  if (builtDirs.length > 0 && !sawProdCollector) {
    fail('no built dir references the production collector ' + plan.collector);
  }
  if (builtDirs.length > 0 && prodKeys.size === 0) {
    note('no --prod-keys allowlist: built dirs were checked for staging hosts/keys only');
  }
}

await checkInstance();
scanBuilt();

if (problems.length > 0) {
  console.error('check-test-keys: FAIL - do not promote');
  for (const problem of problems) console.error('  - ' + problem);
  process.exit(1);
}
console.log(
  'check-test-keys: PASS - ' +
    expectedSites +
    ' production sites, production collector, no staging host or key' +
    (builtDirs.length ? ' in ' + builtDirs.length + ' built dir(s)' : '')
);
