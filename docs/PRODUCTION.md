# GINFORM Traks - production cutover

Status: **prepared 2026-12-11, not deployed.** Staging stays live. The old
collector (`ginform-analytics`) stays untouched until the five production
sites have been proven on Traks.

This document is the operator runbook. It creates a **separate** production
instance; it never reuses staging data, keys, cookies or D1/R2 resources.

## 1. Target topology

| piece           | staging (live)                          | production (this runbook)                                    |
| --------------- | --------------------------------------- | ------------------------------------------------------------ |
| dashboard       | `analytics-staging.ginform.app`         | `analytics.ginform.app`                                      |
| collector       | `analytics-staging-collect.ginform.app` | `analytics-collect.ginform.app`                              |
| API worker      | `traks-staging-api`                     | `traks-production-api`                                       |
| collect worker  | `traks-staging-collect`                 | `traks-production-collect`                                   |
| D1              | `traks-staging-db`                      | `traks-production-db`                                        |
| KV result cache | `traks-staging-r2sql-cache`             | `traks-production-r2sql-cache`                               |
| events bucket   | `traks-staging-events`                  | `traks-events` (new, unused)                                 |
| AE datasets     | `traks_staging_*`                       | `traks_production_*`                                         |
| Pipelines       | staging stream/sink                     | `traks_events_stream` / `traks_events_sink` / `traks_events` |
| auth            | Authentik `ginform-analytics`           | Authentik `ginform-analytics-production`                     |

Five client sites and their production domains are in
[`scripts/production-sites.plan.json`](../scripts/production-sites.plan.json).

## 2. Preconditions

- Fork `GinformHub/traks` main at the commit being promoted (staging is at
  `04316fb`; production should pin the same commit or a later reviewed one).
- Cloudflare access to the **GINFORM Platform** account
  (`54e7d97ddca181d99880b804de80cb55`) with Workers, D1, R2, Pipelines,
  Analytics Engine and DNS permissions.
- Wrangler OAuth session for Workers/Pipelines, or an API token with
  **Pipelines Write** (the current general-purpose `cf` token cannot list
  Pipelines; that is a setup gap, not a product bug).
- Doppler access to `traks-home/prd` for `CATALOG_TOKEN` (the
  `setup-data-platform.sh` script reads it).
- Authentik admin for `id.ginform.app`.
- The generated production secrets file from the preparation handoff
  (root-only path reported in the handoff, never committed).

Check that production resources do **not** already exist:

```powershell
cf d1 list
cf kv namespaces list
cf r2 buckets list
cf workers get traks-production-api
cf workers get traks-production-collect
```

`cf pipelines streams list` must be run with a token that has Pipelines Read.

## 3. Create production resources

### 3.1 D1

```powershell
cd apps/platform/api
../../node_modules/.bin/wrangler.cmd d1 create traks-production-db
# copy the database_id into apps/platform/api/wrangler.production.toml and
# apps/platform/collect/wrangler.production.toml
../../node_modules/.bin/wrangler.cmd d1 migrations apply traks-production-db --remote -c wrangler.production.toml
```

Apply the 30 migrations in `apps/platform/api/src/db/migrations`. Do not point
at staging's D1.

### 3.2 KV result cache

```powershell
../../node_modules/.bin/wrangler.cmd kv namespace create traks-production-r2sql-cache
# copy the id into [[kv_namespaces]] R2SQL_CACHE in the API config
```

### 3.3 R2 + Data Catalog + Pipelines

Use the repository's script; it creates a fresh bucket, enables the catalog,
compaction and snapshot expiry, then the stream, sink and pass-through
pipeline. Its `prod` branch uses `traks-events` / `traks_events_*`, which are
free in this account.

```bash
./scripts/setup-data-platform.sh prod
```

Copy the printed stream ID into `[[pipelines]] stream` in
`apps/platform/collect/wrangler.production.toml`.

Analytics Engine datasets need no creation step; they appear on first write:

- `traks_production_collect_metrics`
- `traks_production_api_metrics`

### 3.4 R2 SQL read token

Create a Cloudflare API token with **Workers R2 SQL Read** scoped to the
account / `traks-events` bucket. That value becomes the API worker secret
`R2_SQL_TOKEN`. Do not reuse a staging token.

