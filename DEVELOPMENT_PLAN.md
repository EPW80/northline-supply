# Northline Supply — Development Plan

Hydrogen storefront + embedded Shopify app + Postgres, built as a 6-week portfolio project.
Source: `northline_supply_build_plan.xlsx` (24 tasks, 5 phases). The spreadsheet stays the status tracker; this document covers sequencing, dependencies, definition of done, and risks.

**Calendar (assuming a Monday 19 Oct 2026 start)**

| Week | Dates | Phase focus | Demo at end of week |
|---|---|---|---|
| 1 | Oct 19–23 | Setup | Seeded dev store, green CI, a "hello" Hydrogen page live on Oxygen |
| 2 | Oct 26–30 | Storefront | Browse → PDP → add to cart on a deployed URL |
| 3 | Nov 2–6 | Storefront finish + backend start | Search, accounts, cart drawer; Postgres schema migrated |
| 4 | Nov 9–13 | App and backend | Order webhook → DB row → referral attributed → shown in Polaris dashboard |
| 5 | Nov 16–20 | Shopify extensions | Volume discount applies at checkout; thank-you page shows referral link |
| 6 | Nov 23–27 | Hardening and presentation | e2e + Lighthouse + k6 green, README published |

Week 6 contains US Thanksgiving (Nov 26). Treat Nov 30 – Dec 4 as a buffer week rather than slack to spend early.

---

## 1. Target architecture

```
                    ┌──────────────────────────── Shopify (dev store) ────────────────────────────┐
                    │  Storefront API   Customer Account API   Admin API   Webhooks   Checkout   │
                    │                                                     │          Functions + │
                    │                                                     │          UI ext.     │
                    └──────▲──────────────────▲─────────────────▲─────────┼──────────────────────┘
                           │                  │                 │         │ orders/create,
                           │ GraphQL          │ OAuth           │ GraphQL │ products/update,
                           │ (codegen types)  │                 │         │ inventory_levels/update
               ┌───────────┴──────────────────┴───┐   ┌─────────┴─────────▼──────────┐
 shoppers ───▶ │ apps/storefront (Hydrogen, Oxygen)│   │ apps/shopify-app (embedded,  │ ───▶ Resend/Klaviyo
               │ cart attr: referral_code          │   │ Polaris, webhooks, jobs)     │      (low-stock email)
               └───────────────────────────────────┘   └──────────────┬───────────────┘
                                                                      │
                                                        ┌─────────────▼──────────────┐
                                                        │ packages/db  (Postgres,     │
                                                        │ migrations, typed queries)  │
                                                        └─────────────────────────────┘
```

The two apps share no runtime. They communicate only through Shopify: the storefront writes `referral_code` into cart attributes, and the app reads it from the `orders/create` payload. That boundary is worth calling out in the README.

---

## 2. Changes to the spreadsheet's sequencing

The task list is sound. A few items are scheduled too late, or depend on each other across phases without saying so:

1. **Deploy to Oxygen in Week 1 (pull part of task 21 forward).** The Customer Account API (task 7) needs a public HTTPS origin registered in the Hydrogen channel, and a live URL lets every later week end in a real demo. Lighthouse budgets can stay in Week 6, but a bare deploy-on-merge belongs in task 3.
2. **Choose and provision hosting for the app and Postgres in Week 1.** The embedded app needs a host for production webhooks; the CLI tunnel only covers local development. Options include Railway, Fly, or Render for the app, and Neon, Supabase, or Railway for Postgres. Decide by the end of Week 1 so that task 10 is not blocked.
3. **Start schema design (task 10) at the end of Week 2.** It is the costliest decision to undo, and tasks 11–15 all depend on it. Spend an Opus session on the design while the storefront work finishes.
4. **Make the referral dependency explicit.** Task 12 (attribution) needs the storefront to capture `?ref=` into cart attributes. Add that as a subtask of task 6/7 (cart), or the backend has nothing to attribute.
5. **Write tests as you go.** Task 20 should *finish* e2e coverage, not start it. Add one Playwright smoke test (home → PDP → add to cart) in Week 2, and write Vitest tests next to the code for webhook HMAC, idempotency, and attribution logic in Weeks 3–4.
6. **Have Opus review task 11.** Webhook idempotency and retry safety are as costly to get wrong as attribution. Keep Sonnet as the implementer, but add a short Opus review pass before Week 4 ends.

