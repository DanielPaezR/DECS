import { useEffect, useState } from "react";
import { Navigate, Outlet, useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Fuel, Package, Send } from "lucide-react";
import { translateApiError } from "../api/apiError";
import { apiClient } from "../api/client";
import { useAuth } from "../context/AuthContext";
import type { Vehicle } from "../types/vehicle";
import { BottomTabBar } from "./BottomTabBar";
import { PageHeader } from "./PageHeader";
import { MyToolsPage } from "../pages/MyToolsPage";

export interface VehicleOutletContext {
  /** La Ban seleccionada (si el tecnico tiene mas de una) -- todas las pestañas trabajan sobre ella. */
  vehicle: Vehicle;
}

/** Seccion "Mi vehículo": el titulo es la placa de la Ban del tecnico, y las
 * pantallas relacionadas (materiales, gasolina, enviar) viven en una barra
 * de pestañas inferior en vez de una sola pagina larga. */
export function VehicleLayout() {
  const { t } = useTranslation(["myVehicle", "common"]);
  const { user } = useAuth();
  const location = useLocation();

  const [vehicles, setVehicles] = useState<Vehicle[] | null>(null);
  const [selectedId, setSelectedId] = useState("");
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    apiClient
      .get<{ vehicles: Vehicle[] }>("/vehicles/mine")
      .then((response) => {
        setVehicles(response.data.vehicles);
        setSelectedId((current) => current || response.data.vehicles[0]?.id || "");
      })
      .catch((error) => setLoadError(translateApiError(t, error)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!user) {
    return null;
  }

  // /my-vehicle a secas va a la primera pestaña.
  if (location.pathname.replace(/\/$/, "") === "/my-vehicle") {
    return <Navigate to="/my-vehicle/materials" replace />;
  }

  const vehicle = vehicles?.find((candidate) => candidate.id === selectedId) ?? null;
  const tabs = [
    { key: "materials", to: "/my-vehicle/materials", icon: Package, label: t("tabs.materials", { ns: "myVehicle" }) },
    { key: "fuel", to: "/my-vehicle/fuel", icon: Fuel, label: t("tabs.fuel", { ns: "myVehicle" }) },
    { key: "send", to: "/my-vehicle/send", icon: Send, label: t("tabs.send", { ns: "myVehicle" }) },
  ];

  return (
    <div className="my-vehicle-page with-bottom-bar">
      <PageHeader title={vehicle ? `${vehicle.plate} — ${vehicle.brand} ${vehicle.model}` : t("title", { ns: "myVehicle" })} />

      {vehicles === null && !loadError && <p className="page-loading">{t("loading", { ns: "common" })}</p>}

      {loadError && (
        <p className="form-error" role="alert">
          {loadError}
        </p>
      )}

      {/* Sin vehiculo asignado en la app igual ve su inventario (materiales y
          herramientas); gasolina y envios entre Bans necesitan un vehiculo. */}
      {vehicles && vehicles.length === 0 && <MyToolsPage embedded />}

      {vehicle && (
        <>
          <p className="card-meta">{t("technicianLabel", { ns: "myVehicle", name: user.name })}</p>
          {vehicles && vehicles.length > 1 && (
            <label className="status-filter">
              {t("vehicleSelectLabel", { ns: "myVehicle" })}
              <select value={selectedId} onChange={(event) => setSelectedId(event.target.value)}>
                {vehicles.map((candidate) => (
                  <option key={candidate.id} value={candidate.id}>
                    {candidate.plate} — {candidate.brand} {candidate.model}
                  </option>
                ))}
              </select>
            </label>
          )}
          {/* key: al cambiar de Ban cada pestaña vuelve a cargar sus datos desde cero. */}
          <Outlet key={vehicle.id} context={{ vehicle } satisfies VehicleOutletContext} />
          <BottomTabBar tabs={tabs} ariaLabel={t("tabs.label", { ns: "myVehicle" })} />
        </>
      )}
    </div>
  );
}
