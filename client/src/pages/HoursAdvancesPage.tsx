import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Navigate } from "react-router-dom";
import { translateApiError } from "../api/apiError";
import { apiClient } from "../api/client";
import { PageHeader } from "../components/PageHeader";
import { useAuth } from "../context/AuthContext";
import type { AdvanceRequest, MySalaryAdjustment } from "../types/advance";
import { formatCurrency } from "../utils/formatCurrency";

/** Pestaña "Adelantos" del trabajador: pedir un adelanto de sueldo y ver lo
 * que se le va a restar a fin de mes (adelantos ya aprobados y descuentos o
 * deudas que cargo el administrador, ej. una compra de queso). */
export function HoursAdvancesPage() {
  const { t } = useTranslation(["hours", "common"]);
  const { user } = useAuth();

  const [requests, setRequests] = useState<AdvanceRequest[] | null>(null);
  const [adjustments, setAdjustments] = useState<MySalaryAdjustment[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  async function load() {
    try {
      const response = await apiClient.get<{ requests: AdvanceRequest[]; adjustments: MySalaryAdjustment[] }>(
        "/advances/mine",
      );
      setRequests(response.data.requests);
      setAdjustments(response.data.adjustments);
    } catch (error) {
      setLoadError(translateApiError(t, error));
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitError(null);
    setSent(false);
    setIsSubmitting(true);
    try {
      await apiClient.post("/advances", { amount: Number(amount), note: note || undefined });
      setAmount("");
      setNote("");
      setSent(true);
      await load();
    } catch (error) {
      setSubmitError(translateApiError(t, error));
    } finally {
      setIsSubmitting(false);
    }
  }

  if (!user) {
    return null;
  }

  if (user.role === "GERENTE" || user.role === "ADMINISTRADOR") {
    return <Navigate to="/" replace />;
  }

  const hasPending = requests?.some((request) => request.status === "PENDIENTE") ?? false;

  return (
    <div className="hours-advances-page">
      <PageHeader title={t("advances.title", { ns: "hours" })} />

      {loadError && (
        <p className="form-error" role="alert">
          {loadError}
        </p>
      )}

      <section>
        <h2 className="section-label">{t("advances.formTitle", { ns: "hours" })}</h2>
        <form className="inline-form" onSubmit={(event) => void handleSubmit(event)}>
          <label>
            {t("advances.amountLabel", { ns: "hours" })}
            <input
              type="number"
              inputMode="decimal"
              min="0.01"
              step="0.01"
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
              required
            />
          </label>
          <label>
            {t("advances.noteLabel", { ns: "hours" })}
            <input value={note} onChange={(event) => setNote(event.target.value)} maxLength={300} />
          </label>
          {submitError && (
            <p className="form-error" role="alert">
              {submitError}
            </p>
          )}
          {sent && <p className="form-hint">{t("advances.sent", { ns: "hours" })}</p>}
          <div className="form-actions">
            <button type="submit" disabled={isSubmitting || hasPending}>
              {isSubmitting ? t("advances.submitting", { ns: "hours" }) : t("advances.submit", { ns: "hours" })}
            </button>
          </div>
        </form>
      </section>

      <section>
        <h2 className="section-label">{t("advances.requestsTitle", { ns: "hours" })}</h2>
        {requests && requests.length === 0 && <p>{t("advances.requestsEmpty", { ns: "hours" })}</p>}
        {requests && requests.length > 0 && (
          <ul className="card-list">
            {requests.map((request) => (
              <li key={request.id} className="card">
                <div className="card-header">
                  <span className="card-title">{formatCurrency(request.amount)}</span>
                  <span className="status-badge">{t(`advances.status.${request.status}`, { ns: "hours" })}</span>
                </div>
                <span className="card-meta">{new Date(request.requestedAt).toLocaleDateString()}</span>
                {request.note && <p className="card-description">{request.note}</p>}
                {request.resolutionNote && (
                  <p className="card-description">{t("advances.resolutionNote", { ns: "hours", note: request.resolutionNote })}</p>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section>
        <h2 className="section-label">{t("advances.adjustmentsTitle", { ns: "hours" })}</h2>
        <p className="form-hint">{t("advances.adjustmentsHint", { ns: "hours" })}</p>
        {adjustments && adjustments.length === 0 && <p>{t("advances.adjustmentsEmpty", { ns: "hours" })}</p>}
        {adjustments && adjustments.length > 0 && (
          <ul className="card-list">
            {adjustments.map((adjustment) => (
              <li key={adjustment.id} className="card">
                <div className="card-header">
                  <span className="card-title">{adjustment.reason}</span>
                  <span className="status-badge">
                    {t(`advances.type.${adjustment.type}`, { ns: "hours" })} — {formatCurrency(adjustment.amount)}
                  </span>
                </div>
                <span className="card-meta">{new Date(adjustment.effectiveDate).toLocaleDateString()}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
