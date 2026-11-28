/**
 * Northline Supply catalog — industrial & safety supplies distributor.
 * ~40 products across 4 collections, each with pack-size variants and the
 * metafields later features consume:
 *  - custom.reviews (json)        → Liquid reviews block (task 18)
 *  - custom.min_qty (integer)     → volume-discount Function (task 16)
 *  - custom.volume_tiers (json)   → volume-discount Function (task 16)
 */

export interface SeedVariant {
  optionValues: Array<{ name: string }>;
  price: string;
  sku: string;
}

export interface SeedProduct {
  handle: string;
  title: string;
  description: string;
  vendor: string;
  tags: string[];
  options: Array<{ name: string; values: string[] }>;
  variants: SeedVariant[];
  minQty: number;
  volumeTiers: Array<{ minQty: number; discountPct: number }>;
  reviews: Array<{ rating: number; author: string; body: string }>;
}

const DEFAULT_TIERS = [
  { minQty: 10, discountPct: 5 },
  { minQty: 25, discountPct: 10 },
  { minQty: 50, discountPct: 15 },
];

function packProduct(input: {
  handle: string;
  title: string;
  description: string;
  unitPrice: number;
  skus: string;
  reviews?: Array<{ rating: number; author: string; body: string }>;
}): SeedProduct {
  const packOf = (n: number, price: number) => ({
    optionValues: [{ name: `Pack of ${n}` }],
    price: price.toFixed(2),
    sku: `${input.skus}-${n}`,
  });
  const variants = [
    packOf(1, input.unitPrice),
    packOf(10, input.unitPrice * 9), // ~10% off per unit at 10
    packOf(50, input.unitPrice * 40), // ~20% off per unit at 50
  ];
  return {
    handle: input.handle,
    title: input.title,
    description: input.description,
    vendor: "Northline Supply",
    tags: ["northline"],
    variants,
    // Option values must match the variant option values exactly, or
    // productSet rejects the variants.
    options: [
      { name: "Pack size", values: variants.map((v) => v.optionValues[0]!.name) },
    ],
    minQty: 10,
    volumeTiers: DEFAULT_TIERS,
    reviews: input.reviews ?? [
      { rating: 5, author: "M. Okafor", body: "Exactly what the crew needed." },
      { rating: 4, author: "J. Reyes", body: "Solid quality, fast shipping." },
    ],
  };
}

export const COLLECTIONS = [
  {
    handle: "safety-ppe",
    title: "Safety & PPE",
    description: "Personal protective equipment for the shop floor and job site.",
  },
  {
    handle: "fasteners",
    title: "Fasteners",
    description: "Bolts, nuts, and anchors sold by the box.",
  },
  {
    handle: "abrasives-cutting",
    title: "Abrasives & Cutting",
    description: "Cutting, grinding, and sanding consumables.",
  },
  {
    handle: "material-handling",
    title: "Material Handling",
    description: "Moving and storing heavy stock safely.",
  },
] as const;

