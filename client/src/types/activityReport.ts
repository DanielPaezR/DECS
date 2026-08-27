import type { Activity } from "./activity";
import type { Evidence } from "./evidence";

/** Forma de GET /api/reports/activities — Activity completa (incluye
 * project/assignments/skippedBy que ya trae el tipo base) mas sus
 * evidencias completas y un resumen precalculado por status. */
export interface ActivityReportItem extends Activity {
  evidences: Evidence[];
  evidenceSummary: {
    approved: number;
    rejected: number;
    pending: number;
  };
}
