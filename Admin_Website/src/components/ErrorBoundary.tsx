import React from 'react';
import { AlertTriangle, RotateCcw, X } from 'lucide-react';

export interface ErrorBoundaryProps {
  children: React.ReactNode;
  resetKey?: string | number;
  scopeLabel?: string;
  isModal?: boolean;
  onClose?: () => void;
  onRetry?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
}

/**
 * Reusable React ErrorBoundary for pages and modals.
 * Resets automatically when `resetKey` changes (e.g., on route/tab/modal target changes).
 */
export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo): void {
    console.error(`[ErrorBoundary:${this.props.scopeLabel || 'UI'}]`, error, errorInfo);
  }

  componentDidUpdate(prevProps: Readonly<ErrorBoundaryProps>): void {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false, error: null });
    }
  }

  private handleRetry = () => {
    this.setState({ hasError: false, error: null });
    this.props.onRetry?.();
  };

  private handleClose = () => {
    this.setState({ hasError: false, error: null });
    this.props.onClose?.();
  };

  render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const title = this.props.scopeLabel
      ? `Something went wrong in ${this.props.scopeLabel}`
      : 'Something went wrong';
    const message =
      this.state.error?.message || 'An unexpected rendering error occurred.';

    if (this.props.isModal) {
      return (
        <div
          className="modal-overlay"
          style={{ zIndex: 1300 }}
          role="alertdialog"
          aria-modal="true"
          onClick={this.props.onClose ? this.handleClose : undefined}
        >
          <div
            className="modal-content"
            style={{ maxWidth: '460px' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <div
                  style={{
                    width: '34px',
                    height: '34px',
                    borderRadius: '8px',
                    backgroundColor: '#FEE2E2',
                    color: '#B91C1C',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <AlertTriangle size={18} />
                </div>
                <h3 style={{ fontSize: '15px', fontWeight: 700, color: 'var(--dark)', margin: 0 }}>
                  {title}
                </h3>
              </div>
              {this.props.onClose && (
                <button
                  type="button"
                  className="btn-ghost"
                  onClick={this.handleClose}
                  aria-label="Close"
                  style={{ padding: '6px' }}
                >
                  <X size={18} />
                </button>
              )}
            </div>

            <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <p style={{ fontSize: '13px', color: 'var(--text-main)', margin: 0 }}>
                This popup encountered an error, but the rest of the admin panel remains active.
              </p>
              <div
                style={{
                  padding: '10px 12px',
                  borderRadius: '8px',
                  backgroundColor: '#FEE2E2',
                  border: '1px solid #FECACA',
                  color: '#991B1B',
                  fontSize: '12px',
                  fontFamily: 'monospace',
                  wordBreak: 'break-word',
                }}
              >
                {message}
              </div>
            </div>

            <div className="modal-footer">
              {this.props.onClose && (
                <button type="button" className="btn btn-outline btn-sm" onClick={this.handleClose}>
                  Close
                </button>
              )}
              <button type="button" className="btn btn-primary btn-sm" onClick={this.handleRetry}>
                <RotateCcw size={13} />
                <span>Retry</span>
              </button>
            </div>
          </div>
        </div>
      );
    }

    return (
      <div style={{ padding: '28px' }}>
        <div
          className="card"
          role="alert"
          style={{
            maxWidth: '640px',
            margin: '24px auto',
            padding: '24px',
            borderColor: '#FECACA',
            display: 'flex',
            flexDirection: 'column',
            gap: '14px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <div
              style={{
                width: '40px',
                height: '40px',
                borderRadius: '10px',
                backgroundColor: '#FEE2E2',
                color: '#B91C1C',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              <AlertTriangle size={20} />
            </div>
            <div>
              <h2 style={{ fontSize: '17px', fontWeight: 700, color: 'var(--dark)', margin: 0 }}>
                {title}
              </h2>
              <p style={{ fontSize: '12px', color: 'var(--text-secondary)', margin: '2px 0 0' }}>
                Use Retry below or switch pages using the sidebar.
              </p>
            </div>
          </div>

          <div
            style={{
              padding: '12px',
              borderRadius: '8px',
              backgroundColor: '#FEE2E2',
              border: '1px solid #FECACA',
              color: '#991B1B',
              fontSize: '12px',
              fontFamily: 'monospace',
              wordBreak: 'break-word',
            }}
          >
            {message}
          </div>

          <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-primary btn-sm" onClick={this.handleRetry}>
              <RotateCcw size={14} />
              <span>Retry</span>
            </button>
            {this.props.onClose && (
              <button type="button" className="btn btn-outline btn-sm" onClick={this.handleClose}>
                Close
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }
}
