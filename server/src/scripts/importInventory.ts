/**
 * Carga el inventario inicial desde un conjunto de datos ya normalizado
 * (exportaciones de Sortly: Deposito + lo que tiene cada tecnico).
 *
 * Uso (los datos entran por la entrada estandar, nunca van en el repositorio):
 *   node dist/scripts/importInventory.js [--apply] [--photos] < productos.json
 *
 * Sin --apply es una PRUEBA: no escribe nada, solo cuenta lo que haria.
 * Es repetible: cada producto se identifica por `externalRef`, asi que volver
 * a correrlo actualiza en vez de duplicar (las cantidades se FIJAN al valor
 * del archivo, no se suman).
 *
 * Modelo de carga:
 *  - Producto -> un InventoryItem en la carpeta Deposito con la cantidad del
 *    deposito (las herramientas solo si estaban en el deposito).
 *  - Material de un tecnico -> su stock personal (UserMaterialStock).
 *  - Herramienta de un tecnico -> UNA FILA POR UNIDAD (carpeta "Herramientas
 *    asignadas") con su ToolAssignment al tecnico, para que sigan funcionando
 *    los reportes de dano/perdida y las transferencias.
 *  - --photos: baja la foto de cada producto desde su enlace y la sube a la
 *    app; los fallos se listan, no detienen la carga.
 */
import { InventoryItemType } from "@prisma/client";
import { prisma } from "../config/prisma";
import { INVENTORY_PHOTOS_FOLDER, uploadImage } from "../config/storage";

interface Product {
  kind: "tool" | "material";
  ref: string;
  sid: string;
  name: string;
  unit: string;
  photo: string | null;
  notes: string | null;
  inDeposit: boolean;
  deposit: number;
  holders: Record<string, number>;
}

// Clave en los archivos -> correo del tecnico en la app.
const TECHNICIAN_EMAILS: Record<string, string> = {
  byron: "byron.vega@decs.com",
  jaime: "jaime.chimbo@decs.com",
  luis: "luis.rojas@decs.com",
  wilder: "wilder.portilla@decs.com",
};

const ASSIGNED_TOOLS_FOLDER = "Herramientas asignadas";

const apply = process.argv.includes("--apply");
const withPhotos = process.argv.includes("--photos");

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString("utf-8");
}

async function downloadPhoto(url: string): Promise<Buffer> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const response = await fetch(url);
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      return Buffer.from(await response.arrayBuffer());
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}

/** Corre `worker` sobre la lista con hasta `limit` en paralelo. */
async function pool<T>(list: T[], limit: number, worker: (entry: T) => Promise<void>): Promise<void> {
  let index = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, list.length) }, async () => {
      while (index < list.length) {
        const current = list[index];
        index += 1;
        await worker(current);
      }
    }),
  );
}

