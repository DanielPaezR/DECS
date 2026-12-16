import { PlayCircle } from "lucide-react";
import type { MediaType } from "../types/media";
import { fallBackToOriginal, thumbnailUrl, videoPosterUrl } from "../utils/cloudinaryUrl";

interface MediaThumbProps {
  url: string;
  /** null/undefined = archivo sembrado antes de la migracion de MediaType — se trata como IMAGEN. */
  mediaType?: MediaType | null;
  alt?: string;
  className?: string;
  onClick: () => void;
}

/** Miniatura clicable (imagen o video) que abre MediaLightbox. Siempre un
 * <img> chico pedido a Cloudinary: una foto en version miniatura y un video
 * como imagen fija de su primer cuadro (antes un <video preload="metadata">
 * empezaba a bajar el video por cada tarjeta). El video se reproduce solo en
 * el lightbox. Un video que no es de Cloudinary (no hay de donde sacar la
 * imagen) sigue usando <video> como antes. */
export function MediaThumb({ url, mediaType, alt, className, onClick }: MediaThumbProps) {
  const isVideo = mediaType === "VIDEO";
  const thumbClassName = className ?? "evidence-thumb";
  const poster = isVideo ? videoPosterUrl(url) : null;

  return (
    <button type="button" className="media-thumb-button" onClick={onClick}>
      {isVideo && !poster ? (
        <video src={url} className={thumbClassName} muted playsInline preload="metadata" />
      ) : (
        <img
          src={poster ?? thumbnailUrl(url)}
          alt={alt ?? ""}
          className={thumbClassName}
          loading="lazy"
          onError={(event) => {
            // Sin miniatura de Cloudinary: la foto original (un video se ve como en el lightbox).
            if (!poster) {
              fallBackToOriginal(event.currentTarget, url);
            }
          }}
        />
      )}
      {isVideo && (
        <span className="media-thumb-video-badge">
          <PlayCircle size={28} aria-hidden="true" />
        </span>
      )}
    </button>
  );
}
