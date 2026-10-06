import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { apiClient } from "../api/client";
import type { VehicleMaterialStock } from "../types/vehicleMaterial";
import { MediaLightbox } from "./MediaLightbox";
import type { LightboxMedia } from "./MediaLightbox";
import { MediaThumb } from "./MediaThumb";

/** Lo que tiene cargado una Ban en materiales (solo lectura, para gestion):
 * nombre, cantidad y foto -- el tecnico lo administra desde "Mi vehículo". */
export function VehicleMaterialsReadOnly({ vehicleId }: { vehicleId: string }) {
  const { t } = useTranslation(["vehicles", "common"]);
  const [stocks, setStocks] = useState<VehicleMaterialStock[] | null>(null);
  const [lightboxMedia, setLightboxMedia] = useState<LightboxMedia | null>(null);

  useEffect(() => {
    apiClient
      .get<{ stocks: VehicleMaterialStock[] }>("/vehicle-materials", { params: { vehicleId } })
      .then((response) => setStocks(response.data.stocks))
      .catch(() => setStocks([]));
  }, [vehicleId]);

  return (
    <section>
      <h2 className="section-label">{t("materialsSection", { ns: "vehicles" })}</h2>
      {stocks && stocks.length === 0 && <p>{t("materialsEmpty", { ns: "vehicles" })}</p>}
      {stocks && stocks.length > 0 && (
        <ul className="card-list">
          {stocks.map((stock) => (
            <li key={stock.id} className="card">
              {stock.item.photoUrl && (
                <MediaThumb
                  url={stock.item.photoUrl}
                  alt={stock.item.name}
                  onClick={() => setLightboxMedia({ url: stock.item.photoUrl as string, alt: stock.item.name })}
                />
              )}
              <div className="card-header">
                <span className="card-title">{stock.item.name}</span>
                <span className="status-badge">
                  {stock.quantity} {stock.item.unit}
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}
      <MediaLightbox media={lightboxMedia} onClose={() => setLightboxMedia(null)} />
    </section>
  );
}
