import axios, { type AxiosError, type InternalAxiosRequestConfig } from "axios";
import { isServerUnavailable, setServerReachable } from "../offline/connectivity";
import { getAccessToken, notifyUnauthorized, setAccessToken } from "./tokenStore";

export const API_BASE_URL = (import.meta.env.VITE_API_URL as string | undefined) ?? "http://localhost:4000";

export const apiClient = axios.create({
  baseURL: `${API_BASE_URL}/api`,
  withCredentials: true,
});

apiClient.interceptors.request.use((config) => {
  const token = getAccessToken();
  if (token) {
    config.headers.set("Authorization", `Bearer ${token}`);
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
    setServerReachable(true);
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
