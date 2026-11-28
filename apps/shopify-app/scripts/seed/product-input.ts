/**
 * Pure builders for the Admin API inputs the catalog seed sends. Kept free of
 * network calls so they can be unit tested.
 */
import type { SeedProduct } from "./catalog";

/**
 * Product metafields the seed writes. Each gets a definition with storefront
 * read access, otherwise the Storefront API (and the Hydrogen storefront)
 * can't read them.
 */
export const PRODUCT_METAFIELD_DEFINITIONS = [
  {
    name: "Reviews",
    namespace: "custom",
    key: "reviews",
    type: "json",
    description: "Customer reviews rendered by the reviews block (task 18).",
  },
  {
    name: "Minimum quantity",
    namespace: "custom",
    key: "min_qty",
    type: "number_integer",
    description: "Minimum quantity for volume pricing (task 16).",
  },
  {
    name: "Volume tiers",
    namespace: "custom",
    key: "volume_tiers",
    type: "json",
    description: "Volume-discount tiers read by the discount Function (task 16).",
  },
] as const;

export function metafieldDefinitionInput(
  definition: (typeof PRODUCT_METAFIELD_DEFINITIONS)[number],
) {
  return {
    ...definition,
    ownerType: "PRODUCT",
    access: { storefront: "PUBLIC_READ" },
  };
}

/**
 * Deterministic starting stock per SKU, so repeated seeds agree and a few
 * SKUs start low (to exercise sold-out states and low-stock alerts).
 */
export function initialQuantityFor(sku: string): number {
  let hash = 0;
  for (const char of sku) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  const bucket = hash % 10;
  if (bucket === 0) return 0; // ~10% sold out
  if (bucket === 1) return 3; // ~10% low stock
  return 20 + (hash % 180);
}

export interface ProductSetContext {
  collectionIds: string[];
  /** Existing variant ids by SKU, from a lookup by handle. */
  existingVariantIds: ReadonlyMap<string, string>;
  /**
   * Location for starting stock. Stock is set only on variants that don't
   * exist yet, so re-seeding never overwrites real inventory levels.
   */
  locationId: string | null;
}

/**
 * Build the `productSet` input for one catalog product.
 *
 * - Variant option values are matched to options by position, and each value
 *   must be one of that option's values (productSet rejects anything else).
 * - Existing variants are matched by SKU and passed with their id, so a
 *   re-run updates them in place instead of deleting and recreating them.
 */
export function productSetInput(product: SeedProduct, context: ProductSetContext) {
  return {
    handle: product.handle,
    title: product.title,
    descriptionHtml: `<p>${product.description}</p>`,
    vendor: product.vendor,
    tags: product.tags,
    status: "ACTIVE",
    collections: context.collectionIds,
    productOptions: product.options.map((option) => ({
      name: option.name,
      values: option.values.map((name) => ({ name })),
    })),
    variants: product.variants.map((variant) => {
      if (variant.optionValues.length !== product.options.length) {
        throw new Error(
          `${product.handle} variant ${variant.sku} has ${variant.optionValues.length} option values for ${product.options.length} options`,
        );
      }
      const optionValues = variant.optionValues.map((value, index) => {
        const option = product.options[index]!;
        if (!option.values.includes(value.name)) {
          throw new Error(
            `${product.handle} variant ${variant.sku}: "${value.name}" is not a value of option "${option.name}"`,
          );
        }
        return { optionName: option.name, name: value.name };
      });

      const id = context.existingVariantIds.get(variant.sku);
      return {
        ...(id ? { id } : {}),
        optionValues,
        price: variant.price,
        sku: variant.sku,
        inventoryPolicy: "DENY",
        inventoryItem: { tracked: true },
        ...(!id && context.locationId
          ? {
              inventoryQuantities: [
                {
                  locationId: context.locationId,
                  name: "available",
                  quantity: initialQuantityFor(variant.sku),
                },
              ],
            }
          : {}),
      };
    }),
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
        type: "number_integer",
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

/**
 * Pick the publications to publish seeded products and collections to. With
 * no filter, every publication (so the Hydrogen/Headless storefront sees the
 * catalog whatever its channel is called). With SEED_PUBLICATIONS set, only
 * the publications whose names match (case-insensitive).
 */
export function selectPublications(
  publications: ReadonlyArray<{ id: string; name: string }>,
  filter: string | undefined,
): Array<{ id: string; name: string }> {
  const names = (filter ?? "")
    .split(",")
    .map((name) => name.trim().toLowerCase())
    .filter(Boolean);
  if (names.length === 0) return [...publications];

  const selected = publications.filter((publication) =>
    names.includes(publication.name.toLowerCase()),
  );
  const missing = names.filter(
    (name) => !selected.some((p) => p.name.toLowerCase() === name),
  );
  if (missing.length > 0) {
    throw new Error(
      `SEED_PUBLICATIONS names not found: ${missing.join(", ")}. ` +
        `Available: ${publications.map((p) => p.name).join(", ")}`,
    );
  }
  return selected;
}
