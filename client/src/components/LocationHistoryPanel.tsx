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

/** Distancia en metros entre dos puntos (haversine). */
function distanceMeters(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.latitude - a.latitude);
  const dLng = toRad(b.longitude - a.longitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.latitude)) * Math.cos(toRad(b.latitude)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(h));
}

// Puntos a menos de esto del inicio de la parada son "el mismo sitio".
const STOP_RADIUS_METERS = 150;

interface RouteStop {
  latitude: number;
  longitude: number;
  arrivedAt: string;
  leftAt: string;
  points: LocationHistoryPoint[];
}

/** Agrupa los puntos consecutivos en paradas: un sitio nuevo empieza cuando
 * el trabajador se aleja mas de 150 m del sitio anterior. */
function groupIntoStops(points: LocationHistoryPoint[]): RouteStop[] {
  const stops: RouteStop[] = [];
  for (const point of points) {
    const current = stops[stops.length - 1];
    if (current && distanceMeters(current, point) <= STOP_RADIUS_METERS) {
      current.points.push(point);
      current.leftAt = point.recordedAt;
    } else {
      stops.push({ latitude: point.latitude, longitude: point.longitude, arrivedAt: point.recordedAt, leftAt: point.recordedAt, points: [point] });
    }
  }
  return stops;
}

function formatClock(iso: string): string {
  return new Date(iso).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", timeZone: "America/Aruba" });
}

function formatDuration(fromIso: string, toIso: string): string {
  const minutes = Math.round((new Date(toIso).getTime() - new Date(fromIso).getTime()) / 60000);
  if (minutes < 1) {
    return "";
  }
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h === 0 ? `${m}m` : m === 0 ? `${h}h` : `${h}h ${m}m`;
}

/** Mapa de la ruta: la linea pasa por todos los puntos en orden y cada parada
 * lleva su numero (la ultima en rojo: donde termino o donde esta ahora). */
function LocationHistoryMap({ points, stops }: { points: LocationHistoryPoint[]; stops: RouteStop[] }) {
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
    const polyline = L.polyline(latLngs, { color: "#1e3049", weight: 3, opacity: 0.7 }).addTo(map);

    stops.forEach((stop, index) => {
      const isLast = index === stops.length - 1;
      const icon = L.divIcon({
        className: "",
        html: `<span class="route-stop-marker${isLast ? " route-stop-marker--last" : ""}">${index + 1}</span>`,
        iconSize: [28, 28],
        iconAnchor: [14, 14],
      });
      const duration = formatDuration(stop.arrivedAt, stop.leftAt);
      L.marker([stop.latitude, stop.longitude], { icon })
        .addTo(map)
        .bindPopup(`${index + 1}. ${formatClock(stop.arrivedAt)}${duration ? ` (${duration})` : ""}`);
    });

    if (latLngs.length === 1) {
      map.setView(latLngs[0], 15);
    } else {
      map.fitBounds(polyline.getBounds().pad(0.2));
    }

    return () => {
      map.remove();
    };
  }, [points, stops]);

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

  const stops = points ? groupIntoStops(points) : [];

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
            <LocationHistoryMap points={points} stops={stops} />
            <p className="form-hint">{t("locationHistory.stopsHint", { ns: "teamMap", count: stops.length })}</p>
            <ol className="route-stops">
              {stops.map((stop, index) => {
                const duration = formatDuration(stop.arrivedAt, stop.leftAt);
                const events = stop.points.filter((point) => point.source);
                return (
                  <li key={stop.points[0].id} className="route-stop">
                    <span className={index === stops.length - 1 ? "route-stop-marker route-stop-marker--last" : "route-stop-marker"}>
                      {index + 1}
                    </span>
                    <div className="route-stop__body">
                      <strong>
                        {formatClock(stop.arrivedAt)}
                        {stop.leftAt !== stop.arrivedAt ? ` – ${formatClock(stop.leftAt)}` : ""}
                      </strong>
                      {duration && <span className="route-stop__duration">{duration}</span>}
                      {events.length > 0 && (
                        <ul className="route-stop__events">
                          {events.map((event) => (
                            <li key={event.id}>
                              {formatClock(event.recordedAt)} ·{" "}
                              {t(`locationHistory.source.${event.source}`, { ns: "teamMap", defaultValue: event.source ?? "" })}
                              {event.label ? `: ${event.label}` : ""}
                            </li>
                          ))}
                        </ul>
                      )}
                      <a href={mapsUrlForCoordinates(stop.latitude, stop.longitude)} target="_blank" rel="noreferrer">
                        {t("locationHistory.viewOnMaps", { ns: "teamMap" })}
                      </a>
                    </div>
                  </li>
                );
              })}
            </ol>
          </>
        ))}
    </div>
  );
}
