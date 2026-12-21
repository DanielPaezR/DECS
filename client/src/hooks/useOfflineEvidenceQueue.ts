import { useCallback, useEffect, useState } from "react";
import {
  discardPendingEvidence,
  enqueueEvidence,
  listPendingForActivity,
  retryPendingEvidence,
  subscribeToEvidenceQueueChanges,
  type PendingEvidence,
} from "../offline/evidenceQueue";

/** Evidencias de ESTA actividad que quedaron encoladas en IndexedDB por
 * falta de conexion al subirlas (ver evidenceQueue.ts) — se refresca solo
 * cuando cambia la cola (enqueue/discard/reintento/subida exitosa en
 * cualquier pestaña), no hace falta polling. */
export function useOfflineEvidenceQueue(activityId: string) {
  const [pendingEvidences, setPendingEvidences] = useState<PendingEvidence[]>([]);

  const refresh = useCallback(() => {
    listPendingForActivity(activityId)
      .then(setPendingEvidences)
      .catch(() => {
        // Seccion secundaria: si IndexedDB falla por lo que sea, no tumba el resto de la tarjeta.
      });
  }, [activityId]);

  useEffect(() => {
    refresh();
    return subscribeToEvidenceQueueChanges(refresh);
  }, [refresh]);

  return {
    pendingEvidences,
    enqueue: (file: File, description: string, finishedAt?: string) =>
      enqueueEvidence({ activityId, file, description, finishedAt }),
    discard: discardPendingEvidence,
    retry: retryPendingEvidence,
  };
}
