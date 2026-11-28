import { describe, expect, it } from "vitest";

import { PRODUCTS, type SeedProduct } from "../catalog";
import {
  initialQuantityFor,
  metafieldDefinitionInput,
  PRODUCT_METAFIELD_DEFINITIONS,
  productSetInput,
  selectPublications,
} from "../product-input";

const noContext = {
  collectionIds: [],
  existingVariantIds: new Map<string, string>(),
  locationId: "gid://shopify/Location/1",
};

const twoOptionProduct: SeedProduct = {
  handle: "work-glove",
  title: "Work glove",
  description: "Gloves.",
  vendor: "Northline Supply",
  tags: [],
  options: [
    { name: "Size", values: ["M", "L"] },
    { name: "Color", values: ["Black", "Orange"] },
  ],
  variants: [
    { optionValues: [{ name: "M" }, { name: "Black" }], price: "9.00", sku: "GLV-M-BLK" },
    { optionValues: [{ name: "L" }, { name: "Orange" }], price: "9.50", sku: "GLV-L-ORG" },
  ],
  minQty: 1,
  volumeTiers: [],
  reviews: [],
};

describe("productSetInput", () => {
  it("builds a valid input for every catalog product", () => {
    for (const product of PRODUCTS) {
      expect(() => productSetInput(product, noContext)).not.toThrow();
    }
  });

  it("maps each option value to its own option, by position", () => {
    const input = productSetInput(twoOptionProduct, noContext);
    expect(input.variants[1]?.optionValues).toEqual([
      { optionName: "Size", name: "L" },
      { optionName: "Color", name: "Orange" },
    ]);
  });

  it("rejects a variant value that isn't one of the option's values", () => {
    const broken = {
      ...twoOptionProduct,
      variants: [
        { optionValues: [{ name: "XL" }, { name: "Black" }], price: "1.00", sku: "X" },
      ],
    };
    expect(() => productSetInput(broken, noContext)).toThrow(/"XL" is not a value of option "Size"/);
  });

  it("sends price as a decimal string and SKU on the variant", () => {
    const [variant] = productSetInput(twoOptionProduct, noContext).variants;
    expect(variant).toMatchObject({
      price: "9.00",
      sku: "GLV-M-BLK",
      inventoryPolicy: "DENY",
      inventoryItem: { tracked: true },
    });
  });

  it("updates existing variants in place and leaves their stock alone", () => {
    const input = productSetInput(twoOptionProduct, {
      ...noContext,
      existingVariantIds: new Map([["GLV-M-BLK", "gid://shopify/ProductVariant/7"]]),
    });
    expect(input.variants[0]).toMatchObject({ id: "gid://shopify/ProductVariant/7" });
    expect(input.variants[0]).not.toHaveProperty("inventoryQuantities");
    expect(input.variants[1]).not.toHaveProperty("id");
    expect(input.variants[1]?.inventoryQuantities).toEqual([
      {
        locationId: "gid://shopify/Location/1",
        name: "available",
        quantity: initialQuantityFor("GLV-L-ORG"),
      },
    ]);
  });

  it("uses valid metafield types", () => {
    const types = productSetInput(twoOptionProduct, noContext).metafields.map((m) => m.type);
    expect(types).toEqual(["json", "number_integer", "json"]);
  });
});

describe("metafieldDefinitionInput", () => {
  it("grants storefront read access on products", () => {
    for (const definition of PRODUCT_METAFIELD_DEFINITIONS) {
      expect(metafieldDefinitionInput(definition)).toMatchObject({
        ownerType: "PRODUCT",
        access: { storefront: "PUBLIC_READ" },
      });
    }
  });
});

describe("initialQuantityFor", () => {
  it("is deterministic and never negative", () => {
    for (const product of PRODUCTS) {
      for (const variant of product.variants) {
        const quantity = initialQuantityFor(variant.sku);
        expect(quantity).toBe(initialQuantityFor(variant.sku));
        expect(quantity).toBeGreaterThanOrEqual(0);
      }
    }
  });
});

describe("selectPublications", () => {
  const publications = [
    { id: "1", name: "Online Store" },
    { id: "2", name: "Hydrogen" },
  ];

  it("defaults to every publication", () => {
    expect(selectPublications(publications, undefined)).toEqual(publications);
  });

  it("filters by name, case-insensitively", () => {
    expect(selectPublications(publications, " hydrogen ")).toEqual([{ id: "2", name: "Hydrogen" }]);
  });

  it("fails on unknown names and lists what exists", () => {
    expect(() => selectPublications(publications, "Headless")).toThrow(
      /headless.*Available: Online Store, Hydrogen/,
    );
  });
});
