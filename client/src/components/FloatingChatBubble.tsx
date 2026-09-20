import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useLocation, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { MessageCircle, X } from "lucide-react";
import { apiClient } from "../api/client";
import { useAuth } from "../context/AuthContext";
import type { Project } from "../types/project";

/**
 * Burbuja flotante visible en toda la app (montada una sola vez en
 * Layout.tsx) que da acceso directo al chat de cualquier proyecto sin tener
 * que navegar hasta la pagina del proyecto primero. Al tocarla, despliega la
 * lista de proyectos a los que el usuario ya tiene acceso (mismo GET
 * /projects que el resto de la app, ya filtrado por rol/actividad asignada)
 * y lleva directo a /projects/:id/chat al elegir uno -- reusa la pagina de
 * chat ya existente (ProjectChatPage/ChatPanel) en vez de duplicar la logica
 * de socket/mensajes aca.
 */
export function FloatingChatBubble() {
  const { t } = useTranslation(["chat", "common"]);
  const { user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const [isOpen, setIsOpen] = useState(false);
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Ya esta viendo un chat de proyecto -- una segunda burbuja flotante
  // encima seria ruido, no ayuda.
  const isOnChatPage = /^\/projects\/[^/]+\/chat$/.test(location.pathname);
  const wasOnChatPageRef = useRef(isOnChatPage);

  const loadProjects = useCallback(() => {
    apiClient
      .get<{ projects: Project[] }>("/projects")
      .then((response) => {
        setProjects(response.data.projects);
        setLoadError(null);
      })
      .catch(() => {
        setLoadError(t("floatingBubble.loadError", { ns: "chat" }));
      });
  }, [t]);

  // Antes esto solo cargaba al abrir el panel por primera vez, asi que el
  // punto rojo del boton (mas abajo) nunca tenia datos con que mostrarse
  // hasta que el usuario ya lo habia abierto una vez -- no servia como aviso
  // previo. Se carga al montar (una vez por sesion, ver Layout.tsx) y se
  // refresca en los mismos "puntos naturales" que ya usa el resto de la app
  // para badges (ver useMyUnresolvedEmergencies.ts: sin polling, sin socket
  // dedicado, solo se refresca al montar y en momentos con sentido) — acá,
  // cada vez que se abre el panel y cada vez que se sale de un chat de
  // proyecto (ese chat se acaba de marcar como leido del lado del servidor,
  // ver chat.gateway.ts project:join).
  useEffect(() => {
    if (user) {
      loadProjects();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  useEffect(() => {
    if (isOpen) {
      loadProjects();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  useEffect(() => {
    if (wasOnChatPageRef.current && !isOnChatPage) {
      loadProjects();
    }
    wasOnChatPageRef.current = isOnChatPage;
  }, [isOnChatPage, loadProjects]);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setIsOpen(false);
      }
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, []);

  if (!user || isOnChatPage) {
    return null;
  }

  const totalUnread = projects?.reduce((sum, project) => sum + (project.unreadMessageCount ?? 0), 0) ?? 0;

  function handleSelectProject(project: Project) {
    setIsOpen(false);
    navigate(`/projects/${project.id}/chat`, { state: { projectName: project.name } });
  }

  return (
    <>
      <button
        type="button"
        className="floating-chat-bubble"
        onClick={() => setIsOpen((open) => !open)}
        aria-label={t("floatingBubble.openLabel", { ns: "chat" })}
      >
        <MessageCircle size={26} aria-hidden="true" />
        {totalUnread > 0 && <span className="unread-badge">{totalUnread > 9 ? "9+" : totalUnread}</span>}
      </button>

      {isOpen &&
        createPortal(
          <div className="floating-chat-backdrop" role="presentation" onClick={() => setIsOpen(false)}>
            <div
              className="floating-chat-panel"
              role="dialog"
              aria-modal="true"
              aria-label={t("floatingBubble.panelTitle", { ns: "chat" })}
              onClick={(event) => event.stopPropagation()}
            >
              <div className="floating-chat-panel__header">
                <h2>{t("floatingBubble.panelTitle", { ns: "chat" })}</h2>
                <button
                  type="button"
                  onClick={() => setIsOpen(false)}
                  aria-label={t("actions.close", { ns: "common" })}
                >
                  <X size={20} aria-hidden="true" />
                </button>
              </div>

              {projects === null && !loadError && <p className="page-loading">{t("loading", { ns: "common" })}</p>}

              {loadError && (
                <p className="form-error" role="alert">
                  {loadError}
                </p>
              )}

              {projects && projects.length === 0 && <p>{t("floatingBubble.empty", { ns: "chat" })}</p>}

              {projects && projects.length > 0 && (
                <ul className="floating-chat-project-list">
                  {projects.map((project) => (
                    <li key={project.id}>
                      <button type="button" onClick={() => handleSelectProject(project)}>
                        <span>{project.name}</span>
                        {!!project.unreadMessageCount && (
                          <span className="unread-badge unread-badge--inline">{project.unreadMessageCount}</span>
                        )}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
