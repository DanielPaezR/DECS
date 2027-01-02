import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { ChevronRight } from "lucide-react";
import { Link, Navigate } from "react-router-dom";
import { translateApiError } from "../api/apiError";
import { apiClient } from "../api/client";
import { PageHeader } from "../components/PageHeader";
import { useAuth } from "../context/AuthContext";
import { ROLES, isTopManagerRole, isInventoryHolderRole } from "../types/auth";
import type { User, UserRole } from "../types/auth";
import { avatarUrl } from "../utils/cloudinaryUrl";

/** Quienes pueden manejar herramientas y material (tener carpeta en Inventario > Tecnicos). */
function canHaveInventoryFolder(role: UserRole): boolean {
  return isInventoryHolderRole(role);
}

export function UsersManagementPage() {
  const { t } = useTranslation(["users", "common"]);
  const { user } = useAuth();

  const [users, setUsers] = useState<User[] | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  const [isFormOpen, setIsFormOpen] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<UserRole>("TRABAJADOR_CAMPO");
  const [phone, setPhone] = useState("");
  const [hourlyRate, setHourlyRate] = useState("");
  const [hasInventoryFolder, setHasInventoryFolder] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  async function loadUsers() {
    setIsLoading(true);
    setErrorMessage(null);
    try {
      const response = await apiClient.get<{ users: User[] }>("/auth/users");
      setUsers(response.data.users);
    } catch (error) {
      setErrorMessage(translateApiError(t, error));
    } finally {
      setIsLoading(false);
    }
  }

  useEffect(() => {
    void loadUsers();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!user) {
    return null;
  }

  // El endpoint solo lo pueden usar Administrador/Gerente (ver auth.routes.ts);
  // si un SUPERVISOR llega aca por URL directa, lo mandamos de vuelta.
  if (!isTopManagerRole(user.role)) {
    return <Navigate to="/" replace />;
  }

  function resetForm() {
    setName("");
    setEmail("");
    setPassword("");
    setRole("TRABAJADOR_CAMPO");
    setPhone("");
    setHourlyRate("");
    setHasInventoryFolder(true);
  }

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    setIsSubmitting(true);
    try {
      await apiClient.post("/auth/users", {
        name,
        email,
        password,
        role,
        phone: phone || undefined,
        hourlyRate: hourlyRate ? Number(hourlyRate) : undefined,
        // Solo aplica a quienes pueden manejar herramientas y material.
        ...(canHaveInventoryFolder(role) ? { hasInventoryFolder } : {}),
      });
      resetForm();
      setIsFormOpen(false);
      await loadUsers();
    } catch (error) {
      setFormError(translateApiError(t, error));
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className="users-page">
      <PageHeader title={t("title", { ns: "users" })}>
        <button type="button" onClick={() => setIsFormOpen((open) => !open)}>
          {t("create.button", { ns: "users" })}
        </button>
      </PageHeader>

      {isFormOpen && (
        <form className="inline-form" onSubmit={(event) => void handleCreate(event)}>
          <h2>{t("create.formTitle", { ns: "users" })}</h2>

          <label>
            {t("create.name", { ns: "users" })}
            <input value={name} onChange={(event) => setName(event.target.value)} required minLength={2} />
          </label>
          <label>
            {t("create.email", { ns: "users" })}
            <input type="email" value={email} onChange={(event) => setEmail(event.target.value)} required />
          </label>
          <label>
            {t("create.password", { ns: "users" })}
            <input
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              required
              minLength={8}
            />
          </label>
          <label>
            {t("create.role", { ns: "users" })}
            <select
              value={role}
              onChange={(event) => {
                const next = event.target.value as UserRole;
                setRole(next);
                // Un Trabajador de campo casi siempre maneja herramientas; el resto, no.
                setHasInventoryFolder(next === "TRABAJADOR_CAMPO");
              }}
            >
              {ROLES.map((value) => (
                <option key={value} value={value}>
                  {t(`roles.${value}`, { ns: "common" })}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t("create.phone", { ns: "users" })}
            <input value={phone} onChange={(event) => setPhone(event.target.value)} />
          </label>
          <label>
            {t("create.hourlyRate", { ns: "users" })}
            <input
              type="number"
              min="0"
              step="0.01"
              value={hourlyRate}
              onChange={(event) => setHourlyRate(event.target.value)}
              placeholder={t("create.hourlyRatePlaceholder", { ns: "users" })}
            />
          </label>

          {canHaveInventoryFolder(role) && (
            <label className="feature-toggle">
              <input
                type="checkbox"
                checked={hasInventoryFolder}
                onChange={(event) => setHasInventoryFolder(event.target.checked)}
              />
              {t("create.hasInventoryFolder", { ns: "users" })}
            </label>
          )}
          {canHaveInventoryFolder(role) && <p className="form-hint">{t("create.hasInventoryFolderHint", { ns: "users" })}</p>}

          {formError && (
            <p className="form-error" role="alert">
              {formError}
            </p>
          )}
          <div className="form-actions">
            <button type="submit" disabled={isSubmitting}>
              {isSubmitting ? t("create.submitting", { ns: "users" }) : t("create.submit", { ns: "users" })}
            </button>
            <button type="button" onClick={() => setIsFormOpen(false)}>
              {t("actions.cancel", { ns: "common" })}
            </button>
          </div>
        </form>
      )}

      {isLoading && <p className="page-loading">{t("loading", { ns: "common" })}</p>}

      {!isLoading && errorMessage && (
        <p className="form-error" role="alert">
          {errorMessage}
        </p>
      )}

      {!isLoading &&
        !errorMessage &&
        users &&
        (users.length === 0 ? (
          <p>{t("empty", { ns: "users" })}</p>
        ) : (
          <ul className="row-list">
            {users.map((listedUser) => (
              <li key={listedUser.id}>
                <Link
                  to={`/users/${listedUser.id}`}
                  className={
                    listedUser.isActive ? "row-link worker-summary-card" : "row-link worker-summary-card worker-summary-card--inactive"
                  }
                >
                  {listedUser.photoUrl ? (
                    <img src={avatarUrl(listedUser.photoUrl)} alt="" className="profile-photo-preview" loading="lazy" />
                  ) : (
                    <div className="profile-photo-placeholder">{listedUser.name.charAt(0).toUpperCase()}</div>
                  )}
                  <div className="worker-summary-card-info">
                    <span className="card-title">
                      {listedUser.name}
                      {!listedUser.isActive && (
                        <span className="status-badge status-badge--muted">{t("list.inactive", { ns: "users" })}</span>
                      )}
                    </span>
                    <span className="card-meta">{t(`roles.${listedUser.role}`, { ns: "common" })}</span>
                  </div>
                  <ChevronRight size={20} className="row-link__chevron" aria-label={t("viewProfileButton", { ns: "users" })} />
                </Link>
              </li>
            ))}
          </ul>
        ))}
    </div>
  );
}