---

## 3. Phase plan

Each task lists **Done when**, the condition you can check before flipping the spreadsheet status to *Done*.

### Phase 1 — Setup (Week 1)

| # | Task | Done when | Depends on |
|---|---|---|---|
| 1 | Partner account, dev store, seed ~40 products | Idempotent seed script (re-run ⇒ no duplicates) creates products, variants, ≥4 collections, and metafields used later (e.g. `reviews`, `min_qty`) | — |
| 2 | Monorepo scaffold | `pnpm -r build` and `pnpm -r lint` pass; `packages/db` importable from the app | — |
| 3 | GitHub Actions skeleton | PR runs typecheck, lint, and test in parallel; **+ deploy storefront to Oxygen on `main`** | 2 |
| + | Hosting decision | App host and Postgres provider chosen; connection string in CI secrets | — |

Risk: the seed script hitting Admin API rate limits. Use bulk mutations or throttle by cost.

### Phase 2 — Storefront (Weeks 2–3)

| # | Task | Done when | Depends on |
|---|---|---|---|
| 4 | GraphQL fragments + codegen | Every loader uses typed fragments; `pnpm codegen` runs in CI and fails on drift | 2 |
| 8 | Responsive layout + component library | Build first (or alongside 5) so pages compose from shared primitives | 2 |
| 5 | PLP: filters, sort, cursor pagination | Filters and sort live in the URL (shareable, back-button safe); pagination uses `endCursor` | 4, 8 |
| 6 | PDP: variants, URL state, optimistic cart | `?variant=` round-trips; unavailable combinations disabled; add-to-cart updates before the server responds; **`?ref=` stored as a cart attribute** | 4 |
| 7 | Cart drawer, predictive search, customer login | Login works on the Oxygen URL; search debounced; drawer reflects optimistic state | 6, Oxygen deploy |
| 9 | Caching/streaming + CWV pass | `CacheLong` for collections, `CacheShort` for products, `CacheNone` for cart/account; below-the-fold data deferred; LCP < 2.5 s and CLS < 0.1 on PDP (mobile) | 5, 6 |

Order of work: 4 → 8 → 5 → 6 → 7 → 9. Task 8 is listed late in the spreadsheet, but every page depends on it.

### Phase 3 — App and backend (Weeks 3–4)

| # | Task | Done when | Depends on |
|---|---|---|---|
| 10 | Postgres schema | Migrations for orders, line_items, referral_codes, attributions, payouts, inventory_snapshots; money stored as integer minor units + currency; unique key on Shopify GIDs | hosting decision |
| 11 | Webhook handlers | HMAC verified on the raw body *before* parsing; `X-Shopify-Webhook-Id` stored with a unique constraint (dedupe); writes use upserts inside a transaction; returns 200 fast, slow work queued | 10 |
| 12 | Referral attribution | `orders/create` reads the cart attribute → attribution row; `refunds/create` reverses proportionally; replaying the same webhook twice produces no extra rows (unit test) | 6 (ref capture), 11 |
| 13 | SQL analytics | AOV, top SKUs, partner revenue, sell-through queries; each has an `EXPLAIN ANALYZE` before/after captured in `docs/` | 10, seed orders |
| 14 | Polaris dashboard | Embedded app shows the analytics from task 13 plus a referral table; works inside the admin iframe with session tokens | 13 |
| 15 | Low-stock job + email | Triggered by `inventory_levels/update` below a threshold; deduped so one SKU sends one email per day | 11 |

You will need test orders for tasks 13–14. Extend the seed script to create ~200 draft orders (marked paid) with referral attributes so the analytics have something to show.

### Phase 4 — Shopify extensions (Week 5)

| # | Task | Done when | Depends on |
|---|---|---|---|
| 16 | Volume-discount Function | Tier config read from a metafield (no hard-coded tiers); unit tests on the function's input → output | 1 (metafields) |
| 17 | Thank-you page UI extension | Shows the buyer's referral share link; works on a non-Plus store (thank-you/order-status targets only) | 12 |
| 18 | Liquid reviews block | Theme app extension block renders reviews from a metafield; installable via the theme editor | 1 |
| 19 | Metaobject flash-sale banner | Hydrogen banner reads an active `flash_sale` metaobject (start/end, copy); cached short; no layout shift | 9 |

