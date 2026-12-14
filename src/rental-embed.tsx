import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { AppErrorFallback } from './components/AppErrorBoundary';

let mountedRoot: Root | null = null;
let mountedElement: HTMLElement | null = null;

function isPublicSupabaseKeyShape(key: string): boolean {
  const clean = String(key || '').trim();
  if (!clean) return false;
  if (clean.startsWith('sb_publishable_')) return true;
  try {
    const parts = clean.split('.');
    if (parts.length < 2) return false;
    const payload = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(atob(payload)).role === 'anon';
  } catch {
    return false;
  }
}

export function isEmbedSupabaseConfigured(env?: Record<string, unknown>): boolean {
  const source = env || ((import.meta as any)?.env as Record<string, unknown>) || {};
  const url = String(source.VITE_SUPABASE_URL || '').trim();
  const anon = String(source.VITE_SUPABASE_ANON_KEY || '').trim();
  return Boolean(url && isPublicSupabaseKeyShape(anon));
}

function hasRuntimeSupabaseOrDemo(): boolean {
  if (isEmbedSupabaseConfigured()) return true;
  if (typeof window === 'undefined') return false;
  const w = window as any;
  if (w.__forecasterClientDemoMode === true) return true;
  const bridge = w.ForecasterSupabase;
  if (bridge && typeof bridge.isConfigured === 'function' && bridge.isConfigured()) {
    return true;
  }
  return Boolean(bridge && bridge.URL && isPublicSupabaseKeyShape(bridge.ANON_KEY));
}

function renderEmbedFallback(root: Root, error: unknown, targetEl: HTMLElement) {
  root.render(
    <AppErrorFallback
      error={error}
      onReset={() => {
        void mountRentalSuiteEmbed(targetEl);
      }}
      resetLabel="Retry Suite"
    />
  );
}

export async function mountRentalSuiteEmbed(target?: HTMLElement | null): Promise<boolean> {
  if (typeof document === 'undefined') return false;
  const el = target || document.getElementById('rental-suite-embed-root');
  if (!el) return false;

  if (!mountedRoot || mountedElement !== el) {
    mountedRoot = createRoot(el);
    mountedElement = el;
  }

  if (!hasRuntimeSupabaseOrDemo()) {
    renderEmbedFallback(
      mountedRoot,
      new Error(
        'Property & Bilingual Receipt Suite could not initialize because Supabase configuration is unavailable.'
      ),
      el
    );
    return false;
  }

  try {
    const { RentalSuiteEmbed } = await import('./components/RentalSuiteEmbed');
    mountedRoot.render(<RentalSuiteEmbed />);
    return true;
  } catch (error: unknown) {
    console.error('[rental-embed] Failed to mount Property Suite embed:', (error as any)?.name || 'MOUNT_ERROR');
    renderEmbedFallback(mountedRoot, error, el);
    return false;
  }
}

if (typeof window !== 'undefined') {
  (window as any).__mountForecasterRentalEmbed = mountRentalSuiteEmbed;
}

if (typeof document !== 'undefined') {
  const shouldAutoMountFromUrl = () => {
    try {
      const params = new URLSearchParams(window.location.search);
      const v = (params.get('view') || '').trim().toLowerCase();
      const tab = (params.get('tab') || '').trim().toLowerCase();
      return v === 'rentals' && Boolean(tab) && tab !== 'register';
    } catch {
      return false;
    }
  };
  if (shouldAutoMountFromUrl()) {
    const autoMount = () => {
      const el = document.getElementById('rental-suite-embed-root');
      if (el) {
        void mountRentalSuiteEmbed(el);
      }
    };
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', autoMount, { once: true });
    } else {
      autoMount();
    }
  }
}
