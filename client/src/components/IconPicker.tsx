import { useEffect, useMemo } from "react";
import type { ChangeEvent } from "react";
import { useTranslation } from "react-i18next";
import { thumbnailUrl } from "../utils/cloudinaryUrl";

const SUGGESTED_EMOJIS = [
  "📁", "🧰", "🛠️", "🔧", "🔩", "🪛", "🔌", "💡", "⚡", "🔋", "🧱", "🪜",
  "🏗️", "🚚", "📦", "📋", "🧯", "🎨", "🧵", "🔦", "🪚", "🧲", "📏", "🦺",
];

interface IconPickerProps {
  /** Emoji elegido ("" = ninguno). */
  emoji: string;
  onEmojiChange: (value: string) => void;
  /** Se muestra cuando no hay ni foto ni emoji. */
  defaultIcon: string;
  /** false = solo emoji (ej. al crear, antes de que exista donde guardar la foto). */
  allowPhoto?: boolean;
  /** Foto nueva elegida y todavia sin guardar. */
  photoFile?: File | null;
  onPhotoFileChange?: (file: File | null) => void;
  /** Foto ya guardada (se muestra mientras no se cambie ni se quite). */
  existingPhotoUrl?: string | null;
  /** El usuario pidio quitar la foto guardada. */
  photoRemoved?: boolean;
  /** Si se pasa, se ofrece "Quitar foto" para la ya guardada. */
  onRemoveExistingPhoto?: () => void;
}

/** Elegir el icono de algo (carpeta, tecnico): un emoji de la lista, cualquier
 * emoji escrito o pegado, o una foto. Si hay foto, es la que se ve. */
export function IconPicker({
  emoji,
  onEmojiChange,
  defaultIcon,
  allowPhoto = true,
  photoFile = null,
  onPhotoFileChange,
  existingPhotoUrl = null,
  photoRemoved = false,
  onRemoveExistingPhoto,
}: IconPickerProps) {
  const { t } = useTranslation("stock");

  const previewUrl = useMemo(() => (photoFile ? URL.createObjectURL(photoFile) : null), [photoFile]);
  useEffect(() => {
    return () => {
      if (previewUrl) {
        URL.revokeObjectURL(previewUrl);
      }
    };
  }, [previewUrl]);

  const shownPhoto = previewUrl ?? (photoRemoved ? null : existingPhotoUrl);
  const hasSavedPhoto = Boolean(existingPhotoUrl) && !photoRemoved && !photoFile;

  function handleFile(event: ChangeEvent<HTMLInputElement>) {
    onPhotoFileChange?.(event.target.files?.[0] ?? null);
    event.target.value = "";
  }

  return (
    <div className="icon-picker">
      <div className="icon-picker__preview" aria-hidden="true">
        {shownPhoto ? <img src={thumbnailUrl(shownPhoto)} alt="" /> : <span>{emoji || defaultIcon}</span>}
      </div>

      <div className="icon-picker__controls">
        <span className="icon-picker__label">{t("iconEmojiLabel")}</span>
        <div className="icon-picker__grid" role="group" aria-label={t("iconEmojiLabel")}>
          {SUGGESTED_EMOJIS.map((value) => (
            <button
              key={value}
              type="button"
              className={`icon-picker__emoji${emoji === value ? " icon-picker__emoji--active" : ""}`}
              onClick={() => onEmojiChange(emoji === value ? "" : value)}
              aria-pressed={emoji === value}
            >
              {value}
            </button>
          ))}
        </div>
        <input
          className="icon-picker__custom"
          value={emoji}
          onChange={(event) => onEmojiChange(event.target.value)}
          placeholder={t("iconCustomPlaceholder")}
          aria-label={t("iconCustomPlaceholder")}
          maxLength={8}
        />

        {allowPhoto && (
          <>
            <span className="icon-picker__label">{t("iconPhotoLabel")}</span>
            <div className="icon-picker__photo-actions">
              <label className="button-link icon-picker__upload">
                {t("iconUploadPhoto")}
                <input type="file" accept="image/jpeg,image/png,image/webp" onChange={handleFile} hidden />
              </label>
              {photoFile && (
                <button type="button" onClick={() => onPhotoFileChange?.(null)}>
                  {t("iconDiscardNewPhoto")}
                </button>
              )}
              {hasSavedPhoto && onRemoveExistingPhoto && (
                <button type="button" className="danger-button" onClick={onRemoveExistingPhoto}>
                  {t("iconRemovePhoto")}
                </button>
              )}
            </div>
            {shownPhoto && <p className="form-hint">{t("iconPhotoWins")}</p>}
          </>
        )}
      </div>
    </div>
  );
}