Function language: pick **JavaScript** unless you want to highlight Rust specifically. JS gets you working faster; Rust earns a line in the README about instruction-count limits.

### Phase 5 — Hardening and presentation (Week 6)

| # | Task | Done when | Depends on |
|---|---|---|---|
| 20 | Playwright + Vitest | e2e: browse → filter → PDP → add to cart → checkout handoff URL reached; runs in CI against a preview deploy | all of Phase 2 |
| 21 | Lighthouse CI + Oxygen workflow | Budgets enforced on PLP and PDP (perf ≥ 90 mobile); deploy already live since Week 1 | 9 |
| 22 | k6 load test | Storefront scenario and a webhook burst scenario (duplicate IDs included); write-up records p95 and error rate and shows dedupe holds | 11 |
| 23 | README | Architecture diagram, one section per layer, tradeoffs, CWV scores, screenshots, links to the live store and a demo video | everything |
| 24 | Security + correctness review | Checklist below passed; no secrets in git history | everything |

**Pre-publish security checklist (task 24)**
- [ ] HMAC verification on every webhook route, with constant-time comparison
- [ ] No Admin API tokens in the storefront bundle; only the public Storefront token is client-side
- [ ] App proxy and session-token validation on all app API routes
- [ ] Parameterized SQL only; DB user has least privilege
- [ ] `.env*` git-ignored; history scanned (e.g. gitleaks)
- [ ] Rate limits and payload size limits on public endpoints
- [ ] GDPR mandatory webhooks (`customers/data_request`, `customers/redact`, `shop/redact`) implemented, since they are required for any app

---

## 4. Critical path

```
Seed (1) ─┐
Monorepo (2) → CI + Oxygen deploy (3) → Fragments (4) → Components (8) → PLP (5) → PDP + ref capture (6) → Cart/Login (7)
                                                                                       │
Hosting decision → Schema (10) → Webhooks (11) ───────────────────────────────→ Attribution (12) → Thank-you ext (17)
                                                                                       │
                                                                       Analytics (13) → Dashboard (14) → README (23)
```

Slip on any of **3, 10, 11, or 12** pushes Week 5 back. Tasks 15, 18, 19, and 22 can be dropped or shrunk if time runs short; cover them in the README as "next steps".

---

## 5. Risks

| Risk | Impact | Mitigation |
|---|---|---|
| Customer Account API won't work on localhost | Blocks task 7 | Deploy to Oxygen in Week 1; use the preview URL for login testing |
| Webhooks arrive out of order or more than once | Double-counted revenue/payouts | Dedupe on webhook ID; upsert on order GID; compare `updated_at` before overwriting |
| Partial refunds and edits after attribution | Wrong partner payouts | Store attribution per line item; recompute from refund line items, not order totals |
| Checkout extensions are Plus-gated | Scope creep | Limit to thank-you / order-status targets (already planned) |
| Dev-store checkout limits | e2e can't finish a payment | Stop the e2e test at the checkout handoff URL (already planned); use Bogus Gateway manually for the demo video |
| Two apps + DB to host | Infra time sink | Decide hosting in Week 1; use managed Postgres; one environment only |
| Scope (24 tasks in 6 weeks, solo) | Unfinished polish | Use the buffer week; drop 15/18/19/22 first, never 23/24 |

---

## 6. Working with the model split

The spreadsheet's split (Opus for schema, attribution, caching, final review; Haiku for scaffolding; Sonnet for the rest) is reasonable. To get the most out of it:

- **Start each task with its "Done when" line** from section 3 as the acceptance criteria in the prompt.
- **Opus tasks: ask for the design and tradeoffs before any code.** For task 10, have it produce the ERD and the list of queries the schema must serve (from task 13). Then implement.
- **Haiku tasks: give it the exact file layout and commands.** It does best on well-specified mechanical work.
- **Add an Opus review on task 11** (see section 2, item 6).
- **Update the yellow Status column at the end of each day** so the Summary sheet tracks real progress.
