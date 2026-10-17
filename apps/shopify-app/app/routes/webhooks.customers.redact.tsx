import type { ActionFunctionArgs } from "@remix-run/node";
import { and, eq } from "drizzle-orm";

import { db, orders } from "@northline/db";

import { authenticate } from "../shopify.server";

/**
 * Mandatory GDPR webhook (task 24 checklist): erase a customer's personal
 * data. Northline only stores customer emails (on orders), so we null them
 * out for the requesting shop.
 */
export const action = async ({ request }: ActionFunctionArgs) => {
  const { payload, shop, topic } = await authenticate.webhook(request);

  const email = (payload.customer as { email?: string } | undefined)?.email;
  console.log(`Received ${topic} webhook for ${shop}`);

  if (email) {
    await db
      .update(orders)
      .set({ customerEmail: null })
      .where(and(eq(orders.shopDomain, shop), eq(orders.customerEmail, email)));
  }

  return new Response();
};
