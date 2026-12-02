import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { apiClient } from "../api/client";
import type { TechnicianDetail } from "../types/stock";
import { DeliverMaterialPanel } from "./DeliverMaterialPanel";
import { DeliverToolPanel } from "./DeliverToolPanel";
import { isInventoryHolderRole } from "../types/auth";
import type { UserRole } from "../types/auth";

interface WorkerInventorySectionProps {
  userId: string;
  role: string;
  isActive: boolean;
}

/** Inventario del trabajador dentro de su perfil (Usuarios): lo que tiene a su
 * nombre y los mismos botones de entregar material / herramienta que hay en
 * Inventario. Solo para quien maneja inventario (Mercaderista, Jefe, Admin). */
export function WorkerInventorySection({ userId, role, isActive }: WorkerInventorySectionProps) {
  const { t } = useTranslation(["stock", "common"]);
  const [detail, setDetail] = useState<TechnicianDetail | null>(null);
  const [isDeliverOpen, setIsDeliverOpen] = useState(false);
  const [isDeliverToolOpen, setIsDeliverToolOpen] = useState(false);

  const load = useCallback(async () => {
    try {
      const response = await apiClient.get<TechnicianDetail>(`/stock/views/technicians/${userId}`);
      setDetail(response.data);
    } catch {
      setDetail(null);
    }
  }, [userId]);

  useEffect(() => {
    void load();
  }, [load]);

  // Las herramientas se asignan solo a trabajadores de campo (regla del servidor).
  const canReceiveTools = isInventoryHolderRole(role as UserRole);

  // Herramientas repetidas (p. ej. dos "Trakfil") se muestran en una linea con su cantidad.
  const toolLines = useMemo(() => {
    const counts = new Map<string, number>();
    for (const tool of detail?.tools ?? []) {
      counts.set(tool.item.name, (counts.get(tool.item.name) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [detail]);

  return (
    <section>
      <div className="page-header">
        <h2 className="section-label">{t("profileInventoryTitle", { ns: "stock" })}</h2>
        <div className="card-actions">
          {isActive && (
            <>
              <button
                type="button"
                onClick={() => {
                  setIsDeliverToolOpen(false);
                  setIsDeliverOpen((open) => !open);
                }}
              >
                {t("deliverButton", { ns: "stock" })}
              </button>
              {canReceiveTools && (
                <button
                  type="button"
                  onClick={() => {
                    setIsDeliverOpen(false);
                    setIsDeliverToolOpen((open) => !open);
                  }}
                >
                  {t("deliverToolButton", { ns: "stock" })}
                </button>
              )}
            </>
          )}
          <Link to={`/inventory/technicians/${userId}`}>{t("profileInventoryFolderLink", { ns: "stock" })}</Link>
        </div>
      </div>

      {isDeliverOpen && (
        <DeliverMaterialPanel presetUserId={userId} onDone={() => void load()} onCancel={() => setIsDeliverOpen(false)} />
      )}
      {isDeliverToolOpen && (
        <DeliverToolPanel presetUserId={userId} onDone={() => void load()} onCancel={() => setIsDeliverToolOpen(false)} />
      )}

      {detail && (
        <div className="worker-inventory-lists">
          <details className="project-detail-accordion worker-inventory-list">
            <summary>
              {t("toolsTitle", { ns: "stock" })} ({detail.tools.length})
            </summary>
            {toolLines.length === 0 ? (
              <p>—</p>
            ) : (
              <ul>
                {toolLines.map(([name, count]) => (
                  <li key={name}>
                    <span>{name}</span>
                    {count > 1 && <span className="worker-inventory-qty">×{count}</span>}
                  </li>
                ))}
              </ul>
            )}
          </details>
          <details className="project-detail-accordion worker-inventory-list">
            <summary>
              {t("materialsTitle", { ns: "stock" })} ({detail.materials.length})
            </summary>
            {detail.materials.length === 0 ? (
              <p>—</p>
            ) : (
              <ul>
                {detail.materials.map((row) => (
                  <li key={row.item.id}>
                    <span>{row.item.name}</span>
                    <span className="worker-inventory-qty">
                      {row.quantity} {row.item.unit}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </details>
        </div>
      )}
    </section>
  );
}
