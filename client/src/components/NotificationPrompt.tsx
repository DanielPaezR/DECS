import { useState } from "react";
import { useTranslation } from "react-i18next";
import { getPushStatus, subscribeToPushIfPossible } from "../utils/pushSubscription";
import type { PushStatus } from "../utils/pushSubscription";

/** Aviso para activar las notificaciones del telefono/computador. El permiso
 * se pide con un toque del usuario (los navegadores, sobre todo en el celular,
 * ignoran el pedido automatico al iniciar sesion), y si lo bloqueo explica
 * como volver a activarlo. Desaparece solo cuando ya estan activas. */
export function NotificationPrompt() {
  const { t } = useTranslation("common");
  const [status, setStatus] = useState<PushStatus>(() => getPushStatus());
  const [isDismissed, setIsDismissed] = useState(false);

  if (status === "unsupported" || status === "granted" || isDismissed) {
    return null;
  }

  async function handleEnable() {
    await subscribeToPushIfPossible({ askPermission: true });
    setStatus(getPushStatus());
  }

  return (
    <div className="notification-prompt" role="status">
      <p>{status === "denied" ? t("notifications.blocked") : t("notifications.enablePrompt")}</p>
      <div className="notification-prompt__actions">
        {status === "default" && (
          <button type="button" onClick={() => void handleEnable()}>
            {t("notifications.enable")}
          </button>
        )}
        <button type="button" className="notification-prompt__dismiss" onClick={() => setIsDismissed(true)}>
          {t("notifications.dismiss")}
        </button>
      </div>
    </div>
  );
}
