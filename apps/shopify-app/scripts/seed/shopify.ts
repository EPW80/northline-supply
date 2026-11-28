/**
 * Shopify-side seeding (task 1): metafield definitions, collections,
 * products, variants and starting stock, published to the store's sales
 * channels so the Storefront API (and the Hydrogen storefront) can see them.
 *
 * Idempotent:
 * - collections are looked up by handle before being created;
 * - products are upserted with `productSet(identifier: { handle })`, and
 *   existing variants are matched by SKU so they're updated in place;
 * - starting stock is set only on newly created variants;
 * - publishing and metafield definitions tolerate "already done".
 *
 * The Admin API token needs: write_products, write_publications,
 * read_publications, write_inventory, read_locations.
 */
import { createAdminApiClient } from "@shopify/admin-api-client";

import { COLLECTION_PRODUCTS, COLLECTIONS, PRODUCTS } from "./catalog";
import {
  metafieldDefinitionInput,
  PRODUCT_METAFIELD_DEFINITIONS,
  productSetInput,
  selectPublications,
} from "./product-input";

const API_VERSION = "2026-10";

type AdminClient = ReturnType<typeof createAdminApiClient>;

export interface SeedEnv {
  storeDomain: string;
  accessToken: string;
  /** Comma-separated publication names; default is every publication. */
  publications?: string;
  /** Location for starting stock; default is the first active location. */
  locationId?: string;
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
  return {
    storeDomain,
    accessToken,
    publications: process.env.SEED_PUBLICATIONS,
    locationId: process.env.SEED_LOCATION_ID,
  };
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Throttle to stay well under Admin API rate limits (risk: task 1). */
const MUTATION_DELAY_MS = 250;

/** Run a request and fail loudly on transport or GraphQL errors. */
async function request<T>(
  client: AdminClient,
  label: string,
  operation: string,
  variables?: Record<string, unknown>,
): Promise<T> {
  const result = await client.request(operation, { variables });
  if (result.errors) {
    throw new Error(`${label}: ${JSON.stringify(result.errors)}`);
  }
  if (!result.data) throw new Error(`${label}: no data returned`);
  return result.data as T;
}

function assertNoUserErrors(
  label: string,
  errors: ReadonlyArray<{ message: string }> | undefined,
) {
  if (errors && errors.length > 0) {
    throw new Error(`${label}: ${JSON.stringify(errors)}`);
  }
}

async function ensureMetafieldDefinitions(client: AdminClient): Promise<void> {
  for (const definition of PRODUCT_METAFIELD_DEFINITIONS) {
    const data = await request<{
      metafieldDefinitionCreate: {
        userErrors: Array<{ message: string; code: string | null }>;
      };
    }>(
      client,
      `metafieldDefinitionCreate(${definition.key})`,
      `#graphql
        mutation metafieldDefinitionCreate($definition: MetafieldDefinitionInput!) {
          metafieldDefinitionCreate(definition: $definition) {
            createdDefinition { id }
            userErrors { field message code }
          }
        }`,
      { definition: metafieldDefinitionInput(definition) },
    );
    const errors = data.metafieldDefinitionCreate.userErrors.filter(
      (error) => error.code !== "TAKEN",
    );
    if (errors.length > 0) {
      // Not fatal: products still seed, but the storefront can't read this
      // metafield until the definition exists with storefront access.
      console.warn(
        `  ! ${definition.namespace}.${definition.key}: ${JSON.stringify(errors)}`,
      );
    } else {
      console.log(`  ✓ ${definition.namespace}.${definition.key}`);
    }
  }
}

async function getPublications(
  client: AdminClient,
  filter: string | undefined,
): Promise<Array<{ id: string; name: string }>> {
  const data = await request<{
    publications: { nodes: Array<{ id: string; name: string }> };
  }>(
    client,
    "publications",
    `#graphql
      query publications {
        publications(first: 50) {
          nodes { id name }
        }
      }`,
  );
  const selected = selectPublications(data.publications.nodes, filter);
  if (selected.length === 0) {
    throw new Error(
      "The store has no publications. Install the Hydrogen or Headless " +
        "sales channel so the storefront can see the catalog.",
    );
  }
  return selected;
}

async function getLocationId(
  client: AdminClient,
  override: string | undefined,
): Promise<string | null> {
  if (override) return override;
  const data = await request<{
    locations: { nodes: Array<{ id: string; name: string }> };
  }>(
    client,
    "locations",
    `#graphql
      query locations {
        locations(first: 1, query: "active:true") {
          nodes { id name }
        }
      }`,
  );
  const location = data.locations.nodes[0];
  if (!location) {
    console.warn("  ! No active location; variants are created without stock.");
    return null;
  }
  console.log(`  ✓ stock location: ${location.name}`);
  return location.id;
}

async function publish(
  client: AdminClient,
  label: string,
  id: string,
  publicationIds: string[],
): Promise<void> {
  const data = await request<{
    publishablePublish: { userErrors: Array<{ message: string }> };
  }>(
    client,
    `publishablePublish(${label})`,
    `#graphql
      mutation publishablePublish($id: ID!, $input: [PublicationInput!]!) {
        publishablePublish(id: $id, input: $input) {
          userErrors { field message }
        }
      }`,
    { id, input: publicationIds.map((publicationId) => ({ publicationId })) },
  );
  assertNoUserErrors(`publishablePublish(${label})`, data.publishablePublish.userErrors);
}

async function getOrCreateCollection(
  client: AdminClient,
  collection: (typeof COLLECTIONS)[number],
): Promise<string> {
  const existing = await request<{
    collectionByIdentifier: { id: string } | null;
  }>(
    client,
    `collectionByIdentifier(${collection.handle})`,
    `#graphql
      query collectionByIdentifier($identifier: CollectionIdentifierInput!) {
        collectionByIdentifier(identifier: $identifier) { id }
      }`,
    { identifier: { handle: collection.handle } },
  );
  if (existing.collectionByIdentifier) return existing.collectionByIdentifier.id;

  const created = await request<{
    collectionCreate: {
      collection: { id: string } | null;
      userErrors: Array<{ message: string }>;
    };
  }>(
    client,
    `collectionCreate(${collection.handle})`,
    `#graphql
      mutation collectionCreate($input: CollectionInput!) {
        collectionCreate(input: $input) {
          collection { id }
          userErrors { field message }
        }
      }`,
    {
      input: {
        title: collection.title,
        handle: collection.handle,
        descriptionHtml: `<p>${collection.description}</p>`,
      },
    },
  );
  assertNoUserErrors(
    `collectionCreate(${collection.handle})`,
    created.collectionCreate.userErrors,
  );
  const id = created.collectionCreate.collection?.id;
  if (!id) throw new Error(`collectionCreate(${collection.handle}) returned no id`);
  return id;
}

async function getExistingVariantIds(
  client: AdminClient,
  handle: string,
): Promise<Map<string, string>> {
  const data = await request<{
    productByIdentifier: {
      variants: { nodes: Array<{ id: string; sku: string | null }> };
    } | null;
  }>(
    client,
    `productByIdentifier(${handle})`,
    `#graphql
      query productByIdentifier($identifier: ProductIdentifierInput!) {
        productByIdentifier(identifier: $identifier) {
          variants(first: 100) { nodes { id sku } }
        }
      }`,
    { identifier: { handle } },
  );
  const ids = new Map<string, string>();
  for (const variant of data.productByIdentifier?.variants.nodes ?? []) {
    if (variant.sku) ids.set(variant.sku, variant.id);
  }
  return ids;
}

export async function seedShopifyCatalog(env: SeedEnv): Promise<void> {
  const client = createAdminApiClient({
    storeDomain: env.storeDomain,
    accessToken: env.accessToken,
    apiVersion: API_VERSION,
  });

  console.log("Ensuring product metafield definitions…");
  await ensureMetafieldDefinitions(client);

  console.log("Resolving sales channels and stock location…");
  const publications = await getPublications(client, env.publications);
  const publicationIds = publications.map((publication) => publication.id);
  console.log(`  ✓ publishing to: ${publications.map((p) => p.name).join(", ")}`);
  const locationId = await getLocationId(client, env.locationId);

  console.log("Ensuring collections…");
  const collectionIds: Record<string, string> = {};
  for (const collection of COLLECTIONS) {
    const id = await getOrCreateCollection(client, collection);
    collectionIds[collection.handle] = id;
    await publish(client, collection.handle, id, publicationIds);
    console.log(`  ✓ ${collection.handle}`);
  }

  // Reverse map: product handle → collection ids.
  const productToCollections = new Map<string, string[]>();
  for (const [collectionHandle, productHandles] of Object.entries(
    COLLECTION_PRODUCTS,
  )) {
    const collectionId = collectionIds[collectionHandle];
    if (!collectionId) {
      throw new Error(`COLLECTION_PRODUCTS names unknown collection ${collectionHandle}`);
    }
    for (const productHandle of productHandles) {
      const ids = productToCollections.get(productHandle) ?? [];
      ids.push(collectionId);
      productToCollections.set(productHandle, ids);
    }
  }

  console.log(`Upserting ${PRODUCTS.length} products…`);
  for (const product of PRODUCTS) {
    const existingVariantIds = await getExistingVariantIds(client, product.handle);
    const data = await request<{
      productSet: {
        product: { id: string; handle: string } | null;
        userErrors: Array<{ message: string }>;
      };
    }>(
      client,
      `productSet(${product.handle})`,
      `#graphql
        mutation productSet($input: ProductSetInput!, $identifier: ProductSetIdentifiers) {
          productSet(input: $input, identifier: $identifier) {
            product { id handle }
            userErrors { field message }
          }
        }`,
      {
        identifier: { handle: product.handle },
        input: productSetInput(product, {
          collectionIds: productToCollections.get(product.handle) ?? [],
          existingVariantIds,
          locationId,
        }),
      },
    );
    assertNoUserErrors(`productSet(${product.handle})`, data.productSet.userErrors);
    const productId = data.productSet.product?.id;
    if (!productId) throw new Error(`productSet(${product.handle}) returned no product`);

    await publish(client, product.handle, productId, publicationIds);
    console.log(
      `  ✓ ${product.handle}${existingVariantIds.size > 0 ? " (updated)" : " (created)"}`,
    );
    await sleep(MUTATION_DELAY_MS);
  }
}
