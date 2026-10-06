import { useEffect, useState } from "react";
import type { ChangeEvent, FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { useOutletContext } from "react-router-dom";
import { translateApiError } from "../api/apiError";
import { apiClient } from "../api/client";
import type { VehicleOutletContext } from "../components/VehicleLayout";
import { translateStatus } from "../i18n/statusLabel";
import { VEHICLE_INCIDENT_TYPES } from "../types/vehicle";
import type { FuelRequest, VehicleIncidentType } from "../types/vehicle";

/** Pestaña "Gasolina": pedir una tanqueada (la completa el Mercaderista en el
 * surtidor) y, aparte, reportar un daño o mantenimiento del vehiculo. */
export function VehicleFuelPage() {
  const { t } = useTranslation(["myVehicle", "common"]);
  const { vehicle } = useOutletContext<VehicleOutletContext>();

  // Un tanqueo no se registra directo (ver fuel-requests.service.ts): el
  // trabajador pide y el Mercaderista completa con los datos reales. Se oculta
  // el boton mientras haya una solicitud PENDIENTE de esta Ban.
  const [pendingRequest, setPendingRequest] = useState<FuelRequest | null>(null);
  const [isFuelFormOpen, setIsFuelFormOpen] = useState(false);
  const [fuelNote, setFuelNote] = useState("");
  const [isSubmittingFuel, setIsSubmittingFuel] = useState(false);
  const [fuelError, setFuelError] = useState<string | null>(null);
  const [fuelSent, setFuelSent] = useState(false);

  const [isIncidentFormOpen, setIsIncidentFormOpen] = useState(false);
  const [incidentType, setIncidentType] = useState<VehicleIncidentType>("DANIO");
  const [incidentDescription, setIncidentDescription] = useState("");
  const [incidentCost, setIncidentCost] = useState("");
  const [incidentPhoto, setIncidentPhoto] = useState<File | null>(null);
  const [isSubmittingIncident, setIsSubmittingIncident] = useState(false);
  const [incidentError, setIncidentError] = useState<string | null>(null);
  const [incidentSent, setIncidentSent] = useState(false);

  useEffect(() => {
    apiClient
      .get<{ requests: FuelRequest[] }>("/fuel-requests/mine", { params: { status: "PENDIENTE" } })
      .then((response) => setPendingRequest(response.data.requests.find((r) => r.vehicleId === vehicle.id) ?? null))
      .catch(() => undefined);
  }, [vehicle.id]);

  async function handleFuelSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFuelError(null);
    setIsSubmittingFuel(true);
    try {
      const response = await apiClient.post<{ request: FuelRequest }>("/fuel-requests", {
        vehicleId: vehicle.id,
        note: fuelNote || undefined,
      });
      setPendingRequest(response.data.request);
      setFuelSent(true);
      setIsFuelFormOpen(false);
      setFuelNote("");
    } catch (error) {
      setFuelError(translateApiError(t, error));
    } finally {
      setIsSubmittingFuel(false);
    }
  }

  function handlePhotoChange(event: ChangeEvent<HTMLInputElement>) {
    setIncidentPhoto(event.target.files?.[0] ?? null);
  }

  async function handleIncidentSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setIncidentError(null);
    setIsSubmittingIncident(true);
    try {
      const formData = new FormData();
      formData.append("type", incidentType);
      formData.append("description", incidentDescription);
      if (incidentCost) {
        formData.append("cost", incidentCost);
      }
      if (incidentPhoto) {
        formData.append("photo", incidentPhoto);
      }
      await apiClient.post(`/vehicles/${vehicle.id}/incidents`, formData);
      setIncidentSent(true);
      setIsIncidentFormOpen(false);
      setIncidentDescription("");
      setIncidentCost("");
      setIncidentPhoto(null);
    } catch (error) {
      setIncidentError(translateApiError(t, error));
    } finally {
      setIsSubmittingIncident(false);
    }
  }

  return (
    <div className="vehicle-fuel-page">
      <section>
        <h2 className="section-label">{t("tabs.fuel")}</h2>
        {fuelSent && <p className="card-description">{t("fuelRequestSent")}</p>}
        {pendingRequest ? (
          <p className="card-description">{t("fuelRequestPending")}</p>
        ) : (
          <div className="card-actions">
            <button type="button" onClick={() => setIsFuelFormOpen((open) => !open)}>
              {t("requestFuelButton")}
            </button>
          </div>
        )}

        {isFuelFormOpen && (
          <form className="inline-form" onSubmit={(event) => void handleFuelSubmit(event)}>
            <h2>{t("requestFuelFormTitle")}</h2>
            <label>
              {t("requestNoteLabel")}
              <input
                value={fuelNote}
                onChange={(event) => setFuelNote(event.target.value)}
                placeholder={t("requestNotePlaceholder")}
              />
            </label>
            {fuelError && (
              <p className="form-error" role="alert">
                {fuelError}
              </p>
            )}
            <div className="form-actions">
              <button type="submit" disabled={isSubmittingFuel}>
                {isSubmittingFuel ? t("submitting") : t("submit")}
              </button>
              <button type="button" onClick={() => setIsFuelFormOpen(false)}>
                {t("actions.cancel", { ns: "common" })}
              </button>
            </div>
          </form>
        )}
      </section>

      <section>
        <h2 className="section-label">{t("fuel.problemsTitle")}</h2>
        {incidentSent && <p className="card-description">{t("incidentSent")}</p>}
        <div className="card-actions">
          <button type="button" onClick={() => setIsIncidentFormOpen((open) => !open)}>
            {t("reportButton")}
          </button>
        </div>

        {isIncidentFormOpen && (
          <form className="inline-form" onSubmit={(event) => void handleIncidentSubmit(event)}>
            <h2>{t("reportFormTitle")}</h2>
            <label>
              {t("incidentTypeLabel")}
              <select value={incidentType} onChange={(event) => setIncidentType(event.target.value as VehicleIncidentType)}>
                {VEHICLE_INCIDENT_TYPES.map((value) => (
                  <option key={value} value={value}>
                    {translateStatus(t, "vehicles", "incidentType", value)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {t("descriptionLabel")}
              <textarea
                value={incidentDescription}
                onChange={(event) => setIncidentDescription(event.target.value)}
                required
                minLength={1}
              />
            </label>
            <label>
              {t("incidentCostLabel")}
              <input
                type="number"
                min="0.01"
                step="0.01"
                value={incidentCost}
                onChange={(event) => setIncidentCost(event.target.value)}
                placeholder={t("incidentCostPlaceholder")}
              />
            </label>
            <label>
              {t("photoLabel")}
              <input type="file" accept="image/jpeg,image/png,image/webp" onChange={handlePhotoChange} />
            </label>
            {incidentError && (
              <p className="form-error" role="alert">
                {incidentError}
              </p>
            )}
            <div className="form-actions">
              <button type="submit" disabled={isSubmittingIncident}>
                {isSubmittingIncident ? t("submitting") : t("submit")}
              </button>
              <button type="button" onClick={() => setIsIncidentFormOpen(false)}>
                {t("actions.cancel", { ns: "common" })}
              </button>
            </div>
          </form>
        )}
      </section>
    </div>
  );
}
