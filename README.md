# Northline Supply

Hydrogen storefront + embedded Shopify app + Postgres, built as a six-week
portfolio project. Full sequencing, acceptance criteria, and risks live in
[DEVELOPMENT_PLAN.md](./DEVELOPMENT_PLAN.md).

## Architecture

```
                    ┌──────────────────────────── Shopify (dev store) ────────────────────────────┐
                    │  Storefront API   Customer Account API   Admin API   Webhooks   Checkout   │
                    │                                                     │          Functions +  │
                    │                                                     │          UI ext.      │
                    └──────▲──────────────────▲─────────────────▲─────────┼──────────────────────┘
                           │                  │                 │         │ orders/create, …
                           │ GraphQL          │ OAuth           │ GraphQL │
                ┌──────────┴──────────────────┴───┐   ┌─────────┴─────────▼──────────┐
  shoppers ───▶ │ apps/storefront (Hydrogen,      │   │ apps/shopify-app (embedded,  │ ───▶ Resend/Klaviyo
                │  Oxygen) — cart attr:           │   │  Polaris, webhooks, jobs)   │      (low-stock email)
                │  referral_code                  │   └──────────────┬───────────────┘
                └─────────────────────────────────┘                  │
                                                        ┌─────────────▼──────────────┐
                                                        │ packages/db (Postgres,     │
                                                        │  migrations, typed queries)│
                                                        └────────────────────────────┘
```

The two apps share no runtime. They communicate only through Shopify: the
storefront writes `referral_code` into cart attributes, and the app reads it
back from the `orders/create` webhook payload.

Referral links look like `/products/<handle>?ref=CODE` (any page works). The
storefront keeps the code in a first-party cookie for 30 days (latest link
wins) and writes it to the cart once one exists; see
`apps/storefront/app/lib/referral.ts`.

## Repository layout

| Path | What it is |
|---|---|
| `apps/storefront` | Hydrogen (React Router 7) storefront, deployed to Oxygen |
| `apps/shopify-app` | Embedded Remix app — Polaris dashboard, webhooks, seed scripts |
| `apps/shopify-app/extensions` | Checkout/UI extensions (weeks 4–5) |
| `packages/db` | Drizzle schema, migrations, and typed queries shared by the app |

## Getting started

```bash
pnpm install
pnpm verify            # typecheck + lint + test + build across the monorepo
```

### Environment

Copy each `.env.example` and fill in:

- **`apps/storefront/.env`** — `PUBLIC_STORE_DOMAIN` (required with a token),
  `PRIVATE_STOREFRONT_API_TOKEN` (Storefront API **private** token; without it
  the storefront runs against the tokenless mock.shop demo),
  `PUBLIC_STOREFRONT_ID` (optional, enables Shopify Analytics), and for
  customer accounts `SHOP_ID`, `PUBLIC_CUSTOMER_ACCOUNT_API_CLIENT_ID`,
  `SESSION_SECRET`. On Oxygen a linked storefront injects these.
- **`apps/shopify-app/.env`** — created by `shopify app dev`
  (`SHOPIFY_API_KEY`, `SHOPIFY_API_SECRET`, `SHOPIFY_APP_URL`, `SCOPES`),
  plus `DATABASE_URL` (Postgres) and, for seeding, `SHOPIFY_STORE_DOMAIN` +
  `SHOPIFY_ADMIN_ACCESS_TOKEN` (custom-app Admin API token).

### Database (Railway Postgres)

```bash
pnpm db:generate       # generate SQL migrations from src/schema.ts
pnpm db:migrate        # apply them (needs DATABASE_URL)
pnpm db:studio         # Drizzle Studio
```

Conventions (task 10): money is stored as integer minor units plus a
3-character currency code; Shopify resources are keyed by GID with unique
constraints; webhook delivery IDs are deduped by a unique constraint.

### Seeding

```bash
pnpm seed                      # catalog → dev store, referral codes → Postgres
pnpm seed -- --db-only         # Postgres only (200 synthetic attributed orders)
pnpm seed -- --with-orders 500
```

The catalog seed needs an Admin API token with `write_products`,
`write_publications`, `read_publications`, `write_inventory` and
`read_locations`. It creates product metafield definitions with storefront
access, publishes products and collections to every sales channel (limit with
`SEED_PUBLICATIONS="Hydrogen,Online Store"`), and sets starting stock at the
first active location (override with `SEED_LOCATION_ID`). Stock is set only
when a variant is first created, so re-seeding never overwrites real levels.

Re-running never duplicates: products/collections upsert by handle, orders
upsert by GID, attributions are unique per (line item, referral code).

### Development servers

```bash
pnpm dev:storefront    # Hydrogen dev server
pnpm dev:app           # Shopify app dev (CLI tunnel)
```

## CI / deployment

`.github/workflows/ci.yml` runs typecheck/lint/test in parallel per workspace
on every PR, builds all workspaces, and — on merges to `main` — deploys the
storefront to Oxygen when `SHOPIFY_OXYGEN_DEPLOY_TOKEN` is configured.
The embedded app and Postgres run on Railway (Dockerfile at
`apps/shopify-app/Dockerfile`, build context = repo root).

## Status

Phase 1 (Week 1) complete — monorepo scaffold, `packages/db` schema pulled
forward (task 10), seed script skeleton (task 1), CI + Oxygen deploy job
(task 3). Next: storefront fragments and component library (tasks 4, 8).
