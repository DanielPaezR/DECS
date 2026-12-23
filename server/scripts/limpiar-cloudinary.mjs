#!/usr/bin/env node
/**
 * Mide y limpia el espacio de DECS en Cloudinary.
 *
 * Usa las mismas variables que el servidor (CLOUDINARY_CLOUD_NAME,
 * CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET y DATABASE_URL), asi que se puede
 * correr desde la shell de Railway del servicio de DECS.
 *
 * Pasos:
 *   node scripts/limpiar-cloudinary.mjs uso
 *       -> creditos usados de la cuenta (almacenamiento, trafico,
 *          transformaciones), cuanto ocupa cada carpeta de decs/ y los 15
 *          archivos mas pesados. No toca nada.
 *   node scripts/limpiar-cloudinary.mjs huerfanos
 *       -> archivos de decs/ que la base ya no usa (por ejemplo, de
 *          actividades borradas o videos que se subieron y nunca se
 *          registraron). Solo los lista, con cuanto ocupan. No toca nada.
 *   node scripts/limpiar-cloudinary.mjs huerfanos --si
 *       -> BORRA esos archivos de Cloudinary. No se puede deshacer.
 *
 * Un archivo cuenta como usado si su public_id aparece en CUALQUIER columna de
 * texto o JSON de la base (no solo en las columnas *PublicId conocidas), asi
 * que una tabla nueva no hace que se borre algo que si se usa. Los archivos de
 * menos de 2 dias nunca se tocan: pueden ser subidas que todavia se estan
 * registrando.
 */
import { v2 as cloudinary } from "cloudinary";
import { PrismaClient } from "@prisma/client";
import fs from "node:fs";

const PREFIJO = "decs/";
const TIPOS = ["image", "video", "raw"];
const EDAD_MINIMA_MS = 2 * 24 * 60 * 60 * 1000;
const paso = process.argv[2];
const confirmado = process.argv.includes("--si");

const cfg = {
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
};
if (!cfg.cloud_name || !cfg.api_key || !cfg.api_secret) {
  console.error("Faltan las variables CLOUDINARY_CLOUD_NAME / CLOUDINARY_API_KEY / CLOUDINARY_API_SECRET");
  process.exit(1);
}
cloudinary.config(cfg);

