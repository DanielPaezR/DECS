/**
 * Migracion de ASSETS existentes en Cloudinary (no de schema ni de filas):
 * para cada Evidence/Invoice/WorkerDocument que ya tiene un public_id
 * (subido antes de este cambio, cuando todo se subia como access_mode:
 * "public"), llama a la Admin API de Cloudinary para flipear ese asset a
 * access_mode: "authenticated" — sin volver a subir el archivo. A partir de
 * ese momento, la URL publica vieja (la que sigue guardada en fileUrl/
 * imageUrl en la fila) deja de servir el archivo directo; solo las URLs
 * firmadas generadas por buildSignedDeliveryUrl (ver config/storage.ts,
 * usado por evidences/invoices/auth.service.ts al listar/devolver) siguen
 * funcionando.
 *
 * Idempotente: aplicar access_mode: "authenticated" a un asset que ya esta
 * en ese modo no tiene efecto adicional, asi que correr este script dos
 * veces es seguro.
 *
 * No se ejecuta automaticamente en el deploy — se corre a mano, una sola vez
 * por ambiente (dev/prod), despues de desplegar el codigo que ya sabe leer
 * assets authenticated:
 *   npx tsx prisma/migrate-cloudinary-to-authenticated.ts
 */
import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { v2 as cloudinary } from "cloudinary";
// Efecto de importar este modulo: llama a cloudinary.config() con las
// credenciales validadas por env.ts — mismo singleton de "cloudinary" que se
// usa arriba, asi que el cliente ya queda configurado sin duplicar esa
// logica aca.
import "../src/config/storage";

const prisma = new PrismaClient();

async function flipToAuthenticated(publicId: string, resourceType: "image" | "video" | "raw"): Promise<boolean> {
  try {
    await cloudinary.api.update(publicId, { resource_type: resourceType, access_mode: "authenticated" });
    return true;
  } catch (error) {
    console.error(`No se pudo actualizar access_mode de ${resourceType}/${publicId}:`, error);
    return false;
  }
}

async function migrateEvidences() {
  const evidences = await prisma.evidence.findMany({
    where: { imagePublicId: { not: null } },
    select: { id: true, imagePublicId: true, mediaType: true },
  });

  let ok = 0;
  for (const evidence of evidences) {
    const resourceType = evidence.mediaType === "VIDEO" ? "video" : "image";
    if (await flipToAuthenticated(evidence.imagePublicId!, resourceType)) {
      ok++;
    }
  }
  console.log(`Evidencias: ${ok}/${evidences.length} actualizadas a authenticated.`);
}

async function migrateInvoices() {
  const invoices = await prisma.invoice.findMany({ select: { id: true, filePublicId: true } });

  let ok = 0;
  for (const invoice of invoices) {
    if (await flipToAuthenticated(invoice.filePublicId, "raw")) {
      ok++;
    }
  }
  console.log(`Facturas: ${ok}/${invoices.length} actualizadas a authenticated.`);
}

async function migrateWorkerDocuments() {
  const documents = await prisma.workerDocument.findMany({ select: { id: true, filePublicId: true } });

  let ok = 0;
  for (const document of documents) {
    if (await flipToAuthenticated(document.filePublicId, "raw")) {
      ok++;
    }
  }
  console.log(`Documentos de trabajador: ${ok}/${documents.length} actualizados a authenticated.`);
}

async function main() {
  await migrateEvidences();
  await migrateInvoices();
  await migrateWorkerDocuments();
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