async function main() {
  const products = JSON.parse(await readStdin()) as Product[];
  console.log(`${apply ? "APLICANDO" : "PRUEBA (no escribe nada)"} — ${products.length} productos`);

  // --- Tecnicos ---
  const technicians = new Map<string, string>();
  for (const [key, email] of Object.entries(TECHNICIAN_EMAILS)) {
    const user = await prisma.user.findUnique({ where: { email }, select: { id: true } });
    if (!user) {
      throw new Error(`No existe el usuario ${email} (técnico "${key}")`);
    }
    technicians.set(key, user.id);
  }
  const unknownHolders = new Set(products.flatMap((product) => Object.keys(product.holders)).filter((key) => !technicians.has(key)));
  if (unknownHolders.size > 0) {
    throw new Error(`Técnicos sin correo configurado: ${[...unknownHolders].join(", ")}`);
  }

  // --- Contadores del plan ---
  const plan = {
    items: products.filter((product) => product.kind === "material" || product.inDeposit).length,
    toolUnits: products.filter((p) => p.kind === "tool").reduce((sum, p) => sum + Object.values(p.holders).reduce((a, b) => a + b, 0), 0),
    stockRows: products.filter((p) => p.kind === "material").reduce((sum, p) => sum + Object.keys(p.holders).length, 0),
    photos: products.filter((p) => p.photo).length,
  };
  console.log(
    `Plan: ${plan.items} ítems en el Depósito, ${plan.toolUnits} unidades de herramienta asignadas, ${plan.stockRows} filas de material a nombre de técnicos, ${plan.photos} fotos`,
  );
  if (!apply) {
    return;
  }

  // --- Carpetas ---
  const deposit =
    (await prisma.inventoryFolder.findFirst({ where: { isDeposit: true } })) ??
    (await prisma.inventoryFolder.create({ data: { name: "Depósito", isDeposit: true } }));
  const assignedTools =
    (await prisma.inventoryFolder.findFirst({ where: { name: ASSIGNED_TOOLS_FOLDER, isDeposit: false } })) ??
    (await prisma.inventoryFolder.create({ data: { name: ASSIGNED_TOOLS_FOLDER } }));

  const counts = { items: 0, units: 0, assignments: 0, stocks: 0 };
  const baseItemByRef = new Map<string, { id: string; hasPhoto: boolean }>();

  for (const product of products) {
    const type = product.kind === "tool" ? InventoryItemType.HERRAMIENTA : InventoryItemType.MATERIAL;

    // Item del catalogo / deposito.
    if (product.kind === "material" || product.inDeposit) {
      const item = await prisma.inventoryItem.upsert({
        where: { externalRef: product.ref },
        update: { name: product.name, unit: product.unit, stockQuantity: product.deposit, ...(product.notes ? { notes: product.notes } : {}) },
        create: {
          externalRef: product.ref,
          name: product.name,
          type,
          unit: product.unit,
          stockQuantity: product.deposit,
          notes: product.notes,
          folderId: deposit.id,
        },
      });
      baseItemByRef.set(product.ref, { id: item.id, hasPhoto: Boolean(item.photoUrl) });
      counts.items += 1;

      if (product.kind === "material") {
        for (const [holder, quantity] of Object.entries(product.holders)) {
          await prisma.userMaterialStock.upsert({
            where: { userId_itemId: { userId: technicians.get(holder)!, itemId: item.id } },
            update: { quantity },
            create: { userId: technicians.get(holder)!, itemId: item.id, quantity },
          });
          counts.stocks += 1;
        }
      }
    }

    // Herramientas en manos de tecnicos: una fila por unidad.
    if (product.kind === "tool") {
      for (const [holder, quantity] of Object.entries(product.holders)) {
        for (let unit = 1; unit <= quantity; unit += 1) {
          const unitItem = await prisma.inventoryItem.upsert({
            where: { externalRef: `${product.ref}#${holder}#${unit}` },
            update: { name: product.name },
            create: {
              externalRef: `${product.ref}#${holder}#${unit}`,
              name: product.name,
              type: InventoryItemType.HERRAMIENTA,
              unit: "unidad",
              stockQuantity: 1,
              notes: product.notes,
              folderId: assignedTools.id,
            },
          });
          counts.units += 1;
          const alreadyAssigned = await prisma.toolAssignment.findFirst({ where: { itemId: unitItem.id, returnedAt: null } });
          if (!alreadyAssigned) {
            await prisma.toolAssignment.create({ data: { itemId: unitItem.id, userId: technicians.get(holder)! } });
            counts.assignments += 1;
          }
        }
      }
    }
  }
  console.log(`Cargado: ${counts.items} ítems, ${counts.units} unidades de herramienta, ${counts.assignments} asignaciones nuevas, ${counts.stocks} filas de stock personal`);

  // --- Fotos ---
  if (withPhotos) {
    const failures: string[] = [];
    let uploaded = 0;
    const withPhoto = products.filter((product) => product.photo);
    await pool(withPhoto, 4, async (product) => {
      try {
        const buffer = await downloadPhoto(product.photo!);
        const result = await uploadImage(buffer, { folder: INVENTORY_PHOTOS_FOLDER });
        // El item principal guarda el public_id (para poder borrarla); las
        // unidades de herramienta comparten solo la URL.
        const base = baseItemByRef.get(product.ref);
        if (base && !base.hasPhoto) {
          await prisma.inventoryItem.update({ where: { id: base.id }, data: { photoUrl: result.url, photoPublicId: result.publicId } });
        }
        if (product.kind === "tool") {
          await prisma.inventoryItem.updateMany({
            where: { externalRef: { startsWith: `${product.ref}#` }, photoUrl: null },
            data: { photoUrl: result.url },
          });
        }
        uploaded += 1;
      } catch (error) {
        failures.push(`${product.name} (${product.sid}): ${error instanceof Error ? error.message : String(error)}`);
      }
    });
    console.log(`Fotos: ${uploaded} subidas, ${failures.length} con error`);
    failures.slice(0, 30).forEach((line) => console.log("  ✗", line));
  }
}

main()
  .catch((error) => {
    console.error("Error:", error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