## 4. Configuration and secrets

Copy the templates and fill every placeholder:

```powershell
Copy-Item apps/platform/api/wrangler.production.toml.example apps/platform/api/wrangler.production.toml
Copy-Item apps/platform/collect/wrangler.production.toml.example apps/platform/collect/wrangler.production.toml
```

Both real files are git-ignored. Required substitutions:

| placeholder                        | value                                                   |
| ---------------------------------- | ------------------------------------------------------- |
| `<PRODUCTION_D1_DATABASE_ID>`      | id from `wrangler d1 create`                            |
| `<PRODUCTION_KV_NAMESPACE_ID>`     | id from `wrangler kv namespace create`                  |
| `<PRODUCTION_PIPELINES_STREAM_ID>` | stream id printed by the setup script                   |
| `TRAKS_VERSION`                    | the deployed fork commit, e.g. `0.1.48-ginform.04316fb` |

The non-secret production values are already in the templates:
`ENVIRONMENT=production`, `R2_BUCKET_NAME=traks-events`,
`R2_ACCOUNT_ID=54e7d97d...`, `COLLECT_URL=https://analytics-collect.ginform.app`,
`TRAKS_INSTANCE=traks-production`, the Authentik issuer/client id, and
the custom-domain routes. `OWNER_EMAIL` is a secret, not a var.

### 4.1 Secrets

Generate the two application secrets and the claim token once, in the
root-only preparation file (never in the repo, never printed):

```powershell
# Values are in the generated root-only file from the preparation handoff.
# Names only here:
#   BETTER_AUTH_SECRET
#   VISITOR_HASH_SECRET
#   CLAIM_TOKEN
#   OWNER_EMAIL               (analytics@ginform.app; secret on staging too)
#   AUTHENTIK_CLIENT_SECRET   (created in Authentik, not generated)
#   R2_SQL_TOKEN              (created in Cloudflare, not generated)
```

Set them after the first deploy (Wrangler secrets are write-only):

```powershell
cd apps/platform/collect
../../node_modules/.bin/wrangler.cmd secret put VISITOR_HASH_SECRET -c wrangler.production.toml

cd ../api
../../node_modules/.bin/wrangler.cmd secret put BETTER_AUTH_SECRET -c wrangler.production.toml
../../node_modules/.bin/wrangler.cmd secret put R2_SQL_TOKEN -c wrangler.production.toml
../../node_modules/.bin/wrangler.cmd secret put AUTHENTIK_CLIENT_SECRET -c wrangler.production.toml
../../node_modules/.bin/wrangler.cmd secret put OWNER_EMAIL -c wrangler.production.toml
../../node_modules/.bin/wrangler.cmd secret put CLAIM_TOKEN -c wrangler.production.toml
```

`OWNER_EMAIL=analytics@ginform.app` plus `CLAIM_TOKEN` must be in place
**before** the first request, otherwise anyone who finds the new hostname could
claim the instance.

### 4.2 Email sender

Traks **does not send email today**. Invitations are links shown in the
Members panel and delivered out of band; there is no `sendInvitationEmail`
hook and no `RESEND_API_KEY` read. `no-reply@ginform.app` is the approved
sender for the optional future path and is reserved in the API template, but
setting `RESEND_API_KEY` now would configure nothing.

