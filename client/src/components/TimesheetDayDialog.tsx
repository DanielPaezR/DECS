import { useState } from "react";
import type { FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { X } from "lucide-react";
import { translateApiError } from "../api/apiError";
import { apiClient } from "../api/client";
import { mapsUrlForCoordinates } from "../utils/mapsUrl";
import { PUNCH_TYPES } from "../types/timeEntry";
import type { PunchType, TimeEntry } from "../types/timeEntry";
import { useAuth } from "../context/AuthContext";
import { isTopManagerRole } from "../types/auth";
import { ConfirmDialog } from "./ConfirmDialog";
import { KebabMenu } from "./KebabMenu";
import { MediaLightbox } from "./MediaLightbox";
import type { LightboxMedia } from "./MediaLightbox";
import { MediaThumb } from "./MediaThumb";

interface TimesheetDayDialogProps {
  userId: string;
  userName: string;
  /** YYYY-MM-DD (dia calendario de Aruba). */
  date: string;
  entries: TimeEntry[];
  onClose: () => void;
  /** Despues de editar/agregar: el padre recarga la hoja y este dialogo se actualiza solo. */
  onChanged: () => Promise<void>;
}

// Todo en hora de Aruba (fija en UTC-4, sin horario de verano), no la zona
// del navegador: la hoja de horas y la nomina cuentan por dia de Aruba, asi
// que quien edita desde otra zona horaria no debe ver ni cargar horas
// desfasadas.
const ARUBA_UTC_OFFSET = "-04:00";

/** Valor para <input type="datetime-local"> expresado en hora de Aruba. */
function toArubaDateTimeLocalValue(iso: string): string {
  return new Date(new Date(iso).getTime() - 4 * 60 * 60 * 1000).toISOString().slice(0, 16);
}

function arubaToIso(localValue: string): string {
  // localValue: "YYYY-MM-DDTHH:mm" (datetime-local) o con segundos.
  const withSeconds = localValue.length === 16 ? `${localValue}:00` : localValue;
  return new Date(`${withSeconds}${ARUBA_UTC_OFFSET}`).toISOString();
}

function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", timeZone: "America/Aruba" });
}

/** Detalle de un trabajador en un dia de la hoja de horas: sus marcaciones,
 * corregir la hora de una (con motivo obligatorio, queda quien la cambio y la
 * hora original) y agregar una que falto. */
