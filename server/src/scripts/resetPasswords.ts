/**
 * Reinicia la contraseña de cuentas existentes: una clave NUEVA y distinta por
 * cuenta, y cierra sus sesiones abiertas (las claves viejas dejan de servir).
 *
 * Uso:
 *   node dist/scripts/resetPasswords.js --active            # PRUEBA: solo lista las cuentas activas
 *   node dist/scripts/resetPasswords.js --active --apply    # aplica a todas las activas
 *   node dist/scripts/resetPasswords.js --emails a@x.com,b@x.com --apply
 *
 * Las claves nuevas se imprimen UNA vez en la salida; no se guardan en ningun
 * archivo ni en la base (solo su hash bcrypt).
 */
import { randomInt } from "crypto";
import bcrypt from "bcryptjs";
import { prisma } from "../config/prisma";

const apply = process.argv.includes("--apply");
const onlyActive = process.argv.includes("--active");
const emailsArg = process.argv.find((arg) => arg.startsWith("--emails="))?.slice("--emails=".length)
  ?? (process.argv.includes("--emails") ? process.argv[process.argv.indexOf("--emails") + 1] : undefined);

// Sin caracteres que se confunden al leerlos (0/O, 1/l/I).
const LOWER = "abcdefghijkmnopqrstuvwxyz";
const UPPER = "ABCDEFGHJKLMNPQRSTUVWXYZ";
const DIGITS = "23456789";

function pick(alphabet: string): string {
  return alphabet[randomInt(alphabet.length)];
}

/** 12 caracteres con mayuscula, minuscula y numeros, faciles de dictar. */
function generatePassword(): string {
  const chars = [pick(UPPER), pick(LOWER), pick(DIGITS), pick(UPPER), pick(LOWER), pick(DIGITS)];
  for (let i = chars.length; i < 12; i += 1) {
    chars.push(pick(LOWER + UPPER + DIGITS));
  }
  // Mezcla (Fisher-Yates) para que la posicion de cada tipo no sea fija.
  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join("");
}

async function main() {
  const emails = emailsArg?.split(",").map((email) => email.trim().toLowerCase()).filter(Boolean);
  if (!onlyActive && (!emails || emails.length === 0)) {
    throw new Error("Indica --active o --emails correo1,correo2");
  }

  const users = await prisma.user.findMany({
    where: emails && emails.length > 0 ? { email: { in: emails } } : { isActive: true },
    select: { id: true, name: true, email: true, role: true, isActive: true },
    orderBy: [{ role: "asc" }, { name: "asc" }],
  });
  if (emails && users.length !== emails.length) {
    const found = new Set(users.map((user) => user.email));
    throw new Error(`No existen: ${emails.filter((email) => !found.has(email)).join(", ")}`);
  }

  console.log(`${apply ? "APLICANDO" : "PRUEBA (no cambia nada)"} — ${users.length} cuentas`);
  const rows: Array<{ nombre: string; correo: string; rol: string; contraseña: string }> = [];
  for (const user of users) {
    if (!apply) {
      rows.push({ nombre: user.name, correo: user.email, rol: user.role, contraseña: "(sin cambios)" });
      continue;
    }
    const password = generatePassword();
    const passwordHash = await bcrypt.hash(password, 12);
    await prisma.$transaction([
      prisma.user.update({ where: { id: user.id }, data: { passwordHash } }),
      prisma.refreshToken.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } }),
    ]);
    rows.push({ nombre: user.name, correo: user.email, rol: user.role, contraseña: password });
  }
  console.table(rows);
}

main()
  .catch((error) => {
    console.error("Error:", error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
