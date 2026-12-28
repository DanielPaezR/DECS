import { useState } from "react";
import { Link2, Share2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { largeImageUrl, videoShareUrl } from "../utils/cloudinaryUrl";

interface ShareMediaBarProps {
  url: string;
  isVideo: boolean;
  /** Texto que acompaña (la descripcion de la evidencia). */
  text?: string;
}

type ShareState = "idle" | "preparing" | "ready" | "error";

function canShareFiles(): boolean {
  if (typeof navigator === "undefined" || !navigator.canShare) {
    return false;
  }
  try {
    return navigator.canShare({ files: [new File([""], "x.jpg", { type: "image/jpeg" })] });
  } catch {
    return false;
  }
}

/** Compartir una foto o video de evidencia por WhatsApp: el archivo mismo
 * (se baja al telefono y se abre el menu de compartir, donde sale WhatsApp)
 * o un link para abrirlo. */
export function ShareMediaBar({ url, isVideo, text }: ShareMediaBarProps) {
  const { t } = useTranslation("common");
  const [state, setState] = useState<ShareState>("idle");
  const [file, setFile] = useState<File | null>(null);
  const fileUrl = isVideo ? videoShareUrl(url) : largeImageUrl(url);
  const supportsFiles = canShareFiles();

  // Dos toques: el primero baja el archivo y el segundo abre el menu de
  // compartir. El navegador solo deja compartir justo despues de un toque, y
  // bajar un video puede tardar.
  async function prepare() {
    setState("preparing");
    try {
      const response = await fetch(fileUrl);
      if (!response.ok) {
        throw new Error(String(response.status));
      }
      const blob = await response.blob();
      const type = blob.type || (isVideo ? "video/mp4" : "image/jpeg");
      const extension = type.includes("mp4") ? "mp4" : type.split("/")[1] || (isVideo ? "mp4" : "jpg");
      const prepared = new File([blob], `evidencia-${Date.now()}.${extension}`, { type });
      if (!navigator.canShare?.({ files: [prepared] })) {
        throw new Error("cannot-share");
      }
      setFile(prepared);
      setState("ready");
    } catch {
      setState("error");
    }
  }

  async function shareFile() {
    if (!file) {
      return;
    }
    try {
      await navigator.share({ files: [file], ...(text ? { text } : {}) });
    } catch {
      // Cerraron el menu sin elegir: no es un error.
    }
  }

  const linkHref = `https://wa.me/?text=${encodeURIComponent([text, fileUrl].filter(Boolean).join("\n"))}`;

  return (
    <div className="share-media-bar" onClick={(event) => event.stopPropagation()}>
      {supportsFiles && state !== "error" && (
        <button
          type="button"
          className="share-media-bar__button share-media-bar__button--primary"
          disabled={state === "preparing"}
          onClick={() => void (state === "ready" ? shareFile() : prepare())}
        >
          <Share2 size={18} aria-hidden="true" />
          {state === "preparing"
            ? t("share.preparing")
            : state === "ready"
              ? t("share.sendFile")
              : isVideo
                ? t("share.shareVideo")
                : t("share.sharePhoto")}
        </button>
      )}
      <a className="share-media-bar__button" href={linkHref} target="_blank" rel="noreferrer">
        <Link2 size={18} aria-hidden="true" />
        {t("share.sendLink")}
      </a>
      {state === "error" && <span className="share-media-bar__hint">{t("share.fileFailed")}</span>}
    </div>
  );
}
