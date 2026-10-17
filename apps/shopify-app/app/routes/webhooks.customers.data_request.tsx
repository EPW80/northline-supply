import type { ActionFunctionArgs } from "@remix-run/node";

import { authenticate } from "../shopify.server";

/**
 * Mandatory GDPR webhook (task 24 checklist). A data request means the shop
 * owner asked for a customer's data — log it and acknowledge. A full
 * implementation would compile and email the stored data; documented as a
 * next step in the README.
 */
export const action = async ({ request }: ActionFunctionArgs) => {
  const { payload, shop, topic } = await authenticate.webhook(request);

  console.log(`Received ${topic} webhook for ${shop}`, {
    customer: payload.customer,
  });

  return new Response();
};
