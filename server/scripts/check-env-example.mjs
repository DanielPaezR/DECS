// Chequeo estatico, sin acceso a Railway ni a ningun secreto real: solo
// confirma que toda variable exigida por env.ts (via required(...)) este
// documentada en .env.example. No puede confirmar que la variable exista
// tambien en Railway -- eso sigue siendo responsabilidad de quien despliega
// -- pero cierra el hueco de "se agrego un required() nuevo y nadie se
// acordo de anotarlo en ningun lado", que es exactamente lo que paso con
// CLOUDINARY_AUTH_TOKEN_KEY en la ronda de URLs firmadas de Cloudinary: el
// codigo pedia la variable, .env.example nunca se actualizo a tiempo, y el
// primer lugar donde se habria notado de verdad es un deploy roto en Railway.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const scriptsDir = path.dirname(fileURLToPath(import.meta.url));
const serverRoot = path.join(scriptsDir, "..");
const envTsPath = path.join(serverRoot, "src", "config", "env.ts");
const envExamplePath = path.join(serverRoot, ".env.example");

const envTs = readFileSync(envTsPath, "utf8");
const envExample = readFileSync(envExamplePath, "utf8");

const requiredVarPattern = /required\(\s*"([A-Z0-9_]+)"\s*\)/g;
const requiredVars = new Set();
for (const match of envTs.matchAll(requiredVarPattern)) {
  requiredVars.add(match[1]);
}

const documentedVars = new Set();
const exampleLinePattern = /^([A-Z0-9_]+)\s*=/gm;
for (const match of envExample.matchAll(exampleLinePattern)) {
  documentedVars.add(match[1]);
}

const missing = [...requiredVars].filter((name) => !documentedVars.has(name)).sort();

if (missing.length > 0) {
  console.error("Variables exigidas por env.ts (required(...)) pero ausentes en server/.env.example:");
  for (const name of missing) {
    console.error(`  - ${name}`);
  }
  console.error(
    "\nAgregalas a server/.env.example (con un valor placeholder y un comentario de donde sacarlas) " +
      "Y confirma que tambien existan en las variables de entorno de Railway antes de mergear/desplegar " +
      "-- este chequeo NO puede ver Railway, solo la consistencia interna del repo.",
  );
  process.exit(1);
}

console.log(`OK: las ${requiredVars.size} variables requeridas por env.ts estan documentadas en .env.example.`);
