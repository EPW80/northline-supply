import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import * as schema from "./schema";

const connectionString =
  process.env.DATABASE_URL ??
  "postgres://postgres:postgres@localhost:5432/northline";

if (!process.env.DATABASE_URL) {
  // Harmless at build time (no connection is made until the first query),
  // loud at runtime where it matters.
  console.warn(
    "@northline/db: DATABASE_URL is not set — falling back to a local default. " +
      "Set DATABASE_URL (e.g. Railway Postgres) before running queries.",
  );
}

const client = postgres(connectionString, {
  // Larger payloads arrive as webhook bodies stored in `raw` jsonb columns.
  max: 10,
});

/** Drizzle instance shared by the embedded app, jobs and scripts. */
export const db = drizzle(client, { schema });

export { client, schema };
