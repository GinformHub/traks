#!/usr/bin/env node
/**
 * Create the five GINFORM production workspaces and sites in a Traks instance.
 *
 * The script is deliberately separate from the deploy: it runs only after the
 * production API is live and the first admin has claimed the instance. It is
 * idempotent - a workspace is matched by name and a site by domain - so a retry
 * after a partial run does not duplicate anything.
 *
 * Site keys are returned only at creation and by the owner-only site read. The
 * script writes them to a root-only JSON file and never prints them.
 *
 * Usage:
 *   PROD_EMAIL=analytics@ginform.app PROD_PASSWORD=... \
 *     node scripts/provision-production-sites.mjs --out .secrets/production-sites.json
 *
 *   node scripts/provision-production-sites.mjs --credentials .secrets/admin-credentials.json
 *   node scripts/provision-production-sites.mjs --dry-run
 *
 * Refuses a base URL that looks like staging or a test host.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const flag = name => args.includes(name);

const BASE = String(
  arg('--base', process.env.PROD_BASE || 'https://analytics.ginform.app')
).replace(/\/$/, '');
const PLAN_PATH = resolve(arg('--plan', 'scripts/production-sites.plan.json'));
const OUT_PATH = resolve(arg('--out', process.env.PROD_OUT || '.secrets/production-sites.json'));
const CREDENTIALS_PATH = arg('--credentials', process.env.PROD_CREDENTIALS || '');
const STAGING_KEYS_PATH = arg('--staging-keys', process.env.PROD_STAGING_KEYS || '');
const DRY_RUN = flag('--dry-run');

function fail(message) {
  console.error('provision-production-sites: FAIL');
  console.error('  - ' + message);
  process.exit(1);
}

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (err) {
    fail('cannot read ' + path + ': ' + err.message);
  }
}

const plan = readJson(PLAN_PATH);
if (!Array.isArray(plan.clients) || plan.clients.length === 0) fail('plan has no clients');

let host;
try {
  host = new URL(BASE).hostname.toLowerCase();
} catch {
  fail('base is not a URL: ' + BASE);
}
if (!BASE.startsWith('https://')) fail('base must be https');
if (
  host.includes('staging') ||
  host.includes('-test') ||
  host === 'localhost' ||
  host === '127.0.0.1'
) {
  fail('refusing a staging/test base: ' + host);
}

if (DRY_RUN) {
  console.log('DRY RUN - no requests, no files written');
  console.log('base: ' + BASE);
  for (const client of plan.clients) {
    console.log(
      '  ' +
        client.workspace +
        ' -> ' +
        client.site +
        ' (' +
        client.domain +
        ', ' +
        client.timezone +
        ')'
    );
  }
  process.exit(0);
}

let email = process.env.PROD_EMAIL || '';
let password = process.env.PROD_PASSWORD || '';
if (CREDENTIALS_PATH) {
  const creds = readJson(resolve(CREDENTIALS_PATH));
  email = creds.email || email;
  password = creds.password || password;
}
let cookie = process.env.PROD_COOKIE || '';

async function signIn() {
  if (!email || !password) fail('set PROD_EMAIL/PROD_PASSWORD or --credentials');
  const res = await fetch(BASE + '/api/auth/sign-in/email', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: BASE },
    body: JSON.stringify({ email, password }),
    redirect: 'manual',
  });
  const text = await res.text().catch(() => '');
  if (!res.ok) fail('sign-in failed: HTTP ' + res.status + ' ' + text.slice(0, 200));
  const setCookies =
    typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
  cookie = setCookies.map(value => value.split(';')[0]).join('; ');
  if (!cookie) fail('sign-in returned no session cookie');
}

async function api(path, init = {}) {
  const res = await fetch(BASE + path, {
    ...init,
    headers: {
      'content-type': 'application/json',
      origin: BASE,
      cookie,
      ...(init.headers || {}),
    },
    redirect: 'manual',
  });
  const text = await res.text().catch(() => '');
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  if (!res.ok) {
    const reason =
      typeof body === 'string' ? body.slice(0, 300) : JSON.stringify(body).slice(0, 300);
    fail((init.method || 'GET') + ' ' + path + ' -> HTTP ' + res.status + ': ' + reason);
  }
  return body;
}

const unwrap = value =>
  value && typeof value === 'object' && 'data' in value ? value.data : value;

const slugify = name =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 30) || 'workspace';

async function main() {
  if (!cookie) await signIn();

  const me = unwrap(await api('/api/me'));
  const signedInEmail = String(me?.email || '');
  if (email && signedInEmail && signedInEmail.toLowerCase() !== email.toLowerCase()) {
    fail('signed in as ' + signedInEmail + ', not ' + email);
  }

  const allSites = unwrap(await api('/api/sites')) || [];
  const siteByDomain = new Map(
    allSites.map(site => [String(site.domain || '').toLowerCase(), site])
  );

  const stagingKeys = STAGING_KEYS_PATH
    ? readFileSync(resolve(STAGING_KEYS_PATH), 'utf8')
        .split(/\s+/)
        .map(value => value.trim())
        .filter(Boolean)
    : [];

  const results = [];
  for (const client of plan.clients) {
    const current = unwrap(await api('/api/workspaces')) || [];
    let workspace = current.find(item => item.name === client.workspace);

    if (!workspace) {
      const created = unwrap(
        await api('/api/auth/organization/create', {
          method: 'POST',
          body: JSON.stringify({
            name: client.workspace,
            slug: slugify(client.workspace) + '-' + Math.random().toString(36).slice(2, 8),
          }),
        })
      );
      if (!created?.id) fail('workspace create returned no id for ' + client.workspace);
      const after = unwrap(await api('/api/workspaces')) || [];
      workspace =
        after.find(item => item.id === created.id) ||
        after.find(item => item.name === client.workspace);
      if (!workspace) fail('created workspace is not visible to this admin: ' + client.workspace);
    }

    const existing = siteByDomain.get(client.domain.toLowerCase());
    if (existing && existing.workspaceId && existing.workspaceId !== workspace.id) {
      fail(
        'domain ' +
          client.domain +
          ' already belongs to another workspace (' +
          existing.workspaceId +
          '), not ' +
          workspace.id
      );
    }

    let site = existing;
    let key = '';
    if (!site) {
      const created = await api('/api/sites', {
        method: 'POST',
        body: JSON.stringify({
          workspaceId: workspace.id,
          name: client.site,
          domain: client.domain,
          timezone: client.timezone,
        }),
      });
      site = unwrap(created);
      key = String(created?.key || '');
      if (!site?.id) fail('site create returned no id for ' + client.domain);
      siteByDomain.set(client.domain.toLowerCase(), site);
    } else {
      const detail = unwrap(await api('/api/sites/' + site.id));
      const keys = Array.isArray(detail?.apiKeys) ? detail.apiKeys : [];
      const live = keys.find(
        item => !item.revokedAt && String(item.key || '').startsWith('pb_live_')
      );
      key = String(live?.key || '');
    }

    if (!key.startsWith('pb_live_')) fail('no live pb_live_ site key for ' + client.domain);
    if (stagingKeys.includes(key)) fail('site ' + client.domain + ' still carries a staging key');

    results.push({
      workspace: workspace.name,
      workspaceId: workspace.id,
      site: site.name,
      siteId: site.id,
      domain: client.domain,
      timezone: client.timezone,
      key,
      created: !existing,
    });
  }

  const payload = {
    base: BASE,
    generated_at: new Date().toISOString(),
    signed_in_as: signedInEmail || email,
    workspaces: results.map(item => ({ name: item.workspace, id: item.workspaceId })),
    sites: results.map(item => ({
      workspace: item.workspace,
      workspaceId: item.workspaceId,
      site: item.site,
      siteId: item.siteId,
      domain: item.domain,
      timezone: item.timezone,
      key: item.key,
    })),
  };

  mkdirSync(dirname(OUT_PATH), { recursive: true });
  writeFileSync(OUT_PATH, JSON.stringify(payload, null, 2) + '\n', { mode: 0o600 });
  if (process.platform === 'win32') {
    try {
      execFileSync(
        'icacls',
        [OUT_PATH, '/inheritance:r', '/grant:r', process.env.USERNAME + ':(R,W)'],
        {
          stdio: 'ignore',
        }
      );
    } catch {
      console.warn('warning: could not restrict ACLs on ' + OUT_PATH);
    }
  }

  console.log('provision-production-sites: OK - ' + results.length + ' production sites');
  for (const item of results) {
    console.log(
      '  ' +
        item.workspace +
        ' -> ' +
        item.domain +
        ' (' +
        item.siteId +
        ')' +
        (item.created ? ' created' : ' existing')
    );
  }
  console.log('Site keys are in ' + OUT_PATH + ' (root-only; not printed).');
}

main().catch(err => fail(err instanceof Error ? err.message : String(err)));
