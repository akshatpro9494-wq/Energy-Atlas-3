import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';
import { formatFirebaseError, tryParseFirestoreErrorInfo } from '../lib/firestoreErrors';

interface ErrorBoundaryProps {
  children: React.ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: unknown;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return { hasError: true, error };
  }

  componentDidCatch(error: unknown): void {
    // Error is already logged via handleFirestoreError when originating from Firestore.
    if (!tryParseFirestoreErrorInfo(error)) {
      console.error('Unexpected application error:', error);
    }
  }

  handleReset = () => {
    this.setState({ hasError: false, error: null });
    if (typeof window !== 'undefined') {
      window.location.reload();
    }
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const message = formatFirebaseError(
      this.state.error,
      'An unexpected error interrupted WattWise. Reload the page to continue.'
    );
    const firestoreInfo = tryParseFirestoreErrorInfo(this.state.error);

    return (
      <div className="min-h-screen bg-[#F4F3EC] text-[#222925] flex items-center justify-center p-6">
        <div
          role="alert"
          className="max-w-md w-full bg-[#FFFFFF] border border-[#D8DED3] rounded-[10px] p-6 sm:p-8 space-y-4"
        >
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-[#991B1B] shrink-0 mt-0.5" aria-hidden="true" />
            <div className="space-y-1">
              <h1 className="text-lg font-semibold text-[#193C31]">Something went wrong</h1>
              <p className="text-sm text-[#586B60] leading-relaxed">{message}</p>
            </div>
          </div>

          {firestoreInfo?.path && (
            <p className="text-xs text-[#586B60] bg-[#F4F3EC] border border-[#D8DED3] rounded-[6px] px-3 py-2 font-mono break-all">
              {firestoreInfo.operationType.toUpperCase()} · {firestoreInfo.path}
            </p>
          )}

          <button
            type="button"
            onClick={this.handleReset}
            className="min-h-[44px] px-4 rounded-[8px] bg-[#193C31] text-[#FFFFFF] text-sm font-medium inline-flex items-center gap-2 hover:bg-[#222925] transition-colors"
          >
            <RotateCcw className="w-4 h-4" aria-hidden="true" />
            <span>Reload WattWise</span>
          </button>
        </div>
      </div>
    );
  }
}
