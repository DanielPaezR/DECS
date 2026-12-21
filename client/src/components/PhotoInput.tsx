import { useRef, type ChangeEvent } from "react";
import { useTranslation } from "react-i18next";
import { Camera, Images } from "lucide-react";

interface PhotoInputProps {
  onChange: (file: File | null) => void;
  disabled?: boolean;
}

/**
 * Elegir una foto: "Tomar foto" abre la camara directo y "Galería" abre las
 * fotos del telefono. Con accept="image/*" (y no una lista de formatos),
 * porque en Android una lista abre el selector de Google Fotos, que no deja
 * usar la camara ni muestra las fotos recien tomadas.
 */
export function PhotoInput({ onChange, disabled = false }: PhotoInputProps) {
  const { t } = useTranslation("common");
  const cameraRef = useRef<HTMLInputElement>(null);
  const galleryRef = useRef<HTMLInputElement>(null);

  function handle(event: ChangeEvent<HTMLInputElement>) {
    onChange(event.target.files?.[0] ?? null);
    // Permite volver a elegir la misma foto si se quita y se vuelve a poner.
    event.target.value = "";
  }

  return (
    <div className="evidence-source__buttons photo-input">
      <button type="button" onClick={() => cameraRef.current?.click()} disabled={disabled}>
        <Camera size={18} aria-hidden="true" />
        {t("photoInput.camera")}
      </button>
      <button type="button" onClick={() => galleryRef.current?.click()} disabled={disabled}>
        <Images size={18} aria-hidden="true" />
        {t("photoInput.gallery")}
      </button>
      <input ref={cameraRef} type="file" accept="image/*" capture="environment" hidden onChange={handle} />
      <input ref={galleryRef} type="file" accept="image/*" hidden onChange={handle} />
    </div>
  );
}
