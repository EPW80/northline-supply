/**
 * Seed entrypoint (task 1).
 *
 *   pnpm seed                # catalog → Shopify dev store + referral codes → Postgres
 *   pnpm seed -- --db-only   # only Postgres (referral codes + 200 synthetic orders)
 *   pnpm seed -- --with-orders 500
 *
 * Required env:
 *   SHOPIFY_STORE_DOMAIN, SHOPIFY_ADMIN_ACCESS_TOKEN  (dev store custom app)
 *   DATABASE_URL                                        (Railway Postgres)
 */
import { seedDatabase } from "./db";
import { assertShopifyEnv, seedShopifyCatalog } from "./shopify";

async function main() {
  const args = process.argv.slice(2);
  const dbOnly = args.includes("--db-only");
  const withOrdersFlag = args.indexOf("--with-orders");
  const orderCount =
    withOrdersFlag !== -1 ? Number.parseInt(args[withOrdersFlag + 1] ?? "200", 10) : 200;

  if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL is not set — point it at the Postgres instance first.");
  }

  if (!dbOnly) {
    const env = assertShopifyEnv();
    await seedShopifyCatalog(env);
  }

  await seedDatabase({
    shopDomain: process.env.SHOPIFY_STORE_DOMAIN ?? "northline-supply.myshopify.com",
    orderCount: Number.isFinite(orderCount) ? orderCount : 200,
  });
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