export function TimesheetDayDialog({ userId, userName, date, entries, onClose, onChanged }: TimesheetDayDialogProps) {
  const { t } = useTranslation(["hours", "common", "teamMap"]);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTime, setEditTime] = useState("");
  const [editReason, setEditReason] = useState("");
  const [addType, setAddType] = useState<PunchType>("ENTRADA");
  const [addTime, setAddTime] = useState("08:00");
  const [addReason, setAddReason] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lightboxMedia, setLightboxMedia] = useState<LightboxMedia | null>(null);
  const [entryToDelete, setEntryToDelete] = useState<TimeEntry | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const { user } = useAuth();
  // Borrar: solo Administrador/Gerente (igual que el servidor).
  const canDelete = Boolean(user && isTopManagerRole(user.role));

  const sorted = [...entries].sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());

  function startEditing(entry: TimeEntry) {
    setEditingId(entry.id);
    setEditTime(toArubaDateTimeLocalValue(entry.timestamp));
    setEditReason("");
    setError(null);
  }

  async function run(action: () => Promise<unknown>): Promise<boolean> {
    setError(null);
    setIsSaving(true);
    try {
      await action();
      await onChanged();
      return true;
    } catch (actionError) {
      setError(translateApiError(t, actionError));
      return false;
    } finally {
      setIsSaving(false);
    }
  }

  async function handleEditSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editingId) {
      return;
    }
    const ok = await run(() =>
      apiClient.patch(`/time-entries/${editingId}`, {
        timestamp: arubaToIso(editTime),
        editReason: editReason.trim(),
      }),
    );
    if (ok) {
      setEditingId(null);
    }
  }

  async function handleDelete() {
    if (!entryToDelete) {
      return;
    }
    setDeleteError(null);
    setIsDeleting(true);
    try {
      await apiClient.delete(`/time-entries/${entryToDelete.id}`);
      if (editingId === entryToDelete.id) {
        setEditingId(null);
      }
      setEntryToDelete(null);
      await onChanged();
    } catch (deleteFailure) {
      setDeleteError(translateApiError(t, deleteFailure));
    } finally {
      setIsDeleting(false);
    }
  }

  async function handleAddSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const ok = await run(() =>
      apiClient.post("/time-entries/manual", {
        userId,
        type: addType,
        timestamp: arubaToIso(`${date}T${addTime}`),
        reason: addReason.trim(),
      }),
    );
    if (ok) {
      setAddReason("");
    }
  }

  return (
    <div className="modal-overlay" role="presentation" onClick={onClose}>
      <div
        className="modal-panel timesheet-dialog"
        role="dialog"
        aria-modal="true"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="camera-modal__header">
          <h2>{t("day.title", { ns: "hours", name: userName, date })}</h2>
          <button type="button" onClick={onClose} aria-label={t("day.close", { ns: "hours" })}>
            <X size={20} aria-hidden="true" />
          </button>
        </div>

        {sorted.length === 0 && <p>{t("day.empty", { ns: "hours" })}</p>}

        <ul className="card-list">
          {sorted.map((entry) => (
            <li key={entry.id} className="card">
              <div className="card-header">
                <span className="card-title">
                  {t(`punchType.${entry.type}`, { ns: "hours" })} — {formatTime(entry.timestamp)}
                </span>
                {editingId !== entry.id && (
                  <KebabMenu
                    label={t("day.menuLabel", { ns: "hours" })}
                    items={[
                      { key: "edit", label: t("day.edit", { ns: "hours" }), onSelect: () => startEditing(entry) },
                      ...(canDelete
                        ? [
                            {
                              key: "delete",
                              label: t("day.delete", { ns: "hours" }),
                              danger: true,
                              onSelect: () => {
                                setDeleteError(null);
                                setEntryToDelete(entry);
                              },
                            },
                          ]
                        : []),
                    ]}
                  />
                )}
              </div>

              {entry.photoUrl && (
                <MediaThumb
                  url={entry.photoUrl}
                  alt={userName}
                  className="hours-team-photo"
                  onClick={() => setLightboxMedia({ url: entry.photoUrl as string, alt: userName })}
                />
              )}
              {entry.latitude !== null && entry.longitude !== null && (
                <a href={mapsUrlForCoordinates(entry.latitude, entry.longitude)} target="_blank" rel="noreferrer">
                  {t("locationHistory.viewOnMaps", { ns: "teamMap" })}
                </a>
              )}

              {entry.editedBy && entry.editReason && (
                <p className="card-description">
                  {t("day.editedInfo", { ns: "hours", name: entry.editedBy.name, reason: entry.editReason })}
                </p>
              )}
              {entry.originalTimestamp && (
                <span className="card-meta">
                  {t("day.originalTime", { ns: "hours", time: formatTime(entry.originalTimestamp) })}
                </span>
              )}

              {editingId === entry.id && (
                <form className="inline-form" onSubmit={(event) => void handleEditSubmit(event)}>
                  <label>
                    {t("day.timeLabel", { ns: "hours" })}
                    <input
                      type="datetime-local"
                      value={editTime}
                      onChange={(event) => setEditTime(event.target.value)}
                      required
                    />
                  </label>
                  <label>
                    {t("day.reasonLabel", { ns: "hours" })}
                    <input value={editReason} onChange={(event) => setEditReason(event.target.value)} required minLength={1} />
                  </label>
                  <div className="form-actions">
                    <button type="submit" disabled={isSaving}>
                      {isSaving ? t("day.saving", { ns: "hours" }) : t("day.save", { ns: "hours" })}
                    </button>
                    <button type="button" onClick={() => setEditingId(null)}>
                      {t("day.cancel", { ns: "hours" })}
                    </button>
                  </div>
                </form>
              )}
            </li>
          ))}
        </ul>

        <form className="inline-form" onSubmit={(event) => void handleAddSubmit(event)}>
          <h3>{t("day.addTitle", { ns: "hours" })}</h3>
          <label>
            {t("day.typeLabel", { ns: "hours" })}
            <select value={addType} onChange={(event) => setAddType(event.target.value as PunchType)}>
              {PUNCH_TYPES.map((type) => (
                <option key={type} value={type}>
                  {t(`punchType.${type}`, { ns: "hours" })}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t("day.timeLabel", { ns: "hours" })}
            <input type="time" value={addTime} onChange={(event) => setAddTime(event.target.value)} required />
          </label>
          <label>
            {t("day.reasonLabel", { ns: "hours" })}
            <input value={addReason} onChange={(event) => setAddReason(event.target.value)} required minLength={1} />
          </label>
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          <div className="form-actions">
            <button type="submit" disabled={isSaving}>
              {isSaving ? t("day.adding", { ns: "hours" }) : t("day.add", { ns: "hours" })}
            </button>
          </div>
        </form>

        <MediaLightbox media={lightboxMedia} onClose={() => setLightboxMedia(null)} />
        {entryToDelete && (
          <ConfirmDialog
            title={t("day.deleteTitle", { ns: "hours" })}
            message={t("day.deleteMessage", {
              ns: "hours",
              type: t(`punchType.${entryToDelete.type}`, { ns: "hours" }),
              time: formatTime(entryToDelete.timestamp),
            })}
            confirmLabel={t("day.delete", { ns: "hours" })}
            isConfirming={isDeleting}
            error={deleteError}
            onConfirm={() => void handleDelete()}
            onCancel={() => setEntryToDelete(null)}
          />
        )}
      </div>
    </div>
  );
}
