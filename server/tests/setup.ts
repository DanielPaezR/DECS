import { afterAll, beforeEach } from "vitest";
import { prisma } from "../src/config/prisma";

// Salvaguarda: si por error el DATABASE_URL de .env.test alguna vez apuntara
// a la DB de desarrollo (5433) o a otra que no sea la de test (5434), abortar
// en vez de truncar datos reales. dotenv-cli ya deberia garantizar esto (ver
// package.json: "test" carga .env.test), pero un TRUNCATE de todas las tablas
// es lo bastante destructivo como para verificarlo dos veces.
const databaseUrl = process.env.DATABASE_URL ?? "";
if (!databaseUrl.includes(":5434/") && !databaseUrl.includes("app_test")) {
  throw new Error(
    `DATABASE_URL no parece apuntar a la DB de test (postgres_test, puerto 5434): "${databaseUrl}". ` +
      "Abortando para no truncar datos de otra base. Corre los tests via `npm test` (carga .env.test).",
  );
}

/**
 * Trunca todas las tablas de negocio entre tests, para que cada test empiece
 * de una DB vacia sin depender del orden de ejecucion. Lista de tablas
 * derivada dinamicamente de information_schema (no hardcodeada) para no
 * quedar desactualizada cada vez que se agrega un modelo nuevo al schema.
 */
export async function resetDatabase(): Promise<void> {
  const tables = await prisma.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables
    WHERE schemaname = 'public' AND tablename != '_prisma_migrations'
  `;
  if (tables.length === 0) return;

  const tableList = tables.map((t) => `"${t.tablename}"`).join(", ");
  await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${tableList} RESTART IDENTITY CASCADE`);
}

beforeEach(async () => {
  await resetDatabase();
});

afterAll(async () => {
  await prisma.$disconnect();
});
