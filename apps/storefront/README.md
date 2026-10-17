# @northline/storefront — Northline Supply Hydrogen storefront

Hydrogen (React Router 7) storefront for Northline Supply, deployed to
Shopify Oxygen. See the root [README](../../README.md) for architecture.

## Local development

```bash
cp .env.example .env   # fill in PUBLIC_STORE_DOMAIN + PUBLIC_STOREFRONT_API_TOKEN
pnpm dev:storefront    # from repo root
```

## Scripts

| Command | What it does |
|---|---|
| `pnpm --filter @northline/storefront dev` | Vite dev server |
| `pnpm --filter @northline/storefront build` | Production build (`dist/`) |
| `pnpm --filter @northline/storefront deploy` | Deploy to Oxygen (needs `SHOPIFY_OXYGEN_DEPLOY_TOKEN`) |
| `pnpm --filter @northline/storefront typecheck` | typegen + tsc + gql.tada check |
| `pnpm --filter @northline/storefront lint` | ESLint |
| `pnpm --filter @northline/storefront test` | `node --test` unit tests in `__test__/` |

The referral flow (`?ref=CODE` stored as a cart attribute) is wired up in
week 2 with the PDP/cart work (tasks 6–7).
