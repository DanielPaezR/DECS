import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import L from "leaflet";
import { useTranslation } from "react-i18next";
import { translateApiError } from "../api/apiError";
import { apiClient } from "../api/client";
import type { LocationHistoryPoint } from "../types/team";
import { mapsUrlForCoordinates } from "../utils/mapsUrl";

function localDateKey(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function daysAgoDateInputValue(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return localDateKey(d);
}

/** Aruba esta fija en UTC-4 (sin horario de verano) — mismo criterio que
 * WorkerHistoryPanel.tsx y arubaDayRangeUtc en el backend. */
function arubaDayStartUtcIso(dateStr: string): string {
  return `${dateStr}T04:00:00.000Z`;
}

function arubaDayEndUtcIso(dateStr: string): string {
  const start = new Date(`${dateStr}T04:00:00.000Z`);
  const nextDayStart = new Date(start.getTime() + 24 * 60 * 60 * 1000);
  return new Date(nextDayStart.getTime() - 1).toISOString();
}

/** Mini-mapa con la ruta del rango consultado: linea entre puntos consecutivos
 * + un marcador por punto (el ultimo en otro color, para ubicar rapido donde
 * termino el recorrido). Instancia de Leaflet propia, separada del mapa
 * principal de TeamMapPage — se crea/destruye con este panel. */
function LocationHistoryMap({ points }: { points: LocationHistoryPoint[] }) {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!containerRef.current || points.length === 0) {
      return;
    }

    const map = L.map(containerRef.current);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
      maxZoom: 19,
    }).addTo(map);

    const latLngs: [number, number][] = points.map((point) => [point.latitude, point.longitude]);
    const polyline = L.polyline(latLngs, { color: "#1e3049", weight: 3 }).addTo(map);

    points.forEach((point, index) => {
      const isLast = index === points.length - 1;
      L.circleMarker([point.latitude, point.longitude], {
        radius: isLast ? 7 : 5,
        color: isLast ? "#c0392b" : "#1e3049",
        fillColor: isLast ? "#c0392b" : "#1e3049",
        fillOpacity: 1,
      })
        .addTo(map)
        .bindPopup(
          new Date(point.recordedAt).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" }),
        );
    });

    if (latLngs.length === 1) {
      map.setView(latLngs[0], 15);
    } else {
      map.fitBounds(polyline.getBounds().pad(0.2));
    }

    return () => {
      map.remove();
    };
  }, [points]);

  return <div ref={containerRef} className="location-history-map" />;
}

interface LocationHistoryPanelProps {
  userId: string;
}

/** Historial real de ubicaciones de un trabajador (ver LocationHistory en el
 * backend), por defecto el dia de hoy — un rango de mas de un dia sigue
 * funcionando pero el trazado en el mapa puede verse menos claro (la linea
 * conecta el ultimo punto de un dia con el primero del siguiente). */
export function LocationHistoryPanel({ userId }: LocationHistoryPanelProps) {
  const { t } = useTranslation(["teamMap", "common"]);

  const [from, setFrom] = useState(() => daysAgoDateInputValue(0));
  const [to, setTo] = useState(() => daysAgoDateInputValue(0));
  const [points, setPoints] = useState<LocationHistoryPoint[] | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function loadHistory(fromValue: string, toValue: string) {
    setIsLoading(true);
    setError(null);
    try {
      const response = await apiClient.get<{ history: LocationHistoryPoint[] }>(`/users/${userId}/location-history`, {
        params: { from: arubaDayStartUtcIso(fromValue), to: arubaDayEndUtcIso(toValue) },
      });
      setPoints(response.data.history);
    } catch (err) {
      setError(translateApiError(t, err));
    } finally {
      setIsLoading(false);
    }
  }

  useEffect(() => {
    void loadHistory(from, to);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  function handleSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void loadHistory(from, to);
  }

  return (
    <div className="location-history-panel">
      <form className="worker-history-range" onSubmit={handleSearch}>
        <label>
          {t("locationHistory.fromLabel", { ns: "teamMap" })}
          <input type="date" value={from} onChange={(event) => setFrom(event.target.value)} required />
        </label>
        <label>
          {t("locationHistory.toLabel", { ns: "teamMap" })}
          <input type="date" value={to} onChange={(event) => setTo(event.target.value)} required />
        </label>
        <button type="submit" disabled={isLoading}>
          {t("locationHistory.search", { ns: "teamMap" })}
        </button>
      </form>

      {isLoading && <p className="page-loading">{t("loading", { ns: "common" })}</p>}

      {!isLoading && error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}

      {!isLoading &&
        !error &&
        points &&
        (points.length === 0 ? (
          <p>{t("locationHistory.empty", { ns: "teamMap" })}</p>
        ) : (
          <>
            <LocationHistoryMap points={points} />
            <ul className="location-history-list">
              {points.map((point) => (
                <li key={point.id} className="location-history-item">
                  <span>
                    {new Date(point.recordedAt).toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" })}
                  </span>
                  <a href={mapsUrlForCoordinates(point.latitude, point.longitude)} target="_blank" rel="noreferrer">
                    {t("locationHistory.viewOnMaps", { ns: "teamMap" })}
                  </a>
                </li>
              ))}
            </ul>
          </>
        ))}
    </div>
  );
}
