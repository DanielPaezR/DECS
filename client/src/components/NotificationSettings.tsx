import { useState } from "react";
import { useTranslation } from "react-i18next";
import { translateApiError } from "../api/apiError";
import { apiClient } from "../api/client";
import {
  getPushStatus,
  subscribeToPushIfPossible,
} from "../utils/pushSubscription";
import type { PushStatus } from "../utils/pushSubscription";

/** Perfil: estado de las notificaciones en ESTE dispositivo, para activarlas
 * si se dijo "Ahora no" y para mandarse una de prueba y ver si llega. */
export function NotificationSettings() {
  const { t } = useTranslation("common");
  const [status, setStatus] = useState<PushStatus>(() => getPushStatus());
  const [isBusy, setIsBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleEnable() {
    setIsBusy(true);
    setResult(null);
    await subscribeToPushIfPossible({ askPermission: true });
    setStatus(getPushStatus());
    setIsBusy(false);
  }

  async function handleTest() {
    setIsBusy(true);
    setResult(null);
    setError(null);
    try {
      // Vuelve a registrar este dispositivo por si el registro se perdio.
      const registered = await subscribeToPushIfPossible();
      const response = await apiClient.post<{ devices: number }>("/push/test");
      if (!registered || response.data.devices === 0) {
        setError(t("notifications.notRegistered"));
      } else {
        setResult(
          t("notifications.testSent", { count: response.data.devices }),
        );
      }
    } catch (caught) {
      setError(translateApiError(t, caught));
    } finally {
      setIsBusy(false);
    }
  }

  return (
    <section>
      <h2 className="section-label">{t("notifications.section")}</h2>
      <div className="card notification-settings">
        <p>
          {status === "granted" && t("notifications.statusOn")}
          {status === "default" && t("notifications.statusOff")}
          {status === "denied" && t("notifications.blocked")}
          {status === "unsupported" && t("notifications.unsupported")}
        </p>
        {(status === "default" || status === "granted") && (
          <div className="form-actions">
            {status === "default" && (
              <button
                type="button"
                disabled={isBusy}
                onClick={() => void handleEnable()}
              >
                {t("notifications.enable")}
              </button>
            )}
            {status === "granted" && (
              <button
                type="button"
                disabled={isBusy}
                onClick={() => void handleTest()}
              >
                {isBusy ? t("notifications.testing") : t("notifications.test")}
              </button>
            )}
          </div>
        )}
        {result && <p className="form-success">{result}</p>}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
      </div>
    </section>
  );
}
