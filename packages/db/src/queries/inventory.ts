import { db } from "../client";
import { inventorySnapshots, lowStockAlerts } from "../schema";

export async function recordInventorySnapshot(input: {
  sku: string;
  available: number;
  inventoryItemGid?: string;
  locationGid?: string;
  capturedAt?: Date;
}): Promise<void> {
  await db.insert(inventorySnapshots).values({
    sku: input.sku,
    available: input.available,
    inventoryItemGid: input.inventoryItemGid,
    locationGid: input.locationGid,
    capturedAt: input.capturedAt ?? new Date(),
  });
}

/**
 * Low-stock dedupe (task 15): one email per SKU per day.
 * Returns true the first time a SKU dips below its threshold *today*;
 * false for every subsequent trigger — the unique (sku, alert_date) key
 * is the guard, so concurrent webhook bursts stay safe.
 */
export async function claimLowStockAlert(input: {
  sku: string;
  available: number;
  threshold: number;
  date?: string; // ISO date, defaults to today (UTC)
}): Promise<boolean> {
  const alertDate = input.date ?? new Date().toISOString().slice(0, 10);
  const rows = await db
    .insert(lowStockAlerts)
    .values({
      sku: input.sku,
      alertDate,
      available: input.available,
      threshold: input.threshold,
    })
    .onConflictDoNothing({
      target: [lowStockAlerts.sku, lowStockAlerts.alertDate],
    })
    .returning({ id: lowStockAlerts.id });

  return rows.length > 0;
}