const mb = (bytes) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;
const gb = (bytes) => `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;

async function listar(resource_type) {
  const todos = [];
  let next_cursor;
  do {
    const r = await cloudinary.api.resources({ type: "upload", resource_type, prefix: PREFIJO, max_results: 500, next_cursor });
    todos.push(...r.resources.map((x) => ({ ...x, resource_type })));
    next_cursor = r.next_cursor;
  } while (next_cursor);
  return todos;
}

async function listarTodo() {
  const todos = [];
  for (const t of TIPOS) {
    todos.push(...(await listar(t)));
  }
  return todos;
}

function carpetaDe(publicId) {
  const partes = publicId.split("/");
  return partes.length > 2 ? partes.slice(0, 2).join("/") : partes.slice(0, -1).join("/") || "(raiz)";
}

async function uso() {
  const u = await cloudinary.api.usage();
  console.log(`Plan: ${u.plan}`);
  if (u.credits) {
    console.log(`Creditos: ${u.credits.usage} de ${u.credits.limit ?? "?"} (${u.credits.used_percent ?? "?"}%)`);
  }
  for (const k of ["storage", "bandwidth", "transformations"]) {
    const v = u[k];
    if (!v) continue;
    const valor = k === "transformations" ? `${v.usage}` : gb(v.usage ?? 0);
    console.log(`  ${k.padEnd(16)} ${valor.padStart(12)}  -> ${v.credits_usage ?? "?"} creditos`);
  }
  console.log(`Archivos en toda la cuenta: ${u.resources ?? "?"} (derivados: ${u.derived_resources ?? "?"})`);

  const archivos = await listarTodo();
  const porCarpeta = new Map();
  for (const a of archivos) {
    const c = `${carpetaDe(a.public_id)} (${a.resource_type})`;
    const x = porCarpeta.get(c) ?? { n: 0, bytes: 0 };
    x.n += 1;
    x.bytes += a.bytes ?? 0;
    porCarpeta.set(c, x);
  }
  console.log("\nOriginales de DECS por carpeta (sin contar versiones derivadas):");
  for (const [c, x] of [...porCarpeta].sort((a, b) => b[1].bytes - a[1].bytes)) {
    console.log(`  ${c.padEnd(36)} ${String(x.n).padStart(6)} archivos  ${mb(x.bytes).padStart(12)}`);
  }
  console.log("\nLos 15 archivos mas pesados:");
  for (const a of [...archivos].sort((x, y) => (y.bytes ?? 0) - (x.bytes ?? 0)).slice(0, 15)) {
    console.log(`  ${mb(a.bytes ?? 0).padStart(10)}  ${a.resource_type.padEnd(5)}  ${a.created_at}  ${a.public_id}`);
  }
}

/** Todo el texto de la base que menciona "decs/", en un solo string. */
async function textoDeLaBase(prisma) {
  const cols = await prisma.$queryRawUnsafe(`
    SELECT table_name, column_name, data_type FROM information_schema.columns
    WHERE table_schema = 'public' AND data_type IN ('text', 'character varying', 'jsonb', 'json')
      AND table_name <> '_prisma_migrations'`);
  const partes = [];
  for (const { table_name: t, column_name: c, data_type: d } of cols) {
    const col = `"${t}"."${c}"`;
    const txt = d.startsWith("json") ? `${col}::text` : col;
    const filas = await prisma.$queryRawUnsafe(`SELECT ${txt} AS v FROM "${t}" WHERE ${txt} LIKE '%decs/%'`);
    for (const f of filas) {
      if (f.v) partes.push(f.v);
    }
  }
  return partes.join("\n");
}

async function huerfanos() {
  const prisma = new PrismaClient();
  try {
    const texto = await textoDeLaBase(prisma);
    const archivos = await listarTodo();
    const ahora = Date.now();
    const sueltos = archivos.filter(
      (a) => !texto.includes(a.public_id) && ahora - new Date(a.created_at).getTime() > EDAD_MINIMA_MS,
    );
    const total = sueltos.reduce((s, a) => s + (a.bytes ?? 0), 0);
    console.log(`Archivos de DECS en Cloudinary: ${archivos.length}`);
    console.log(`Sin uso en la base (y de mas de 2 dias): ${sueltos.length}, ocupan ${mb(total)}`);
    for (const a of sueltos.slice(0, 40)) {
      console.log(`  ${mb(a.bytes ?? 0).padStart(10)}  ${a.resource_type.padEnd(5)}  ${a.created_at}  ${a.public_id}`);
    }
    if (sueltos.length > 40) console.log(`  ... y ${sueltos.length - 40} mas`);

    if (!confirmado) {
      console.log("\nNo se borro nada. Para borrarlos: node scripts/limpiar-cloudinary.mjs huerfanos --si");
      return;
    }

    const log = [];
    let borrados = 0;
    for (const t of TIPOS) {
      const ids = sueltos.filter((a) => a.resource_type === t).map((a) => a.public_id);
      for (let i = 0; i < ids.length; i += 100) {
        const lote = ids.slice(i, i + 100);
        const r = await cloudinary.api.delete_resources(lote, { resource_type: t, type: "upload", invalidate: true });
        for (const [id, estado] of Object.entries(r.deleted ?? {})) {
          log.push({ t, public_id: id, estado });
          if (estado === "deleted") borrados++;
        }
      }
    }
    fs.writeFileSync(`limpieza-cloudinary-${Date.now()}.json`, JSON.stringify(log, null, 1));
    console.log(`\nBorrados ${borrados} de ${sueltos.length}. Detalle en el archivo limpieza-cloudinary-*.json`);
  } finally {
    await prisma.$disconnect();
  }
}

if (paso === "uso") {
  await uso();
} else if (paso === "huerfanos") {
  await huerfanos();
} else {
  console.log("Uso: node scripts/limpiar-cloudinary.mjs uso | huerfanos [--si]");
  process.exit(1);
}
