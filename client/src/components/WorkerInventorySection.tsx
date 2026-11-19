import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { apiClient } from "../api/client";
import type { TechnicianDetail } from "../types/stock";
import { DeliverMaterialPanel } from "./DeliverMaterialPanel";
import { DeliverToolPanel } from "./DeliverToolPanel";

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
  const canReceiveTools = role === "TRABAJADOR_CAMPO";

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
        <dl className="info-grid">
          <div>
            <dt>{t("toolsTitle", { ns: "stock" })}</dt>
            <dd>
              {detail.tools.length === 0
                ? "—"
                : detail.tools.map((tool) => tool.item.name).join(", ")}
            </dd>
          </div>
          <div>
            <dt>{t("materialsTitle", { ns: "stock" })}</dt>
            <dd>
              {detail.materials.length === 0
                ? "—"
                : detail.materials.map((row) => `${row.quantity} ${row.item.unit} ${row.item.name}`).join(", ")}
            </dd>
          </div>
        </dl>
      )}
    </section>
  );
}
