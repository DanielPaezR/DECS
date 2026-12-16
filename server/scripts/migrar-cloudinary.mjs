#!/usr/bin/env node
/**
 * Pasa los archivos de DECS de una cuenta de Cloudinary a otra sin perder nada.
 *
 * Todo lo de DECS vive bajo el prefijo "decs/" (ver src/config/storage.ts),
 * en tipo "upload" (publico): imagenes, videos y PDF ("raw"). Se copian con el
 * MISMO public_id, asi que lo que la base guarda en *PublicId sigue sirviendo.
 * Las URL guardadas (photoUrl, imageUrl, fileUrl...) llevan el nombre de la
 * cuenta, por eso hay un paso aparte que las reescribe.
 *
 * Variables (en un .env aparte, nunca en git):
 *   OLD_CLOUDINARY_CLOUD_NAME, OLD_CLOUDINARY_API_KEY, OLD_CLOUDINARY_API_SECRET
 *   NEW_CLOUDINARY_CLOUD_NAME, NEW_CLOUDINARY_API_KEY, NEW_CLOUDINARY_API_SECRET
 *   DATABASE_URL (solo para "urls")
 *
 * Pasos:
 *   node scripts/migrar-cloudinary.mjs contar     -> cuantos archivos hay en cada cuenta
 *   node scripts/migrar-cloudinary.mjs copiar     -> copia lo que falte (se puede repetir)
 *   node scripts/migrar-cloudinary.mjs urls       -> muestra cuantas URL cambiaria (no toca nada)
 *   node scripts/migrar-cloudinary.mjs urls --si  -> reescribe las URL en la base
 */
import { v2 as cloudinary } from "cloudinary";
import { PrismaClient } from "@prisma/client";
import fs from "node:fs";

const PREFIJO = "decs/";
const TIPOS = ["image", "video", "raw"];
const paso = process.argv[2];
const confirmado = process.argv.includes("--si");

function cuenta(pre) {
  const c = {
    cloud_name: process.env[`${pre}_CLOUDINARY_CLOUD_NAME`],
    api_key: process.env[`${pre}_CLOUDINARY_API_KEY`],
    api_secret: process.env[`${pre}_CLOUDINARY_API_SECRET`],
  };
  if (!c.cloud_name || !c.api_key || !c.api_secret) {
    console.error(`Faltan las variables ${pre}_CLOUDINARY_*`);
    process.exit(1);
  }
  return c;
}
const vieja = cuenta("OLD");
const nueva = cuenta("NEW");
if (vieja.cloud_name === nueva.cloud_name) {
  console.error("La cuenta vieja y la nueva tienen el mismo cloud_name: revisa las variables.");
  process.exit(1);
}

async function listar(cfg, resource_type) {
  cloudinary.config(cfg);
  const todos = [];
  let next_cursor;
  do {
    const r = await cloudinary.api.resources({ type: "upload", resource_type, prefix: PREFIJO, max_results: 500, next_cursor });
    todos.push(...r.resources);
    next_cursor = r.next_cursor;
  } while (next_cursor);
  return todos;
}

async function contar() {
  for (const t of TIPOS) {
    const [a, b] = [await listar(vieja, t), await listar(nueva, t)];
    console.log(`${t.padEnd(6)} vieja ${String(a.length).padStart(5)} · nueva ${String(b.length).padStart(5)}`);
  }
}

async function copiar() {
  const log = [];
  let copiados = 0, ya = 0, fallas = 0;
  for (const t of TIPOS) {
    const origen = await listar(vieja, t);
    const destino = new Set((await listar(nueva, t)).map((r) => r.public_id));
    cloudinary.config(nueva);
    for (const r of origen) {
      if (destino.has(r.public_id)) { ya++; continue; }
      const carpeta = r.asset_folder || r.public_id.split("/").slice(0, -1).join("/");
      try {
        await cloudinary.uploader.upload(r.secure_url, {
          resource_type: t,
          type: "upload",
          public_id: r.public_id,
          asset_folder: carpeta,
          overwrite: false,
          ...(t === "video" && r.bytes > 90 * 1024 * 1024 ? { chunk_size: 20 * 1024 * 1024 } : {}),
        });
        copiados++;
        log.push({ t, public_id: r.public_id, ok: true });
        if (copiados % 25 === 0) console.log(`  ${copiados} copiados...`);
      } catch (e) {
        fallas++;
        log.push({ t, public_id: r.public_id, ok: false, error: e?.message || String(e) });
        console.error(`  FALLO ${t} ${r.public_id}: ${e?.message || e}`);
      }
    }
  }
  fs.writeFileSync(`migracion-cloudinary-${Date.now()}.json`, JSON.stringify(log, null, 1));
  console.log(`Copiados ${copiados} · ya estaban ${ya} · fallas ${fallas}`);
  if (fallas) console.log("Vuelve a correr 'copiar': solo intenta lo que falta.");
}

async function urls() {
  const prisma = new PrismaClient();
  const viejo = `res.cloudinary.com/${vieja.cloud_name}/`;
  const nuevo = `res.cloudinary.com/${nueva.cloud_name}/`;
  try {
    // Todas las columnas de texto y JSON del esquema public: asi no se escapa ninguna tabla nueva.
    const cols = await prisma.$queryRawUnsafe(`
      SELECT table_name, column_name, data_type FROM information_schema.columns
      WHERE table_schema = 'public' AND data_type IN ('text', 'character varying', 'jsonb', 'json')
        AND table_name <> '_prisma_migrations'`);
    let total = 0;
    const cambios = [];
    for (const { table_name: t, column_name: c, data_type: d } of cols) {
      const col = `"${t}"."${c}"`;
      const txt = d.startsWith("json") ? `${col}::text` : col;
      const [{ n }] = await prisma.$queryRawUnsafe(`SELECT count(*)::int AS n FROM "${t}" WHERE ${txt} LIKE $1`, `%${viejo}%`);
      if (n) { cambios.push({ t, c, d, n }); total += n; console.log(`${t}.${c}: ${n}`); }
    }
    console.log(`Total de filas con URL de la cuenta vieja: ${total}`);
    if (!confirmado) { console.log("No se cambió nada. Para aplicarlo: urls --si (haz antes una copia de la base)."); return; }
    await prisma.$transaction(cambios.map(({ t, c, d }) => {
      const set = d.startsWith("json")
        ? `"${c}" = replace("${c}"::text, $1, $2)::${d}`
        : `"${c}" = replace("${c}", $1, $2)`;
      const where = d.startsWith("json") ? `"${c}"::text LIKE $3` : `"${c}" LIKE $3`;
      return prisma.$executeRawUnsafe(`UPDATE "${t}" SET ${set} WHERE ${where}`, viejo, nuevo, `%${viejo}%`);
    }));
    console.log("Listo: URL reescritas.");
  } finally {
    await prisma.$disconnect();
  }
}

const pasos = { contar, copiar, urls };
if (!pasos[paso]) {
  console.log("Uso: node scripts/migrar-cloudinary.mjs contar | copiar | urls [--si]");
  process.exit(1);
}
pasos[paso]().catch((e) => { console.error(e); process.exit(1); });
