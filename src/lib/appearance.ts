'use client';

import { useCallback, useEffect, useState } from 'react';

export type QueueDensity = 'comfortable' | 'compact';

export interface AppearanceSettings {
  density: QueueDensity;
  defaultSummaryCollapsed: boolean;
  reducedMotion: boolean;
}

const STORAGE_KEY = 'relay_appearance_v1';
const EVENT_NAME = 'relay-appearance-changed';

export const DEFAULT_APPEARANCE: AppearanceSettings = {
  density: 'comfortable',
  defaultSummaryCollapsed: false,
  reducedMotion: false,
};

function readStoredAppearance(): AppearanceSettings {
  if (typeof window === 'undefined') return DEFAULT_APPEARANCE;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_APPEARANCE;
    const parsed = JSON.parse(raw) as Partial<AppearanceSettings>;
    return {
      density: parsed.density === 'compact' ? 'compact' : 'comfortable',
      defaultSummaryCollapsed: Boolean(parsed.defaultSummaryCollapsed),
      reducedMotion: Boolean(parsed.reducedMotion),
    };
  } catch {
    return DEFAULT_APPEARANCE;
  }
}

export function saveAppearanceSettings(next: AppearanceSettings) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    window.dispatchEvent(new CustomEvent<AppearanceSettings>(EVENT_NAME, { detail: next }));
  } catch {
    // ignore storage quota failure
  }
}

export function useAppearanceSettings() {
  const [appearance, setAppearance] = useState<AppearanceSettings>(DEFAULT_APPEARANCE);

  useEffect(() => {
    setAppearance(readStoredAppearance());
    const onCustom = (e: Event) => {
      const ce = e as CustomEvent<AppearanceSettings>;
      if (ce.detail) setAppearance(ce.detail);
      else setAppearance(readStoredAppearance());
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY) setAppearance(readStoredAppearance());
    };
    window.addEventListener(EVENT_NAME, onCustom);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(EVENT_NAME, onCustom);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const updateAppearance = useCallback((patch: Partial<AppearanceSettings>) => {
    setAppearance((prev) => {
      const next = { ...prev, ...patch };
      saveAppearanceSettings(next);
      return next;
    });
  }, []);

  return { appearance, updateAppearance };
}
