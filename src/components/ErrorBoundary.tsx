import { Component } from 'react';
import type { ErrorInfo, ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('LU Strangers UI error:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-dvh dot-grid-canvas flex items-center justify-center p-6">
          <div className="max-w-sm w-full bg-white dark:bg-[#121918] border border-[#dce4e1] dark:border-[#222e2b] rounded-3xl p-7 text-center shadow-sm">
            <h1 className="font-display text-xl font-bold text-[#0b3b2c] dark:text-[#f0f7f4]">
              Something went wrong
            </h1>
            <p className="mt-2 text-sm text-[#526962] dark:text-[#9cb2ab]">
              Your temporary session was cleared safely. Reload to start a fresh chat.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-5 min-h-[44px] px-6 py-2.5 rounded-2xl bg-[#0b6e4f] hover:bg-[#08583f] text-white text-sm font-semibold cursor-pointer"
            >
              Reload page
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
