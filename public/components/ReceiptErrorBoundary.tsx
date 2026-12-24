import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface ReceiptErrorBoundaryProps {
  children: React.ReactNode;
  resetKey?: string | number;
  title?: string;
}

interface ReceiptErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ReceiptErrorBoundary extends React.Component<
  ReceiptErrorBoundaryProps,
  ReceiptErrorBoundaryState
> {
  constructor(props: ReceiptErrorBoundaryProps) {
    super(props);
    this.state = {
      hasError: false,
      errorMessage: ''
    };
  }

  static getDerivedStateFromError(error: unknown): ReceiptErrorBoundaryState {
    let message = 'Unexpected receipt rendering error.';
    try {
      if (error instanceof Error) message = String(error.message || error.name || message);
      else if (typeof error === 'string') message = error;
    } catch {}
    return {
      hasError: true,
      errorMessage: message
    };
  }

  componentDidUpdate(prevProps: ReceiptErrorBoundaryProps) {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false, errorMessage: '' });
    }
  }

  componentDidCatch(error: unknown) {
    // Handled gracefully by fallback UI without crashing the workspace
    try {
      console.error('[ReceiptErrorBoundary]', (error as any)?.name || 'RENDER_ERROR');
    } catch {}
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          role="alert"
          className="bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-800 rounded-2xl p-6 space-y-3 text-xs"
        >
          <div className="flex items-start gap-3">
            <div className="p-2 rounded-xl bg-amber-50 dark:bg-amber-950/60 text-amber-600 dark:text-amber-300 shrink-0">
              <AlertTriangle className="w-4 h-4" />
            </div>
            <div className="space-y-1 min-w-0">
              <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                {this.props.title || 'Unable to render Bilingual Receipt preview'}
              </h4>
              <p className="text-slate-600 dark:text-slate-400 leading-relaxed">
                Some optional receipt or template fields could not be displayed cleanly. Your saved records remain intact.
              </p>
              {this.state.errorMessage && (
                <p className="font-mono text-[11px] text-amber-700 dark:text-amber-300 break-words">
                  {this.state.errorMessage}
                </p>
              )}
            </div>
          </div>
          <div className="flex items-center justify-end">
            <button
              type="button"
              onClick={() => this.setState({ hasError: false, errorMessage: '' })}
              className="px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 font-semibold text-slate-800 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Retry Preview</span>
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
