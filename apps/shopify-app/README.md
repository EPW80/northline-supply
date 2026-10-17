# @northline/shopify-app — Northline Supply embedded app

Embedded Remix app for the Northline Supply dev store: Polaris dashboard,
webhook handlers, jobs, and the seed scripts. Deployed separately from the
Hydrogen storefront (see the root [README](../../README.md) for architecture).

## What lives here

- `app/routes/webhooks.*` — Shopify webhooks. `orders/create` upserts the
  order + line items, attributes referral codes, and dedupes on
  `X-Shopify-Webhook-Id` (unique constraint in `packages/db`). The three GDPR
  compliance topics are implemented (`customers/data_request`,
  `customers/redact`, `shop/redact`).
- `app/lib/order-webhook.ts` — pure mapping of the REST-format webhook
  payload onto the DB ingest shape (unit-testable without Shopify).
- `scripts/seed/` — idempotent catalog → dev store (`productSet` upserts by
  handle) and synthetic attributed orders → Postgres. Run with `pnpm seed`
  from the repo root.
- `extensions/` — Shopify CLI extensions (volume-discount Function,
  thank-you page UI extension, Liquid reviews block — weeks 4–5).

## Sessions & database

Sessions and business data share the `@northline/db` Drizzle/Postgres
instance (`DATABASE_URL`), via the official
`@shopify/shopify-app-session-storage-drizzle` adapter. The `session` table
shape is dictated by that adapter (camelCase columns).

## Local development

```bash
pnpm dev:app          # shopify app dev (from repo root) — creates .env
pnpm --filter @northline/shopify-app typecheck
pnpm --filter @northline/shopify-app lint
pnpm --filter @northline/shopify-app build
```

Configuration: `shopify.app.toml` (scopes, webhook subscriptions, API
version 2026-10).
