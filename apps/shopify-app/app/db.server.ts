/**
 * Single Drizzle instance for the embedded app, provided by the shared
 * `@northline/db` workspace package (Postgres via DATABASE_URL).
 */
import { db } from "@northline/db";

export default db;

