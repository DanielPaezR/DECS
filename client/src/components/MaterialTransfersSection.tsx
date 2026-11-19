import { useTranslation } from "react-i18next";
import type { UserMaterialTransfer } from "../types/stock";

interface MaterialTransfersSectionProps {
  transfers: UserMaterialTransfer[];
  currentUserId: string;
  resolvingId: string | null;
  error: string | null;
  onResolve: (transferId: string, approved: boolean) => void;
}

function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

/** Pases de material entre tecnicos: los que me quieren pasar (aceptar /
 * rechazar), los que envie (cancelar mientras sigan pendientes) e historial. */
export function MaterialTransfersSection({ transfers, currentUserId, resolvingId, error, onResolve }: MaterialTransfersSectionProps) {
  const { t } = useTranslation(["stock", "common"]);

  if (transfers.length === 0) {
    return null;
  }

  return (
    <section className="my-tools-transfer-requests">
      <h2>{t("materialTransfersTitle", { ns: "stock" })}</h2>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <ul className="card-list">
        {transfers.map((transfer) => {
          const isIncoming = transfer.toUser.id === currentUserId;
          const isPending = transfer.status === "PENDIENTE";
          return (
            <li key={transfer.id} className="card">
              <div className="card-header">
                <span className="card-title">
                  {transfer.quantity} {transfer.item.unit} — {transfer.item.name}
                </span>
                <span className="status-badge">{t(`materialTransferStatus.${transfer.status}`, { ns: "stock" })}</span>
              </div>
              <span className="card-meta">
                {isIncoming
                  ? t("materialTransferFrom", { ns: "stock", name: transfer.fromUser.name })
                  : t("materialTransferTo", { ns: "stock", name: transfer.toUser.name })}{" "}
                · {formatDateTime(transfer.requestedAt)}
              </span>
              {transfer.note && <p className="card-description">{transfer.note}</p>}
              {isPending && (
                <div className="card-actions">
                  {isIncoming ? (
                    <>
                      <button type="button" onClick={() => onResolve(transfer.id, true)} disabled={resolvingId === transfer.id}>
                        {t("materialTransferAccept", { ns: "stock" })}
                      </button>
                      <button type="button" onClick={() => onResolve(transfer.id, false)} disabled={resolvingId === transfer.id}>
                        {t("materialTransferReject", { ns: "stock" })}
                      </button>
                    </>
                  ) : (
                    <button type="button" onClick={() => onResolve(transfer.id, false)} disabled={resolvingId === transfer.id}>
                      {t("materialTransferCancel", { ns: "stock" })}
                    </button>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
