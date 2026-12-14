import { useState } from "react";
import type { ChangeEvent, FormEvent } from "react";
import { FileText, MessageSquare } from "lucide-react";
import { useTranslation } from "react-i18next";
import { translateApiError } from "../api/apiError";
import { apiClient } from "../api/client";
import { useAuth } from "../context/AuthContext";
import { translateStatus } from "../i18n/statusLabel";
import { isTopManagerRole } from "../types/auth";
import type { InvoiceWithProject } from "../types/invoice";
import { inferDocumentMediaType } from "../utils/mediaType";
import { MediaLightbox } from "./MediaLightbox";
import type { LightboxMedia } from "./MediaLightbox";

function statusBadgeClassName(status: InvoiceWithProject["status"]): string {
  if (status === "APROBADA") {
    return "status-badge status-badge--success";
  }
  if (status === "DEVUELTA") {
    return "status-badge status-badge--warning";
  }
  return "status-badge";
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

interface InvoiceQueueItemProps {
  invoice: InvoiceWithProject;
  onReviewed: (invoice: InvoiceWithProject) => void;
}

/** Una factura dentro del listado centralizado de /invoices — link al PDF,
 * estado, y para Administrador/Gerente: aprobar/devolver (devolver exige un
 * comentario, no es un simple confirm() del navegador) y resubir la
 * correccion de una factura DEVUELTA — todo el ciclo de vida de una factura
 * vive en esta sola pantalla, no dividido con ProjectDetailPage. Supervisor
 * solo tiene lectura (ver el PDF), sin ninguno de estos botones. */
export function InvoiceQueueItem({ invoice, onReviewed }: InvoiceQueueItemProps) {
  const { t } = useTranslation(["invoices", "common"]);
  const { user } = useAuth();
  // Restriccion de dinero: Supervisor conserva solo lectura, nunca aprueba/
  // devuelve/resube una factura — mismo criterio que ya regia en
  // ProjectInvoicesSection antes de centralizar esto aca.
  const canManage = Boolean(user && isTopManagerRole(user.role));

  const [isApproving, setIsApproving] = useState(false);
  const [isReturnFormOpen, setIsReturnFormOpen] = useState(false);
  const [returnComment, setReturnComment] = useState("");
  const [isReturning, setIsReturning] = useState(false);
  const [reviewError, setReviewError] = useState<string | null>(null);

  const [isResubmitFormOpen, setIsResubmitFormOpen] = useState(false);
  const [resubmitFile, setResubmitFile] = useState<File | null>(null);
  const [isResubmitting, setIsResubmitting] = useState(false);
  const [resubmitError, setResubmitError] = useState<string | null>(null);

  const [isNoteFormOpen, setIsNoteFormOpen] = useState(false);
  const [noteDraft, setNoteDraft] = useState(invoice.note ?? "");
  const [isSavingNote, setIsSavingNote] = useState(false);
  const [noteError, setNoteError] = useState<string | null>(null);
  const [resubmitNote, setResubmitNote] = useState("");

  const [lightboxMedia, setLightboxMedia] = useState<LightboxMedia | null>(null);

  async function handleApprove() {
    setReviewError(null);
    setIsApproving(true);
    try {
      const response = await apiClient.patch<{ invoice: InvoiceWithProject }>(`/invoices/${invoice.id}/approve`);
      onReviewed({ ...response.data.invoice, project: invoice.project });
    } catch (error) {
      setReviewError(translateApiError(t, error));
    } finally {
      setIsApproving(false);
    }
  }

  async function handleReturn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setReviewError(null);
    setIsReturning(true);
    try {
      const response = await apiClient.patch<{ invoice: InvoiceWithProject }>(`/invoices/${invoice.id}/return`, {
        comment: returnComment,
      });
      setReturnComment("");
      setIsReturnFormOpen(false);
      onReviewed({ ...response.data.invoice, project: invoice.project });
    } catch (error) {
      setReviewError(translateApiError(t, error));
    } finally {
      setIsReturning(false);
    }
  }

  async function handleSaveNote(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNoteError(null);
    setIsSavingNote(true);
    try {
      const response = await apiClient.patch<{ invoice: InvoiceWithProject }>(`/invoices/${invoice.id}/note`, {
        note: noteDraft,
      });
      setIsNoteFormOpen(false);
      onReviewed({ ...response.data.invoice, project: invoice.project });
    } catch (error) {
      setNoteError(translateApiError(t, error));
    } finally {
      setIsSavingNote(false);
    }
  }

  async function handleResubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!resubmitFile) {
      setResubmitError(t("errors.api.FILE_REQUIRED", { ns: "common" }));
      return;
    }
    setResubmitError(null);
    setIsResubmitting(true);
    try {
      const formData = new FormData();
      formData.append("file", resubmitFile);
      if (resubmitNote.trim()) {
        formData.append("note", resubmitNote.trim());
      }
      const response = await apiClient.patch<{ invoice: InvoiceWithProject }>(`/invoices/${invoice.id}/resubmit`, formData);
      setResubmitFile(null);
      setResubmitNote("");
      setIsResubmitFormOpen(false);
      onReviewed({ ...response.data.invoice, project: invoice.project });
    } catch (error) {
      setResubmitError(translateApiError(t, error));
    } finally {
      setIsResubmitting(false);
    }
  }

  return (
    <li className="card">
      <div className="card-header">
        <span className="card-title">{invoice.project.name}</span>
        <span className={statusBadgeClassName(invoice.status)}>
          {translateStatus(t, "invoices", "status", invoice.status)}
        </span>
      </div>
      <span className="card-meta">
        {t("uploadedBy", { ns: "invoices" })}: {invoice.uploadedBy.name} ·{" "}
        {t("uploadedOn", { ns: "invoices", date: formatDate(invoice.createdAt) })}
      </span>
      <button
        type="button"
        className="invoice-view-button"
        onClick={() =>
          setLightboxMedia({
            url: invoice.fileUrl,
            mediaType: inferDocumentMediaType(invoice),
            alt: t("viewButton", { ns: "invoices" }),
          })
        }
      >
        <FileText size={18} aria-hidden="true" />
        <span>{t("viewButton", { ns: "invoices" })}</span>
      </button>

      {invoice.note && !isNoteFormOpen && (
        <p className="invoice-note">
          <MessageSquare size={16} aria-hidden="true" />
          <span>{invoice.note}</span>
        </p>
      )}

      {canManage && !isNoteFormOpen && (
        <button
          type="button"
          className="invoice-note-button"
          onClick={() => {
            setNoteDraft(invoice.note ?? "");
            setIsNoteFormOpen(true);
          }}
        >
          {invoice.note ? t("editNote", { ns: "invoices" }) : t("addNote", { ns: "invoices" })}
        </button>
      )}

      {isNoteFormOpen && (
        <form className="inline-form" onSubmit={(event) => void handleSaveNote(event)}>
          <label>
            {t("noteLabel", { ns: "invoices" })}
            <textarea
              value={noteDraft}
              onChange={(event) => setNoteDraft(event.target.value)}
              maxLength={1000}
              rows={3}
              placeholder={t("notePlaceholder", { ns: "invoices" })}
              autoFocus
            />
          </label>
          {noteError && (
            <p className="form-error" role="alert">
              {noteError}
            </p>
          )}
          <div className="form-actions">
            <button type="submit" disabled={isSavingNote}>
              {t("actions.save", { ns: "common" })}
            </button>
            <button type="button" onClick={() => setIsNoteFormOpen(false)}>
              {t("actions.cancel", { ns: "common" })}
            </button>
          </div>
        </form>
      )}

      {invoice.status === "PENDIENTE_REVISION" && canManage && (
        <>
          <div className="form-actions">
            <button type="button" className="button-primary" onClick={() => void handleApprove()} disabled={isApproving}>
              {t("approveButton", { ns: "invoices" })}
            </button>
            <button type="button" onClick={() => setIsReturnFormOpen((open) => !open)}>
              {t("returnButton", { ns: "invoices" })}
            </button>
          </div>

          {reviewError && (
            <p className="form-error" role="alert">
              {reviewError}
            </p>
          )}

          {isReturnFormOpen && (
            <form className="inline-form" onSubmit={(event) => void handleReturn(event)}>
              <h2>{t("returnFormTitle", { ns: "invoices" })}</h2>
              <label>
                {t("returnCommentLabel", { ns: "invoices" })}
                <textarea
                  value={returnComment}
                  onChange={(event) => setReturnComment(event.target.value)}
                  maxLength={500}
                  required
                  minLength={1}
                />
              </label>
              <div className="form-actions">
                <button type="submit" disabled={isReturning}>
                  {t("confirmReturn", { ns: "invoices" })}
                </button>
                <button type="button" onClick={() => setIsReturnFormOpen(false)}>
                  {t("actions.cancel", { ns: "common" })}
                </button>
              </div>
            </form>
          )}
        </>
      )}

      {invoice.status !== "PENDIENTE_REVISION" && (
        <span className="card-meta">
          {t("reviewedBy", { ns: "invoices" })}: {invoice.reviewedBy?.name ?? "—"}
          {invoice.reviewComment ? ` · ${invoice.reviewComment}` : ""}
        </span>
      )}

      {invoice.status === "DEVUELTA" && canManage && (
        <>
          <div className="card-actions">
            <button type="button" onClick={() => setIsResubmitFormOpen((open) => !open)}>
              {t("resubmitButton", { ns: "invoices" })}
            </button>
          </div>

          {isResubmitFormOpen && (
            <form className="inline-form" onSubmit={(event) => void handleResubmit(event)}>
              <h2>{t("resubmitFormTitle", { ns: "invoices" })}</h2>
              <label>
                {t("fileLabel", { ns: "invoices" })}
                <input
                  type="file"
                  accept="application/pdf"
                  onChange={(event: ChangeEvent<HTMLInputElement>) => setResubmitFile(event.target.files?.[0] ?? null)}
                  required
                />
              </label>
              <label>
                {t("resubmitNoteLabel", { ns: "invoices" })}
                <textarea
                  value={resubmitNote}
                  onChange={(event) => setResubmitNote(event.target.value)}
                  maxLength={1000}
                  rows={2}
                />
              </label>
              {resubmitError && (
                <p className="form-error" role="alert">
                  {resubmitError}
                </p>
              )}
              <div className="form-actions">
                <button type="submit" disabled={isResubmitting}>
                  {isResubmitting ? t("uploadSubmitting", { ns: "invoices" }) : t("uploadSubmit", { ns: "invoices" })}
                </button>
                <button type="button" onClick={() => setIsResubmitFormOpen(false)}>
                  {t("actions.cancel", { ns: "common" })}
                </button>
              </div>
            </form>
          )}
        </>
      )}

      <MediaLightbox media={lightboxMedia} onClose={() => setLightboxMedia(null)} />
    </li>
  );
}
