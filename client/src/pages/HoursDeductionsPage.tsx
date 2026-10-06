import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Navigate } from "react-router-dom";
import { translateApiError } from "../api/apiError";
import { apiClient } from "../api/client";
import { PageHeader } from "../components/PageHeader";
import { useAuth } from "../context/AuthContext";
import { isTopManagerRole } from "../types/auth";
import type { CompanySettings } from "../types/settings";

interface RatesForm {
  pension: string;
  aov: string;
  azv: string;
}

function toForm(settings: CompanySettings): RatesForm {
  return {
    pension: String(Number(settings.pensionRatePct)),
    aov: String(Number(settings.aovRatePct)),
    azv: String(Number(settings.azvRatePct)),
  };
}

/** Tasas (%) de Pension/AOV/AZV que se descuentan del sueldo bruto en cada
 * liquidacion y en el Excel de horas y pago. */
export function HoursDeductionsPage() {
  const { t } = useTranslation(["hours", "common"]);
  const { user } = useAuth();

  const [form, setForm] = useState<RatesForm | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    apiClient
      .get<{ settings: CompanySettings }>("/settings")
      .then((response) => setForm(toForm(response.data.settings)))
      .catch((error) => setLoadError(translateApiError(t, error)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!form) {
      return;
    }
    setSaveError(null);
    setSaved(false);
    setIsSaving(true);
    try {
      const response = await apiClient.patch<{ settings: CompanySettings }>("/settings", {
        pensionRatePct: Number(form.pension),
        aovRatePct: Number(form.aov),
        azvRatePct: Number(form.azv),
      });
      setForm(toForm(response.data.settings));
      setSaved(true);
    } catch (error) {
      setSaveError(translateApiError(t, error));
    } finally {
      setIsSaving(false);
    }
  }

  function rateField(key: keyof RatesForm, labelKey: string) {
    return (
      <label>
        {t(labelKey, { ns: "hours" })}
        <input
          type="number"
          inputMode="decimal"
          min={0}
          max={100}
          step="0.01"
          value={form?.[key] ?? ""}
          onChange={(event) => {
            setSaved(false);
            setForm((current) => (current ? { ...current, [key]: event.target.value } : current));
          }}
          required
        />
      </label>
    );
  }

  if (!user) {
    return null;
  }

  if (!isTopManagerRole(user.role)) {
    return <Navigate to="/" replace />;
  }

  return (
    <div className="hours-deductions-page">
      <PageHeader title={t("deductions.title", { ns: "hours" })} />
      <p className="form-hint">{t("deductions.intro", { ns: "hours" })}</p>

      {loadError && (
        <p className="form-error" role="alert">
          {loadError}
        </p>
      )}
      {!loadError && !form && <p className="page-loading">{t("loading", { ns: "common" })}</p>}

      {form && (
        <form className="inline-form" onSubmit={(event) => void handleSubmit(event)}>
          {rateField("pension", "deductions.pension")}
          {rateField("aov", "deductions.aov")}
          {rateField("azv", "deductions.azv")}
          <p className="form-hint">{t("deductions.note", { ns: "hours" })}</p>
          {saveError && (
            <p className="form-error" role="alert">
              {saveError}
            </p>
          )}
          {saved && <p className="form-hint">{t("deductions.saved", { ns: "hours" })}</p>}
          <div className="form-actions">
            <button type="submit" disabled={isSaving}>
              {isSaving ? t("deductions.saving", { ns: "hours" }) : t("deductions.save", { ns: "hours" })}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