For this cutover, deliver the five client invitation links by hand (or from
GINFORM's normal mailbox using `no-reply@ginform.app` as the visible sender).
If emailed invitations are required before launch, that is a code change and a
separate approval, not a configuration toggle.

## 5. Build and deploy

```powershell
cd C:\GINFORM\traks
yarn install
yarn workspace @traks/platform-web build

# collect first: the API binds to its SiteLiveStore DO
.\node_modules\.bin\wrangler.cmd deploy -c apps/platform/collect/wrangler.production.toml
.\node_modules\.bin\wrangler.cmd deploy -c apps/platform/api/wrangler.production.toml
```

Deployment of a Worker custom domain creates the DNS record and edge
certificate. Wait for the certificate to become active before testing.

Verify:

```powershell
curl.exe -sS https://analytics.ginform.app/api/health
curl.exe -sS https://analytics-collect.ginform.app/health
curl.exe -sS https://analytics-collect.ginform.app/t.js -o NUL -w "%{http_code} %{content_type}"
curl.exe -sS https://analytics.ginform.app/api/config
```

`/api/config` must answer `collectUrl: https://analytics-collect.ginform.app`
and `ssoProvider: authentik`.

## 6. DNS and TLS

`ginform.app` has a proxied wildcard `*.ginform.app` CNAME to a Cloudflare
Tunnel (`a6e10e05-...cfargotunnel.com`), used by other project hosts. **Do not
delete or replace the wildcard.** The two Worker custom domains create
specific records at `analytics` and `analytics-collect`; specific records win
over the wildcard.

Check:

```powershell
cf -z ginform.app dns records list --name-exact analytics.ginform.app
cf -z ginform.app dns records list --name-exact analytics-collect.ginform.app
curl.exe -vI https://analytics.ginform.app/ 2>&1 | Select-String "subject|issuer|SSL"
```

TLS is Cloudflare's edge certificate (Universal SSL covers the zone; custom
domains get their own certificate automatically). No manual certificate is
created or uploaded.

If attaching the custom domain refuses because a record exists, use the
Workers custom-domain API with `override_existing_dns_record: true` (or the
dashboard's "Add custom domain" flow); do not delete the wildcard.

## 7. First admin and claim

1. Open `https://analytics.ginform.app`.
2. Claim the instance with `analytics@ginform.app` and the `CLAIM_TOKEN`
   from the root-only file; set a strong password (also generated in that
   file).
3. Confirm `GET /api/me` is the instance owner.
4. If the instance is already claimed by a different account, stop. Do not
   delete the other account; destroy and recreate the production instance
   before any site exists.

Staff owners are added after they sign in with Authentik once:
**Members -> Add GINFORM staff**. The SSO account cannot accept an email
invitation.

## 8. Authentik production application

Create a **new** application/provider (do not edit the staging one):

- Application: `GINFORM Analytics Production`, slug
  `ginform-analytics-production`.
- Provider: OIDC confidential, client id
  `ginform-analytics-production`, issuer mode per provider.
- Redirect URI:
  `https://analytics.ginform.app/api/auth/oauth2/callback/authentik`.
- Scopes: `openid`, `email`, `profile`; the email scope mapping marks
  `email_verified` true.
- Policy: existing `ginform-staff` group only.

Put the client secret in the API worker secret `AUTHENTIK_CLIENT_SECRET`.
Verify the login page shows **Sign in with GINFORM**, and a non-staff
Authentik user is refused.

## 9. Workspaces, sites and keys

Run the provisioning script **after** the admin claim:

```powershell
cd C:\GINFORM\traks
node scripts/provision-production-sites.mjs --dry-run
$env:PROD_EMAIL = 'analytics@ginform.app'
$env:PROD_PASSWORD = '<from the root-only admin credentials file>'
node scripts/provision-production-sites.mjs --out .secrets\production-sites.json
```

It creates (or reuses) one workspace per client and one site per production
domain, and writes the keys to `.secrets\production-sites.json`. The script
refuses a staging base, prints no keys, and is idempotent.

The five sites are:

| workspace                 | domain                        | timezone          |
| ------------------------- | ----------------------------- | ----------------- |
| America Guest House       | `americaguesthouse.com`       | Africa/Porto-Novo |
| Benin Royal Hotel         | `beninroyalhotel.com`         | Africa/Porto-Novo |
| Paradisia Hotel           | `paradisiahotel.bj`           | Africa/Porto-Novo |
| Tang Palace Hotel         | `tangpalacehotel.com.gh`      | Africa/Accra      |
| Douglas Luxury Apartments | `douglasluxuryapartments.com` | Africa/Accra      |

## 10. Client-site promotion

The Tina clones already carry the guarded module and the
`VITE_TRAKS_*` contract (staging tag). Promotion is an environment change, not
a source edit:

```
VITE_TRAKS_ENV=production
VITE_TRAKS_SITE_KEY=<the key for this site from production-sites.json>
VITE_TRAKS_ALLOWED_HOSTS=<apex>,<www>
```

**Critical:** the clone module's `TRAKS_COLLECTOR_SRC` is hardcoded to
`https://analytics-staging-collect.ginform.app/t.js`. The production build
must point at `https://analytics-collect.ginform.app/t.js`. Either change the
constant in each production site's module (the production sites are not the
Tina clones) or add a `VITE_TRAKS_COLLECT_URL` and fail closed when it is
missing. Do not promote a build that still names the staging collector.

