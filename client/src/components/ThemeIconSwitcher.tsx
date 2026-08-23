import { Monitor, Moon, Sun } from "lucide-react";
import { useTranslation } from "react-i18next";
import { THEME_OPTIONS, useTheme } from "../context/ThemeContext";

const THEME_ICONS = { system: Monitor, light: Sun, dark: Moon } as const;

/** Variante compacta de ThemeSwitcher para el panel rapido del drawer: un
 * boton con icono (cambia segun el tema activo) que cicla sistema -> claro
 * -> oscuro -> sistema, en vez de un <select> a lo ancho completo. */
export function ThemeIconSwitcher() {
  const { t } = useTranslation();
  const { theme, setTheme } = useTheme();

  function cycle() {
    const currentIndex = THEME_OPTIONS.indexOf(theme);
    setTheme(THEME_OPTIONS[(currentIndex + 1) % THEME_OPTIONS.length]);
  }

  const Icon = THEME_ICONS[theme];
  const currentLabel = t(`theme.${theme}`, { ns: "common" });

  return (
    <button
      type="button"
      className="drawer-icon-toggle"
      onClick={cycle}
      title={currentLabel}
      aria-label={`${t("theme.label", { ns: "common" })}: ${currentLabel}`}
    >
      <Icon size={18} aria-hidden="true" />
      <span className="drawer-icon-toggle-label">{currentLabel}</span>
    </button>
  );
}
