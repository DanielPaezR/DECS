import { useTranslation } from "react-i18next";
import logoUrl from "../assets/logo-header-transparent.png";

/**
 * Pantalla de carga mientras ProtectedRoute confirma la sesion (ver
 * AuthContext.isLoading) -- lo primero que ve un usuario que ya tenia sesion
 * al volver a abrir la app, antes de que se resuelva a que pantalla real
 * mandarlo. Fondo fijo oscuro (no sigue el tema claro/oscuro del resto de la
 * app), mismo criterio que .login-page: es la marca de la empresa, no debe
 * cambiar segun el sistema del usuario.
 */
export function SplashScreen() {
  const { t } = useTranslation("common");

  return (
    <div className="splash-screen" role="status" aria-live="polite">
      <div className="splash-screen__streak splash-screen__streak--green" aria-hidden="true" />
      <div className="splash-screen__streak splash-screen__streak--blue" aria-hidden="true" />

      <div className="splash-screen__content">
        <img src={logoUrl} alt="DECS" className="splash-screen__logo" />
        <p className="splash-screen__name">{t("app.splashName")}</p>
        <div className="splash-screen__progress-track">
          <div className="splash-screen__progress-bar" />
        </div>
      </div>
    </div>
  );
}
