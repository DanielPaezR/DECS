import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Camera, Clock } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import type { ShiftPunch } from "../hooks/useShiftPunch";
import { CameraCaptureModal } from "./CameraCaptureModal";

function formatMinutes(total: number): string {
  const hours = Math.floor(total / 60);
  const minutes = total % 60;
  if (hours === 0) {
    return `${minutes} min`;
  }
  return minutes === 0 ? `${hours} h` : `${hours} h ${minutes} min`;
}

interface ShiftPunchCardProps {
  punch: ShiftPunch;
}

/** Saludo + tarjeta de accion (marcar ENTRADA/ALMUERZO/SALIDA, con
 * cronometro y estado de horario) — compartida entre MyHoursPage (arriba de
 * las tarjetas de horas semana/mes) y la pantalla "Hoy" (arriba de las
 * actividades del dia). El estado en si vive en useShiftPunch, este
 * componente solo presenta. */
export function ShiftPunchCard({ punch }: ShiftPunchCardProps) {
  const { t } = useTranslation(["hours", "common"]);
  const { user } = useAuth();
  const {
    status,
    loadError,
    isPunching,
    punchError,
    shiftState,
    elapsedLabel,
    withinSchedule,
    breakInfo,
    nextMove,
    entradaPhotoInputRef,
    handleEntradaButtonClick,
    handleSalidaButtonClick,
    handleEntradaPhotoSelected,
    isCameraOpen,
    photoPunchType,
    handleCameraCaptured,
    closeCamera,
    handleCameraFallbackToFile,
    handlePunch,
  } = punch;

  const greeting = useMemo(() => {
    const hour = new Date().getHours();
    if (hour < 12) {
      return t("greeting.morning", { ns: "hours" });
    }
    if (hour < 19) {
      return t("greeting.afternoon", { ns: "hours" });
    }
    return t("greeting.evening", { ns: "hours" });
  }, [t]);

  if (status === undefined) {
    return <p className="page-loading">{t("loading", { ns: "common" })}</p>;
  }

  if (status === null) {
    return loadError ? (
      <p className="form-error" role="alert">
        {loadError}
      </p>
    ) : null;
  }

  return (
    <>
      {user && (
        <p className="hours-greeting">
          {greeting}, {user.name.split(" ")[0]}
        </p>
      )}

      <div className="hours-action-card">
        {elapsedLabel && (
          <div className="hours-timer">
            <span className="hours-timer__value">{elapsedLabel}</span>
            <span className="hours-timer__label">{t("timer.workingSince", { ns: "hours" })}</span>
          </div>
        )}

        {breakInfo && (
          <div className={breakInfo.isOverdue ? "break-timer break-timer--overdue" : "break-timer"} role="timer">
            <span className="break-timer__label">{t("break.elapsed", { ns: "hours" })}</span>
            <span className="break-timer__value">{breakInfo.elapsedLabel}</span>
            <span className="break-timer__return">
              {t("break.returnAt", { ns: "hours", time: breakInfo.returnAtLabel })}
            </span>
            <span className="break-timer__remaining">
              {breakInfo.isOverdue
                ? t("break.overdue", { ns: "hours", time: breakInfo.remainingLabel })
                : t("break.remaining", { ns: "hours", time: breakInfo.remainingLabel })}
            </span>
            <span className="break-timer__allowed">
              {t("break.allowed", { ns: "hours", count: breakInfo.allowedMinutes })}
            </span>
          </div>
        )}

        {nextMove && (
          <div className="next-move">
            <Clock size={18} aria-hidden="true" />
            <div>
              <span className="next-move__label">{t(`nextMove.${nextMove.kind}`, { ns: "hours" })}</span>
              <strong className="next-move__time">{nextMove.timeLabel}</strong>
              {nextMove.minutesUntil !== null && (
                <span className={nextMove.minutesUntil < 0 ? "next-move__when next-move__when--late" : "next-move__when"}>
                  {nextMove.minutesUntil >= 0
                    ? t("nextMove.in", { ns: "hours", time: formatMinutes(nextMove.minutesUntil) })
                    : t("nextMove.ago", { ns: "hours", time: formatMinutes(-nextMove.minutesUntil) })}
                </span>
              )}
            </div>
          </div>
        )}

        {withinSchedule !== null && (
          <span className={withinSchedule ? "status-badge status-badge--success" : "status-badge status-badge--danger"}>
            {withinSchedule ? t("schedule.within", { ns: "hours" }) : t("schedule.outside", { ns: "hours" })}
          </span>
        )}

        {/* Respaldo si no hay camara dentro de la app: capture="user" pide la frontal
            (no la galeria) -- foto tomada en el momento, no una vieja, para
            que sirva como control anti-fraude. Sirve para ENTRADA y SALIDA. */}
        <input
          ref={entradaPhotoInputRef}
          type="file"
          accept="image/*"
          capture="user"
          hidden
          onChange={(event) => void handleEntradaPhotoSelected(event)}
        />

        <div className="hours-action-buttons">
          {shiftState === "idle" && (
            <>
              <button
                type="button"
                className="punch-button punch-button--in"
                onClick={handleEntradaButtonClick}
                disabled={isPunching !== null}
              >
                <Camera size={18} aria-hidden="true" className="punch-button__icon" />
                {isPunching === "ENTRADA" ? t("punch.submitting", { ns: "hours" }) : t("actions.startShift", { ns: "hours" })}
              </button>
            </>
          )}

          {shiftState === "working" && (
            <>
              <button
                type="button"
                className="punch-button punch-button--lunch"
                onClick={() => void handlePunch("ALMUERZO_INICIO")}
                disabled={isPunching !== null}
              >
                {isPunching === "ALMUERZO_INICIO" ? t("punch.submitting", { ns: "hours" }) : t("actions.startBreak", { ns: "hours" })}
              </button>
              <button
                type="button"
                className="punch-button punch-button--out"
                onClick={handleSalidaButtonClick}
                disabled={isPunching !== null}
              >
                <Camera size={18} aria-hidden="true" className="punch-button__icon" />
                {isPunching === "SALIDA" ? t("punch.submitting", { ns: "hours" }) : t("actions.endShift", { ns: "hours" })}
              </button>
            </>
          )}

          {shiftState === "onBreak" && (
            <button
              type="button"
              className="punch-button punch-button--in"
              onClick={() => void handlePunch("ALMUERZO_FIN")}
              disabled={isPunching !== null}
            >
              {isPunching === "ALMUERZO_FIN" ? t("punch.submitting", { ns: "hours" }) : t("actions.endBreak", { ns: "hours" })}
            </button>
          )}
        </div>

        {punchError && (
          <p className="form-error" role="alert">
            {punchError}
          </p>
        )}
      </div>

      {isCameraOpen && (
        <CameraCaptureModal
          onCapture={handleCameraCaptured}
          onCancel={closeCamera}
          onUseFile={handleCameraFallbackToFile}
          title={photoPunchType === "SALIDA" ? t("camera.titleOut", { ns: "hours" }) : undefined}
        />
      )}
    </>
  );
}
