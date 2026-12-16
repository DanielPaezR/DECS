import axios, { type AxiosError, type InternalAxiosRequestConfig } from "axios";
import { isServerUnavailable, setServerReachable } from "../offline/connectivity";
import { getAccessToken, notifyUnauthorized, setAccessToken } from "./tokenStore";
import { compressFormDataImages } from "../utils/imageCompression";

export const API_BASE_URL = (import.meta.env.VITE_API_URL as string | undefined) ?? "http://localhost:4000";

/** Tiempo maximo de espera. Sin esto, con mala señal una peticion podia
 * quedarse esperando para siempre (botones girando, la app "pegada"). Al
 * vencer, la app lo trata como "sin conexion": lo que se puede guardar en el
 * telefono se guarda y se envia solo despues (ver offline/outbox.ts). */
export const REQUEST_TIMEOUT_MS = 30_000;
/** Subidas de fotos/archivos e informes: mas tiempo (datos moviles lentos). */
export const LONG_REQUEST_TIMEOUT_MS = 180_000;

export const apiClient = axios.create({
  baseURL: `${API_BASE_URL}/api`,
  withCredentials: true,
  timeout: REQUEST_TIMEOUT_MS,
});

/** Cabecera que pone el service worker cuando responde con una copia guardada
 * (sin conexion): los datos pueden estar viejos. Ver sw.ts. */
export const STALE_CACHE_HEADER = "x-decs-cache";

apiClient.interceptors.request.use(async (config) => {
  const token = getAccessToken();
  if (token) {
    config.headers.set("Authorization", `Bearer ${token}`);
  }
  const isUpload = typeof FormData !== "undefined" && config.data instanceof FormData;
  if ((isUpload || config.responseType === "blob") && config.timeout === REQUEST_TIMEOUT_MS) {
    config.timeout = LONG_REQUEST_TIMEOUT_MS;
  }
  if (isUpload) {
    // Fotos reducidas en el celular antes de subirlas (ver imageCompression.ts).
    config.data = await compressFormDataImages(config.data as FormData);
  }
  return config;
});

type RetryableConfig = InternalAxiosRequestConfig & { _retry?: boolean };

interface RefreshResult {
  token: string | null;
  unavailable: boolean;
}

let refreshPromise: Promise<RefreshResult> | null = null;

async function refreshAccessToken(): Promise<RefreshResult> {
  try {
    const { data } = await axios.post<{ accessToken: string }>(
      `${API_BASE_URL}/api/auth/refresh`,
      {},
      { withCredentials: true },
    );
    setAccessToken(data.accessToken);
    return { token: data.accessToken, unavailable: false };
  } catch (error) {
    // Servidor caido: no es que la sesion haya vencido, no se cierra.
    const unavailable = isServerUnavailable(error);
    if (!unavailable) {
      setAccessToken(null);
    }
    return { token: null, unavailable };
  }
}

apiClient.interceptors.response.use(
  (response) => {
    // Copia guardada por el service worker = el servidor no respondio a tiempo:
    // se muestra el aviso "sin conexion" (los datos pueden estar viejos).
    setServerReachable(response.headers?.[STALE_CACHE_HEADER] !== "1");
    return response;
  },
  async (error: AxiosError) => {
    // Una caida del hosting (sin respuesta, 502/503/504) no es un error de la
    // API: se marca "sin conexion" para que la app guarde lo que se haga y lo
    // envie despues (ver offline/outbox.ts). Cualquier otra respuesta real
    // del servidor lo marca disponible.
    setServerReachable(!isServerUnavailable(error));

    const originalRequest = error.config as RetryableConfig | undefined;
    const url = originalRequest?.url ?? "";
    const isAuthEndpoint = url.includes("/auth/login") || url.includes("/auth/refresh");

    if (error.response?.status === 401 && originalRequest && !originalRequest._retry && !isAuthEndpoint) {
      originalRequest._retry = true;

      refreshPromise ??= refreshAccessToken().finally(() => {
        refreshPromise = null;
      });

      const refreshed = await refreshPromise;
      if (refreshed.token) {
        originalRequest.headers.set("Authorization", `Bearer ${refreshed.token}`);
        return apiClient(originalRequest);
      }

      // Solo se cierra la sesion si el servidor RESPONDIO que ya no es valida;
      // si estaba caido, la persona sigue adentro (modo sin conexion).
      if (!refreshed.unavailable) {
        notifyUnauthorized();
      }
    }

    return Promise.reject(error);
  },
);
