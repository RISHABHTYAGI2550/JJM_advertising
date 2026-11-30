import axios from 'axios';
import type { AuthUser } from '../types';

export const PRODUCTION_BACKEND_URL =
  (import.meta as any).env?.VITE_API_URL || 'https://tvads.jjmhospitalkashipur.com';

export const getActiveBackendUrl = (): string => {
  return PRODUCTION_BACKEND_URL;
};

// ─── Token Management ────────────────────────────────────────────────────────
export const getAdminToken = (): string | null => {
  try {
    return localStorage.getItem('jjm_auth_token');
  } catch {
    return null;
  }
};

export const setAdminToken = (token: string) => {
  try {
    localStorage.setItem('jjm_auth_token', token);
  } catch {}
};

export const getStoredAuthUser = (): AuthUser | null => {
  try {
    const raw = localStorage.getItem('jjm_auth_user_data');
    if (!raw) return null;
    return JSON.parse(raw) as AuthUser;
  } catch {
    return null;
  }
};

export const setStoredAuthUser = (user: AuthUser | null) => {
  try {
    if (user) {
      localStorage.setItem('jjm_auth_user_data', JSON.stringify(user));
      localStorage.setItem('jjm_auth_user', user.email);
    } else {
      localStorage.removeItem('jjm_auth_user_data');
      localStorage.removeItem('jjm_auth_user');
    }
  } catch {}
};

export const clearAdminToken = () => {
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith('jjm_') && !k.startsWith('jjm_floor_collapsed_')) {
        keysToRemove.push(k);
      }
    }
    for (const k of keysToRemove) {
      localStorage.removeItem(k);
    }
    sessionStorage.clear();
  } catch {}
};

// ─── Axios Instance ──────────────────────────────────────────────────────────
export const api = axios.create({
  baseURL: `${getActiveBackendUrl()}/api`,
  timeout: 15000,
  withCredentials: true,
});

// Attach auth token to every request
api.interceptors.request.use((config) => {
  config.baseURL = `${getActiveBackendUrl()}/api`;
  const token = getAdminToken();
  if (token) {
    config.headers['Authorization'] = `Bearer ${token}`;
  }
  return config;
});

// Handle 401 vs 403 globally:
// - 401 clears session and returns to Login
// - 403 displays "You do not have access" and NEVER logs the user out
api.interceptors.response.use(
  (response) => response,
  (error) => {
    const status = error.response?.status;
    if (status === 401) {
      clearAdminToken();
      window.dispatchEvent(new Event('jjm:auth:expired'));
    } else if (status === 403) {
      const msg = error.response?.data?.message || 'You do not have access';
      window.dispatchEvent(new CustomEvent('jjm:auth:forbidden', { detail: msg }));
    }
    return Promise.reject(error);
  }
);

export const getBackendBaseUrl = () => getActiveBackendUrl();