Deploy the client site, load it in a real browser on the production host and
confirm a pageview. The dashboard's site must show it.

## 11. Verification

Run the promotion guard before announcing:

```powershell
$env:PROD_COOKIE = '<owner session cookie>'
node scripts/check-test-keys.mjs --prod-keys .secrets\production-sites.json --staging-keys .secrets\staging-keys.txt --built <site-a>\dist --built <site-b>\dist
```

It checks:

- the base is not staging/test;
- `/api/config` points at the production collector and advertises Authentik;
- exactly five sites exist, with the planned domains and no `-test` names;
- every site has a live key and no staging key is attached;
- built client dirs contain no staging host, reference the production
  collector, and contain no key outside the production allowlist;
- `/t.js` answers JavaScript and `/api/health` answers ok.

Ingestion proof on each site:

```powershell
# A real browser visit is the primary proof. A scripted origin check:
curl.exe -sS -o NUL -w "%{http_code}" -X POST https://analytics-collect.ginform.app/api/event ^
  -H "content-type: application/json" -H "origin: https://<the site host>" ^
  --data "{\"s\":\"<site key>\",\"p\":\"/production-check\"}"
```

A POST with a foreign `Origin` must answer 403; the real origin must answer
200/204.

## 12. Rollback

- **Client site:** set `VITE_TRAKS_ENV` back to staging (or restore the old
  collector tag) and redeploy. No analytics history is lost.
- **Worker:** deploy the previous version with
  `wrangler rollback` / `wrangler versions`; the D1/R2 data stays.
- **DNS/TLS:** detach the custom domains; the wildcard tunnel answers 404
  again. The wildcard was never removed.
- **Auth:** unset the `AUTHENTIK_*` variables and redeploy; email/password
  sign-in remains.
- **Old collector:** it was never stopped, so switching the client tags back
  is a one-line change per site.

## 13. Retiring the old collector

Only after all five production sites are proven (at least 14 days of traffic,
no missing pageviews) and the archive is verified:

1. Remove the old collector tag from each production site; deploy.
2. Keep the Worker and dataset for 90 days after the last event (Analytics
   Engine's retention window) so a rollback can still be read.
3. Take one final delta export to the archive bucket (the same queries, new
   cutoff).
4. Stop the Worker (remove its subdomain/routes) only when no site references
   it.
5. Delete the dataset only after the final export is read back and checksummed.
6. Record the decommission date and archive prefix in the handoff.

The old collector is **not** retired by this cutover.

## 14. Known gaps / go-no-go

Go, with the items below closed:

- [ ] Production D1/KV/R2/Pipelines created and recorded in the two configs.
- [ ] All six secrets set; `OWNER_EMAIL` + `CLAIM_TOKEN` present before first request.
- [ ] Authentik production app created and tested; non-staff refused.
- [ ] Admin claimed `analytics@ginform.app`.
- [ ] Provision script created five workspaces/sites; keys in a root-only file.
- [ ] Each production client build uses the **production collector URL**, not
      the staging one.
- [ ] `check-test-keys.mjs` passes with all five built dirs.
- [ ] Real-browser ingestion proven on all five hosts.
- [ ] Rollback path exercised on one site.

No-go until fixed:

- **Collector URL in the client module is staging-only.** `VITE_TRAKS_ENV=production`
  does not change `TRAKS_COLLECTOR_SRC`; a naive promotion would ship the
  production key to the staging collector.
- **Email invitations are not implemented.** Link-only is the supported path.
- **Pipelines permission.** The current `cf` token cannot read or create
  Pipelines; use Wrangler OAuth or a token with Pipelines Write.
- **Authentik production application is not created yet.**
- **DNS/custom domains are not attached yet.** The wildcard tunnel currently
  answers 404 for both hostnames.
