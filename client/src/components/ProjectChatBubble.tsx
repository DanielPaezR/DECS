import { MessageCircle } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";

interface ProjectChatBubbleProps {
  projectId: string;
  projectName: string;
  unreadCount?: number;
}

/** Burbuja flotante fija (esquina inferior izquierda) para ir al chat
 * completo del proyecto (/projects/:projectId/chat) — reemplaza al chat
 * embebido que antes se veia mal integrado dentro de ProjectDetailPage.
 * Mismo dato de no-leidos que ya existia en el link de chat de
 * ProjectsListPage (ver GET /api/projects/:projectId, unreadMessageCount). */
export function ProjectChatBubble({ projectId, projectName, unreadCount }: ProjectChatBubbleProps) {
  const { t } = useTranslation("projects");
  const label = t("detail.chatButton", { ns: "projects" });

  return (
    <Link
      to={`/projects/${projectId}/chat`}
      state={{ projectName }}
      className="project-chat-bubble"
      aria-label={label}
      title={label}
    >
      <MessageCircle size={24} aria-hidden="true" />
      {!!unreadCount && (
        <span className="unread-badge" aria-label={t("unreadCount", { ns: "projects", count: unreadCount })}>
          {unreadCount > 9 ? "9+" : unreadCount}
        </span>
      )}
    </Link>
  );
}
