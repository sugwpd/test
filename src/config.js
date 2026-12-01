import { DEFAULT_MATCH_THRESHOLD, clampThreshold } from './search.js';

export const THRESHOLD_STORAGE_KEY = 'offline-quiz.threshold';
export const APP_VERSION = '1.1.0';

function readStoredThreshold() {
  try {
    const value = localStorage.getItem(THRESHOLD_STORAGE_KEY);
    if (value == null) return null;
    const number = Number(value);
    return Number.isFinite(number) ? clampThreshold(number) : null;
  } catch {
    return null;
  }
}

export function loadThreshold() {
  const params = new URLSearchParams(window.location.search);
  if (params.has('threshold')) {
    const value = Number(params.get('threshold'));
    if (Number.isFinite(value)) return clampThreshold(value);
  }
  return readStoredThreshold() ?? DEFAULT_MATCH_THRESHOLD;
}

export function saveThreshold(value) {
  const clamped = clampThreshold(value);
  try {
    localStorage.setItem(THRESHOLD_STORAGE_KEY, String(clamped));
  } catch {
    // Storage can be unavailable in private windows; the in-memory value still works.
  }
  return clamped;
}

export function isLocalHost() {
  return ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname);
}

export function canUseServiceWorker() {
  return 'serviceWorker' in navigator
    && (window.isSecureContext || isLocalHost())
    && import.meta.env.PROD;
}
