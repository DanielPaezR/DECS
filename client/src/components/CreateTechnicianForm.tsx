import { useState } from "react";
import type { FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { translateApiError } from "../api/apiError";
import { apiClient } from "../api/client";
import { IconPicker } from "./IconPicker";

interface CreateTechnicianFormProps {
  onCreated: () => void;
  onClose: () => void;
}

// Sin caracteres que se confunden al leerlos (0/O, 1/l/I).
const PASSWORD_ALPHABET = "abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function generatePassword(): string {
  const values = new Uint32Array(12);
  crypto.getRandomValues(values);
  return Array.from(values, (value) => PASSWORD_ALPHABET[value % PASSWORD_ALPHABET.length]).join("");
}

/** Alta de un tecnico nuevo (cuenta de Trabajador de campo). Solo la ven el
 * Administrador y el Gerente. La contraseña inicial se muestra al terminar,
 * una vez, para que se la den al tecnico (la cambia luego en su Perfil). */
export function CreateTechnicianForm({ onCreated, onClose }: CreateTechnicianFormProps) {
  const { t } = useTranslation(["stock", "common"]);

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [phone, setPhone] = useState("");
  const [hourlyRate, setHourlyRate] = useState("");
  const [emoji, setEmoji] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<{ email: string; password: string } | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setIsSubmitting(true);
    try {
      await apiClient.post("/auth/users", {
        name,
        email,
        password,
        role: "TRABAJADOR_CAMPO",
        phone: phone || undefined,
        hourlyRate: hourlyRate ? Number(hourlyRate) : undefined,
        // Se crea desde la carpeta Tecnicos: siempre tiene su carpeta.
        hasInventoryFolder: true,
        inventoryEmoji: emoji || undefined,
      });
      setCreated({ email, password });
      onCreated();
    } catch (submitError) {
      setError(translateApiError(t, submitError));
    } finally {
      setIsSubmitting(false);
    }
  }

  if (created) {
    return (
      <div className="inline-form">
        <h2>{t("technicianCreatedTitle", { ns: "stock" })}</h2>
        <p className="card-description">{t("technicianCreatedHint", { ns: "stock" })}</p>
        <p>
          <strong>{t("emailLabel", { ns: "stock" })}:</strong> {created.email}
          <br />
          <strong>{t("passwordLabel", { ns: "stock" })}:</strong> <code>{created.password}</code>
        </p>
        <div className="form-actions">
          <button type="button" onClick={onClose}>
            {t("actions.close", { ns: "common" })}
          </button>
        </div>
      </div>
    );
  }

  return (
    <form className="inline-form" onSubmit={(event) => void handleSubmit(event)}>
      <h2>{t("newTechnicianTitle", { ns: "stock" })}</h2>
      <label>
        {t("nameLabel", { ns: "stock" })}
        <input value={name} onChange={(event) => setName(event.target.value)} required minLength={2} autoFocus />
      </label>
      <label>
        {t("emailLabel", { ns: "stock" })}
        <input type="email" value={email} onChange={(event) => setEmail(event.target.value)} required />
      </label>
      <label>
        {t("passwordLabel", { ns: "stock" })}
        <span className="inline-field">
          <input value={password} onChange={(event) => setPassword(event.target.value)} required minLength={8} />
          <button type="button" onClick={() => setPassword(generatePassword())}>
            {t("generatePassword", { ns: "stock" })}
          </button>
        </span>
      </label>
      <p className="form-hint">{t("passwordHint", { ns: "stock" })}</p>
      <label>
        {t("phoneLabel", { ns: "stock" })}
        <input value={phone} onChange={(event) => setPhone(event.target.value)} />
      </label>
      <label>
        {t("hourlyRateLabel", { ns: "stock" })}
        <input
          type="number"
          min="0"
          step="0.01"
          value={hourlyRate}
          onChange={(event) => setHourlyRate(event.target.value)}
        />
      </label>
      <IconPicker emoji={emoji} onEmojiChange={setEmoji} defaultIcon="👷" allowPhoto={false} />
      <p className="form-hint">{t("technicianPhotoLater", { ns: "stock" })}</p>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <div className="form-actions">
        <button type="submit" disabled={isSubmitting}>
          {isSubmitting ? t("creating", { ns: "stock" }) : t("createTechnician", { ns: "stock" })}
        </button>
        <button type="button" onClick={onClose}>
          {t("actions.cancel", { ns: "common" })}
        </button>
      </div>
    </form>
  );
}
