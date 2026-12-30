import fs from "node:fs";
import path from "node:path";
import { PrismaClient } from "@prisma/client";

function getLatestMigrationStatements(): string[] {
  const migrationsDir = path.resolve(process.cwd(), "prisma", "migrations");
  const migrationFolders = fs
    .readdirSync(migrationsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();

  const statements: string[] = [];
  for (const folder of migrationFolders) {
    const sqlPath = path.join(migrationsDir, folder, "migration.sql");
    if (!fs.existsSync(sqlPath)) continue;
    const raw = fs.readFileSync(sqlPath, "utf-8");
    const cleaned = raw
      .split(/\r?\n/)
      .filter((line) => !line.trim().startsWith("--"))
      .join("\n");
    for (const part of cleaned.split(";")) {
      const stmt = part.trim();
      if (stmt) {
        statements.push(stmt);
      }
    }
  }
  return statements;
}

function withSchema(baseUrl: string, schema: string): string {
  const url = new URL(baseUrl);
  url.searchParams.set("schema", schema);
  return url.toString();
}

/**
 * Creates a clean, isolated PostgreSQL schema and applies committed Prisma migrations
 * inside a single transaction (fast and safe on both local Postgres and Neon pooled URLs).
 */
export async function setupIsolatedTestSchema(
  schema: string
): Promise<PrismaClient> {
  const baseUrl = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL ?? "";
  if (!baseUrl.startsWith("postgres")) {
    throw new Error(
      'PostgreSQL DATABASE_URL is required in .env (e.g. "postgresql://postgres:PASSWORD@localhost:5432/PaperTrail?schema=public").'
    );
  }

  const testDbUrl = withSchema(baseUrl, schema);
  const prisma = new PrismaClient({
    datasources: { db: { url: testDbUrl } },
  });

  await prisma.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  await prisma.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);

  const statements = getLatestMigrationStatements();
  await prisma.$transaction(
    async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL search_path TO "${schema}"`);
      for (const stmt of statements) {
        await tx.$executeRawUnsafe(stmt);
      }
    },
    { timeout: 30000 }
  );

  return prisma;
}

export async function teardownIsolatedTestSchema(
  prisma: PrismaClient | undefined,
  schema: string
): Promise<void> {
  if (!prisma) return;
  try {
    await prisma.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  } finally {
    await prisma.$disconnect();
  }
}