export const PRODUCTS: SeedProduct[] = [
  // --- Safety & PPE -------------------------------------------------
  packProduct({ handle: "northline-clear-safety-glasses", title: "Clear Safety Glasses, ANSI Z87.1", description: "Anti-fog polycarbonate lens with adjustable temples. Meets ANSI Z87.1+.", unitPrice: 8.5, skus: "NL-PPE-GLS", reviews: [{ rating: 5, author: "D. Whitfield", body: "No fogging even with a respirator on." }] }),
  packProduct({ handle: "northline-nitrile-gloves-large", title: "Nitrile Gloves, Powder-Free, Large", description: "6-mil blue nitrile, textured fingertips, box of 100.", unitPrice: 12.0, skus: "NL-PPE-NGV" }),
  packProduct({ handle: "northline-ear-plugs-32db", title: "Foam Ear Plugs, NRR 32 dB", description: "Slow-recovery foam, corded, pairs bagged 200.", unitPrice: 18.0, skus: "NL-PPE-EAR" }),
  packProduct({ handle: "northline-hard-hat-type-2", title: "Type II Hard Hat, 6-Point Suspension", description: "Vented HDPE shell meets ANSI Type II, C, E. Ratchet adjustment.", unitPrice: 24.0, skus: "NL-PPE-HRD" }),
  packProduct({ handle: "northline-hi-vis-vest-class-2", title: "Hi-Vis Mesh Vest, Class 2", description: "ANSI Class 2 polyester mesh, 2\" reflective tape.", unitPrice: 9.75, skus: "NL-PPE-VST" }),
  packProduct({ handle: "northline-respirator-n95", title: "N95 Particulate Respirator, NIOSH", description: "NIOSH-approved N95 with nose foam and dual head straps.", unitPrice: 1.2, skus: "NL-PPE-N95" }),
  packProduct({ handle: "northline-cut-resistant-gloves-ansi-a4", title: "Cut-Resistant Gloves, ANSI A4", description: "13-gauge HPPE shell with polyurethane palm. Size L.", unitPrice: 14.5, skus: "NL-PPE-CUT" }),
  packProduct({ handle: "northline-faceshield-full-clear", title: "Full Faceshield with Ratchet Headgear", description: "8\" clear PETG visor, splash-rated, replaceable windows.", unitPrice: 21.0, skus: "NL-PPE-FSH" }),
  packProduct({ handle: "northline-steel-toe-overshoe", title: "Steel-Toe Safety Overshoe", description: "Slip-on ANSI-compliant toe protection for visitors. Size L.", unitPrice: 32.0, skus: "NL-PPE-OVR" }),
  packProduct({ handle: "northline-first-aid-kit-50", title: "Job-Site First Aid Kit, 50 Person", description: "ANSI Z308.1 Class B kit in a weatherproof case.", unitPrice: 89.0, skus: "NL-PPE-FAK" }),
  // --- Fasteners ----------------------------------------------------
  packProduct({ handle: "northline-hex-bolt-zinc-m10", title: "Hex Bolt, Zinc-Plated, M10 x 60", description: "Class 8.8 steel, partial thread, box quantities.", unitPrice: 0.45, skus: "NL-FST-M10" }),
  packProduct({ handle: "northline-hex-nut-zinc-m10", title: "Hex Nut, Zinc-Plated, M10", description: "Class 8.8 steel, DIN 934.", unitPrice: 0.12, skus: "NL-FST-NUT10" }),
  packProduct({ handle: "northline-flat-washer-m10", title: "Flat Washer, Zinc-Plated, M10", description: "DIN 125A steel washers.", unitPrice: 0.05, skus: "NL-FST-WSH10" }),
  packProduct({ handle: "northline-lag-screw-38", title: "Lag Screw, Hot-Dip Galvanized, 3/8\" x 3\"", description: "Structural lag screws for wood construction.", unitPrice: 0.85, skus: "NL-FST-LAG38" }),
  packProduct({ handle: "northline-wedge-anchor-38", title: "Wedge Anchor, 3/8\" x 3\", Zinc", description: "Concrete wedge anchors, ICC-ES ESR listed.", unitPrice: 1.1, skus: "NL-FST-WAN38" }),
  packProduct({ handle: "northline-machine-screw-m5", title: "Machine Screw, Phillips Flat Head, M5 x 16", description: "Stainless 18-8, fully threaded.", unitPrice: 0.09, skus: "NL-FST-MSM5" }),
  packProduct({ handle: "northline-self-drilling-screw-8", title: "Self-Drilling Screw, #8 x 1\", Hex Washer Head", description: "Zinc-plated TEK-style screws for steel-to-steel.", unitPrice: 0.07, skus: "NL-FST-SDR8" }),
  packProduct({ handle: "northline-blind-rivet-18", title: "Blind Rivet, Aluminum/Steel, 1/8\"", description: "Domed head pop rivets, grip range 0.031\"-0.187\".", unitPrice: 0.06, skus: "NL-FST-RIV18" }),
  packProduct({ handle: "northline-threaded-rod-m12", title: "Threaded Rod, M12 x 1m, Zinc", description: "Class 4.8 zinc-plated rod, full thread.", unitPrice: 6.4, skus: "NL-FST-ROD12" }),
  packProduct({ handle: "northline-lock-nut-nylon-m8", title: "Nylon-Insert Lock Nut, M8, Zinc", description: "DIN 985 prevailing-torque nuts.", unitPrice: 0.14, skus: "NL-FST-LCK8" }),
  // --- Abrasives & Cutting -----------------------------------------
  packProduct({ handle: "northline-cutoff-wheel-4-5", title: "Type 1 Cutoff Wheel, 4.5\" x 1/16\"", description: "Depressed-center abrasive wheel for steel, max 13,300 RPM.", unitPrice: 1.35, skus: "NL-ABR-COF45" }),
  packProduct({ handle: "northline-grinding-disc-4-5", title: "Type 27 Grinding Disc, 4.5\" x 1/4\"", description: "Aluminum-oxide grain for fast stock removal.", unitPrice: 2.1, skus: "NL-ABR-GRD45" }),
  packProduct({ handle: "northline-flap-disc-40grit", title: "Flap Disc, Zirconia, 40 Grit, 4.5\"", description: "Type 29 conical flap disc, long life on steel.", unitPrice: 3.4, skus: "NL-ABR-FLP40" }),
  packProduct({ handle: "northline-sanding-discs-5-120grit", title: "Hook-and-Loop Sanding Discs, 5\", 120 Grit", description: "Stearated aluminum oxide, 8-hole dust extraction.", unitPrice: 0.38, skus: "NL-ABR-SND120" }),
  packProduct({ handle: "northline-bandsaw-blade-64", title: "Bi-Metal Bandsaw Blade, 64-1/2\" x 1/2\"", description: "M42 teeth for structural steel, 10/14 TPI variable.", unitPrice: 28.0, skus: "NL-ABR-BSB64" }),
  packProduct({ handle: "northline-hole-saw-2in", title: "Bi-Metal Hole Saw, 2\"", description: "Deep-cut teeth with pilot drill, for steel and wood.", unitPrice: 11.5, skus: "NL-ABR-HLS2" }),
  packProduct({ handle: "northline-cold-saw-blade-225", title: "Cold Saw Blade, 225mm, cermet-tipped", description: "For non-ferrous and mild steel, 80T.", unitPrice: 74.0, skus: "NL-ABR-CSB225" }),
  packProduct({ handle: "northline-wire-wheel-cup-4", title: "Cup Wire Wheel, 4\", Carbon Steel", description: "Knot-type cup brush for rust and scale removal.", unitPrice: 9.9, skus: "NL-ABR-WRC4" }),
  packProduct({ handle: "northline-surface-prep-disc-5", title: "Surface Conditioning Disc, 5\", Coarse", description: "Non-woven web with aluminum oxide, nylon-backed.", unitPrice: 2.8, skus: "NL-ABR-SPD5" }),
  packProduct({ handle: "northline-diamond-blade-7", title: "Diamond Segmented Blade, 7\"", description: "Dry-cut turbo rim for concrete and masonry.", unitPrice: 34.0, skus: "NL-ABR-DIA7" }),
  // --- Material Handling -------------------------------------------
  packProduct({ handle: "northline-nylon-sling-2t", title: "Nylon Lifting Sling, 2\" x 8', 2-Ton", description: "Type IV double-ply web sling with wear pads.", unitPrice: 19.5, skus: "NL-MH-SLG2T" }),
  packProduct({ handle: "northline-shackle-3-4-d-ring", title: "Screw-Pin Shackle, 3/4\", Galvanized", description: "Forged carbon steel, 4-3/4-ton working load.", unitPrice: 12.75, skus: "NL-MH-SHK34" }),
  packProduct({ handle: "northline-ratchet-tie-down-2in", title: "Ratchet Tie-Down, 2\" x 27', 3,333 lb", description: "Industrial webbing with forged steel hooks, set of 2.", unitPrice: 26.0, skus: "NL-MH-TDN2" }),
  packProduct({ handle: "northline-pallet-jack-5500", title: "Pallet Jack, 5,500 lb, 27\" x 48\"", description: "Nylon steer wheels, 3-position lever, sealed hydraulics.", unitPrice: 349.0, skus: "NL-MH-PJK55" }),
  packProduct({ handle: "northline-steel-dolly-1200", title: "Steel Frame Dolly, 1,200 lb", description: "18\" x 30\" deck with non-marking casters.", unitPrice: 58.0, skus: "NL-MH-DLY12" }),
  packProduct({ handle: "northline-moving-blankets-12pk", title: "Moving Blankets, 72\" x 80\", 12-Pack", description: "Double-stitched quilted pads for equipment protection.", unitPrice: 96.0, skus: "NL-MH-MVB12" }),
  packProduct({ handle: "northline-shelf-bin-4in", title: "Stackable Shelf Bin, 4\" x 11\" x 4\"", description: "Corrugated-plastic bins with label slots, 12-pack.", unitPrice: 21.5, skus: "NL-MH-BIN4" }),
  packProduct({ handle: "northline-web-lifting-chain-5-16", title: "Grade 80 Chain Sling, 5/16\" x 20', 2-Leg", description: "Alloy steel with grab hooks, 6,400 lb WLL.", unitPrice: 189.0, skus: "NL-MH-CHN516" }),
  packProduct({ handle: "northline-hand-truck-800", title: "Hand Truck, 800 lb, Convertible", description: "Aluminum frame converts 2-in-1 to a 4-wheel cart.", unitPrice: 149.0, skus: "NL-MH-HTR800" }),
  packProduct({ handle: "northline-dock-plate-alum", title: "Aluminum Dock Plate, 60\" x 38\"", description: "1,500 lb capacity with bolt-on legs.", unitPrice: 429.0, skus: "NL-MH-DKP60" }),
];

export const COLLECTION_PRODUCTS: Record<string, string[]> = {
  "safety-ppe": PRODUCTS.slice(0, 10).map((p) => p.handle),
  fasteners: PRODUCTS.slice(10, 20).map((p) => p.handle),
  "abrasives-cutting": PRODUCTS.slice(20, 30).map((p) => p.handle),
  "material-handling": PRODUCTS.slice(30, 40).map((p) => p.handle),
};

export const REFERRAL_PARTNERS = [
  { code: "NORTHLINE-MARK", partnerName: "Mark Vance", partnerEmail: "mark@example.com", commissionBps: 500 },
  { code: "NORTHLINE-JULIA", partnerName: "Julia Tran", partnerEmail: "julia@example.com", commissionBps: 750 },
  { code: "NORTHLINE-RIDGELINE", partnerName: "Ridgeline Fabrication", partnerEmail: "orders@ridgeline.example.com", commissionBps: 400 },
];
