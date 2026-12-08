import React from 'react';

/**
 * Top-level safety net. Anything thrown while rendering (or while loading the app
 * modules in main.tsx) lands here instead of leaving a blank white page.
 *
 * The fallback is deliberately dependency-free: no icons, no translations, no context,
 * no Tailwind classes. It only uses inline styles and plain strings, so it cannot throw
 * for the same reasons the app tree might.
 */

function describeError(error: unknown): { message: string; stack: string } {
  try {
    if (error instanceof Error) {
      return { message: String(error.message || error.name || 'Error'), stack: String(error.stack || '') };
    }
    if (typeof error === 'string') return { message: error, stack: '' };
    if (error && typeof error === 'object') {
      const anyErr = error as { message?: unknown; stack?: unknown };
      return {
        message: String(anyErr.message ?? JSON.stringify(error)),
        stack: String(anyErr.stack ?? '')
      };
    }
    return { message: String(error ?? 'Unknown error'), stack: '' };
  } catch {
    return { message: 'Unreadable error object.', stack: '' };
  }
}

const S = {
  wrap: {
    minHeight: '100vh',
    boxSizing: 'border-box',
    padding: '24px 16px',
    background: '#f8fafc',
    color: '#0f172a',
    fontFamily: 'system-ui, -apple-system, Segoe UI, sans-serif'
  } as React.CSSProperties,
  card: {
    maxWidth: 820,
    margin: '0 auto',
    background: '#ffffff',
    border: '1px solid #fca5a5',
    borderRadius: 16,
    padding: 24
  } as React.CSSProperties,
  h1: { margin: '0 0 8px', fontSize: 18, fontWeight: 800 } as React.CSSProperties,
  p: { margin: '0 0 12px', fontSize: 13, lineHeight: 1.5, color: '#475569' } as React.CSSProperties,
  msg: {
    margin: '0 0 12px',
    padding: 12,
    borderRadius: 10,
    background: '#fef2f2',
    color: '#991b1b',
    fontFamily: 'ui-monospace, Menlo, Consolas, monospace',
    fontSize: 12,
    wordBreak: 'break-word'
  } as React.CSSProperties,
  stack: {
    margin: '0 0 16px',
    padding: 12,
    borderRadius: 10,
    background: '#f1f5f9',
    color: '#334155',
    fontFamily: 'ui-monospace, Menlo, Consolas, monospace',
    fontSize: 11,
    maxHeight: 280,
    overflow: 'auto',
    whiteSpace: 'pre-wrap',
    wordBreak: 'break-word'
  } as React.CSSProperties,
  row: { display: 'flex', gap: 8, flexWrap: 'wrap' } as React.CSSProperties,
  btnPrimary: {
    padding: '9px 16px',
    borderRadius: 10,
    border: 'none',
    background: '#2563eb',
    color: '#ffffff',
    fontWeight: 700,
    fontSize: 12,
    cursor: 'pointer'
  } as React.CSSProperties,
  btn: {
    padding: '9px 16px',
    borderRadius: 10,
    border: '1px solid #cbd5e1',
    background: '#ffffff',
    color: '#0f172a',
    fontWeight: 700,
    fontSize: 12,
    cursor: 'pointer'
  } as React.CSSProperties
};

export const AppErrorFallback: React.FC<{
  error: unknown;
  componentStack?: string;
  onReset: () => void;
  resetLabel?: string;
}> = ({ error, componentStack, onReset, resetLabel = 'Reset View' }) => {
  const { message, stack } = describeError(error);
  const details = [stack, componentStack ? `\nComponent stack:${componentStack}` : ''].join('').trim();
  return (
    <div role="alert" style={S.wrap}>
      <div style={S.card}>
        <h1 style={S.h1}>Something went wrong while displaying this page</h1>
        <p style={S.p}>
          Your saved data was not changed. Use Reset View to try again, or Reload to restart the page.
        </p>
        <div style={S.msg}>{message}</div>
        {details ? <pre style={S.stack}>{details}</pre> : null}
        <div style={S.row}>
          <button type="button" style={S.btnPrimary} onClick={onReset}>
            {resetLabel}
          </button>
          <button type="button" style={S.btn} onClick={() => window.location.reload()}>
            Reload
          </button>
        </div>
      </div>
    </div>
  );
};

interface AppErrorBoundaryState {
  error: unknown;
  hasError: boolean;
  componentStack: string;
}

export class AppErrorBoundary extends React.Component<{ children: React.ReactNode }, AppErrorBoundaryState> {
  state: AppErrorBoundaryState = { error: null, hasError: false, componentStack: '' };

  static getDerivedStateFromError(error: unknown): Partial<AppErrorBoundaryState> {
    return { error, hasError: true };
  }

  componentDidCatch(error: unknown, info: React.ErrorInfo) {
    try {
      console.error('[AppErrorBoundary] Unhandled render error:', error, info?.componentStack);
    } catch {}
    this.setState({ componentStack: String(info?.componentStack || '') });
  }

  private reset = () => {
    try {
      // Drop deep-link state so a bad tab/selection cannot immediately re-trigger the error.
      if (window.location.hash) {
        window.history.replaceState(null, '', window.location.pathname + window.location.search);
      }
    } catch {}
    this.setState({ error: null, hasError: false, componentStack: '' });
  };

  render() {
    if (this.state.hasError) {
      return (
        <AppErrorFallback
          error={this.state.error}
          componentStack={this.state.componentStack}
          onReset={this.reset}
        />
      );
    }
    return this.props.children;
  }
}
