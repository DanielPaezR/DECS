import { Globe } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useAuth } from "../context/AuthContext";
import { SUPPORTED_LANGUAGES, type SupportedLanguage } from "../i18n";
import type { UserLocale } from "../types/auth";

function toLocale(language: SupportedLanguage): UserLocale {
  return language.toUpperCase() as UserLocale;
}

/** Variante compacta de LanguageSwitcher para el panel rapido del drawer:
 * un boton con icono que cicla ES -> EN -> PAP -> ES en vez de un <select>
 * a lo ancho completo (ver LanguageSwitcher.tsx para la variante de
 * formulario completo, usada en LoginPage). */
export function LanguageIconSwitcher() {
  const { t, i18n } = useTranslation();
  const { user, updateLocale } = useAuth();

  const current = (i18n.resolvedLanguage ?? i18n.language) as SupportedLanguage;
  const currentIndex = SUPPORTED_LANGUAGES.indexOf(current);

  async function cycle() {
    const next = SUPPORTED_LANGUAGES[(currentIndex + 1 + SUPPORTED_LANGUAGES.length) % SUPPORTED_LANGUAGES.length];
    if (user) {
      await updateLocale(toLocale(next));
    } else {
      await i18n.changeLanguage(next);
    }
  }

  const currentLabel = t(`language.${current}`, { ns: "common" });

  return (
    <button
      type="button"
      className="drawer-icon-toggle"
      onClick={() => void cycle()}
      title={currentLabel}
      aria-label={`${t("language.label", { ns: "common" })}: ${currentLabel}`}
    >
      <Globe size={18} aria-hidden="true" />
      <span className="drawer-icon-toggle-label">{current.toUpperCase()}</span>
    </button>
  );
}
