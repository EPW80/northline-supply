import type { ActionFunctionArgs } from "@remix-run/node";
import { eq } from "drizzle-orm";

import { db, orders, session as sessionTable } from "@northline/db";

import { authenticate } from "../shopify.server";

/**
 * Mandatory GDPR webhook (task 24 checklist): the shop is being erased
 * 48h after uninstall. Drop everything we hold for that shop.
 */
export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, topic } = await authenticate.webhook(request);

  console.log(`Received ${topic} webhook for ${shop}`);

  await db.delete(orders).where(eq(orders.shopDomain, shop));
  await db.delete(sessionTable).where(eq(sessionTable.shop, shop));

  return new Response();
};
