import { useTranslation } from "react-i18next";
import { translateErrorCode } from "../api/apiError";
import { useOutbox } from "../hooks/useOutbox";
import { useServerReachable } from "../offline/connectivity";
import { discardOutboxItem, retryOutboxItem } from "../offline/outbox";

interface OfflineBannerProps {
  userId: string;
}

/** Aviso cuando no hay conexion con el servidor y lista de lo que quedo
 * guardado en el celular esperando enviarse. Tambien es donde se reintenta o
 * descarta lo que el servidor rechazo. */
export function OfflineBanner({ userId }: OfflineBannerProps) {
  const { t } = useTranslation("common");
  const reachable = useServerReachable();
  const { items } = useOutbox(userId);

  if (reachable && items.length === 0) {
    return null;
  }

  return (
    <div className={`offline-banner${reachable ? "" : " offline-banner--down"}`} role="status">
      {!reachable && <p className="offline-banner__title">{t("offline.down")}</p>}
      {items.length > 0 && (
        <>
          <p className="offline-banner__title">{t("offline.pending", { count: items.length })}</p>
          <ul className="offline-banner__list">
            {items.map((item) => (
              <li key={item.id}>
                <span>
                  {item.label} · {new Date(item.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                </span>
                {item.status === "sending" && <span className="offline-banner__state">{t("offline.sending")}</span>}
                {item.status === "failed" && (
                  <span className="offline-banner__failed">
                    {translateErrorCode(t, item.lastErrorCode)}{" "}
                    <button type="button" onClick={() => void retryOutboxItem(item.id, userId)}>
                      {t("offline.retry")}
                    </button>{" "}
                    <button type="button" className="danger-button" onClick={() => void discardOutboxItem(item.id)}>
                      {t("offline.discard")}
                    </button>
                  </span>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
