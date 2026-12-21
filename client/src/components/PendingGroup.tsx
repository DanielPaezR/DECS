import type { ReactNode } from "react";
import { ChevronDown } from "lucide-react";

interface PendingGroupProps {
  title: string;
  count: number;
  children: ReactNode;
}

/** Fila plegable con flechita ("Byron · 3"): cerrada no ocupa espacio, se
 * despliega al tocarla. Usada en Depósito para lo pendiente por tecnico. */
export function PendingGroup({ title, count, children }: PendingGroupProps) {
  return (
    <details className="pending-group">
      <summary className="pending-group__summary">
        <span className="pending-group__title">{title}</span>
        <span className="status-badge status-badge--warning">{count}</span>
        <ChevronDown className="pending-group__chevron" size={18} aria-hidden="true" />
      </summary>
      <div className="pending-group__body">{children}</div>
    </details>
  );
}

