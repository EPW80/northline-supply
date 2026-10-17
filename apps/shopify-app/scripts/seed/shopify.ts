/**
 * Shopify-side seeding (task 1): products, variants, collections, metafields.
 * Idempotent — every write is an upsert keyed by handle, so re-running the
 * script never creates duplicates.
 *
 * Uses productSet (upsert by handle) on the Admin API. Field names follow
 * the 2026-10 schema: productOptions/optionValues and Money price input.
 */
import { createAdminApiClient } from "@shopify/admin-api-client";

import {
  COLLECTION_PRODUCTS,
  COLLECTIONS,
  PRODUCTS,
  type SeedProduct,
} from "./catalog";

const API_VERSION = "2026-10";
const CURRENCY = "USD";

type AdminClient = ReturnType<typeof createAdminApiClient>;

export interface SeedEnv {
  storeDomain: string;
  accessToken: string;
}

export function assertShopifyEnv(): SeedEnv {
  const storeDomain = process.env.SHOPIFY_STORE_DOMAIN;
  const accessToken = process.env.SHOPIFY_ADMIN_ACCESS_TOKEN;
  if (!storeDomain || !accessToken) {
    throw new Error(
      "Set SHOPIFY_STORE_DOMAIN and SHOPIFY_ADMIN_ACCESS_TOKEN (a custom-app " +
        "Admin API token) before seeding the dev store.",
    );
  }
  return { storeDomain, accessToken };
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Throttle to stay well under Admin API rate limits (risk: task 1). */
const MUTATION_DELAY_MS = 250;

async function getOrCreateCollection(
  client: AdminClient,
  collection: (typeof COLLECTIONS)[number],
): Promise<string> {
  const existing = await client.request(
    `#graphql
      query collectionByHandle($handle: String!) {
        collectionByHandle(handle: $handle) {
          id
        }
      }`,
    { variables: { handle: collection.handle } },
  );
  const found = existing.data?.collectionByHandle?.id;
  if (found) return found;

  const created = await client.request(
    `#graphql
      mutation collectionCreate($input: CollectionInput!) {
        collectionCreate(input: $input) {
          collection { id }
          userErrors { field message }
        }
      }`,
    {
      variables: {
        input: {
          title: collection.title,
          handle: collection.handle,
          descriptionHtml: `<p>${collection.description}</p>`,
        },
      },
    },
  );
  const errors = created.data?.collectionCreate?.userErrors ?? [];
  if (errors.length > 0) {
    throw new Error(`collectionCreate(${collection.handle}): ${JSON.stringify(errors)}`);
  }
  const id = created.data?.collectionCreate?.collection?.id;
  if (!id) throw new Error(`collectionCreate(${collection.handle}) returned no id`);
  return id;
}

function productSetInput(
  product: SeedProduct,
  collectionIds: string[],
) {
  return {
    handle: product.handle,
    title: product.title,
    descriptionHtml: `<p>${product.description}</p>`,
    vendor: product.vendor,
    tags: product.tags,
    status: "ACTIVE",
    collections: collectionIds,
    productOptions: product.options.map((option) => ({
      name: option.name,
      values: option.values.map((name) => ({ name })),
    })),
    variants: product.variants.map((variant) => ({
      optionValues: variant.optionValues.map((value) => ({
        optionName: product.options[0]!.name,
        name: value.name,
      })),
      price: { amount: variant.price, currencyCode: CURRENCY },
      sku: variant.sku,
      inventoryPolicy: "ALLOW",
    })),
    metafields: [
      {
        namespace: "custom",
        key: "reviews",
        type: "json",
        value: JSON.stringify(product.reviews),
      },
      {
        namespace: "custom",
        key: "min_qty",
        type: "integer",
        value: String(product.minQty),
      },
      {
        namespace: "custom",
        key: "volume_tiers",
        type: "json",
        value: JSON.stringify(product.volumeTiers),
      },
    ],
  };
}

export async function seedShopifyCatalog(env: SeedEnv): Promise<void> {
  const client = createAdminApiClient({
    storeDomain: env.storeDomain,
    accessToken: env.accessToken,
    apiVersion: API_VERSION,
  });

  console.log("Ensuring collections…");
  const collectionIds: Record<string, string> = {};
  for (const collection of COLLECTIONS) {
    collectionIds[collection.handle] = await getOrCreateCollection(
      client,
      collection,
    );
    console.log(`  ✓ ${collection.handle}`);
  }

  // Reverse map: product handle → collection handles.
  const productToCollections = new Map<string, string[]>();
  for (const [collectionHandle, productHandles] of Object.entries(
    COLLECTION_PRODUCTS,
  )) {
    for (const productHandle of productHandles) {
      const ids = productToCollections.get(productHandle) ?? [];
      ids.push(collectionIds[collectionHandle]!);
      productToCollections.set(productHandle, ids);
    }
  }

  console.log(`Upserting ${PRODUCTS.length} products…`);
  for (const product of PRODUCTS) {
    const result = await client.request(
      `#graphql
        mutation productSet($input: ProductSetInput!) {
          productSet(input: $input) {
            product { id handle }
            userErrors { field message }
          }
        }`,
      {
        variables: {
          input: productSetInput(
            product,
            productToCollections.get(product.handle) ?? [],
          ),
        },
      },
    );
    const errors = result.data?.productSet?.userErrors ?? [];
    if (errors.length > 0) {
      throw new Error(`productSet(${product.handle}): ${JSON.stringify(errors)}`);
    }
    if (result.errors) {
      throw new Error(`productSet(${product.handle}): ${JSON.stringify(result.errors)}`);
    }
    console.log(`  ✓ ${product.handle}`);
    await sleep(MUTATION_DELAY_MS);
  }
}
