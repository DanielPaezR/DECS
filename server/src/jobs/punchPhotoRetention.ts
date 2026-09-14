import cron from "node-cron";
import { prisma } from "../config/prisma";
import { deleteImage } from "../config/storage";

/**
 * Politica de retencion de fotos de marcacion de ENTRADA (control anti-fraude,
 * ver time-entries.service.ts::createTimeEntry): pasados estos meses la foto
 * ya no aporta nada (el jefe la revisa en los dias/semanas siguientes a la
 * marcacion, no meses despues) y solo ocupa espacio en Cloudinary/la base.
 * Meses calendario, no un numero fijo de dias (28-31 dias segun el mes) --
 * mas facil de razonar como "2 meses" literal.
 */
export const PHOTO_RETENTION_MONTHS = 2;

function retentionCutoff(now: Date = new Date()): Date {
  const cutoff = new Date(now);
  cutoff.setMonth(cutoff.getMonth() - PHOTO_RETENTION_MONTHS);
  return cutoff;
}

/**
 * Borra la foto (Cloudinary + photoUrl/photoPublicId en la fila) de toda
 * marcacion mas vieja que PHOTO_RETENTION_MONTHS. La marcacion en si NUNCA
 * se borra -- sigue siendo el registro real de horas trabajadas, fuente de
 * nomina/reportes; la retencion es solo sobre la evidencia fotografica.
 * Exportada aparte de startPunchPhotoRetentionJob (que solo la programa) para
 * poder probarla directo en tests sin esperar al cron real, mismo patron que
 * runPunchReminderTick en punchReminders.ts.
 */
export async function deleteExpiredPunchPhotos(): Promise<{ deletedCount: number }> {
  const cutoff = retentionCutoff();

  const expired = await prisma.timeEntry.findMany({
    where: { photoPublicId: { not: null }, timestamp: { lt: cutoff } },
    select: { id: true, photoPublicId: true },
  });

  for (const entry of expired) {
    try {
      // photoPublicId no puede ser null aca (ya filtrado en el where de
      // arriba), pero el tipo que devuelve Prisma para el select sigue
      // siendo `string | null` -- el ! es seguro.
      await deleteImage(entry.photoPublicId!, "image");
    } catch (error) {
      // Best effort, mismo criterio que deleteEvidence/deleteDocumentFile en
      // el resto de la app: la fila de la base es la fuente de verdad: un
      // fallo borrando en Cloudinary no debe bloquear la limpieza de la
      // referencia ni frenar el resto de las filas vencidas en este mismo tick.
      console.error(
        `[punch-photo-retention] No se pudo borrar la foto de Cloudinary (public_id ${entry.photoPublicId}):`,
        error,
      );
    }

    await prisma.timeEntry.update({
      where: { id: entry.id },
      data: { photoUrl: null, photoPublicId: null },
    });
  }

  return { deletedCount: expired.length };
}

/** Una vez al dia alcanza y sobra: a diferencia de los recordatorios de
 * marcado (punchReminders.ts, reaccionan dentro de una ventana de minutos),
 * esto es limpieza de datos viejos -- no hay ninguna urgencia de que corra
 * mas seguido. 3am (hora del servidor, Railway corre en UTC) para no competir
 * con trafico real de la app. */
export function startPunchPhotoRetentionJob(): void {
  cron.schedule("0 3 * * *", () => {
    deleteExpiredPunchPhotos().catch((error) => {
      console.error("[punch-photo-retention] Error en el job:", error);
    });
  });
  console.log(
    `[punch-photo-retention] Job de retencion de fotos de marcacion programado diariamente (borra fotos de mas de ${PHOTO_RETENTION_MONTHS} meses).`,
  );
}
