import React from 'react';
import { AlertTriangle, RotateCw } from './Icons.tsx';
import { clearChunkReloadFlag } from '../utils/lazyWithRetry.ts';

interface ErrorBoundaryProps {
  children: React.ReactNode;
  scopeLabel?: string;
  resetKeys?: ReadonlyArray<unknown>;
  onRetry?: () => void;
  onResetToSafe?: () => void;
  safeActionLabel?: string;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

function areResetKeysEqual(
  prevKeys: ReadonlyArray<unknown> = [],
  nextKeys: ReadonlyArray<unknown> = []
): boolean {
  if (prevKeys.length !== nextKeys.length) return false;
  for (let i = 0; i < prevKeys.length; i++) {
    if (!Object.is(prevKeys[i], nextKeys[i])) return false;
  }
  return true;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  public state: ErrorBoundaryState = {
    hasError: false,
    errorMessage: '',
  };

  public static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    const message =
      error instanceof Error
        ? error.message
        : typeof error === 'string'
          ? error
          : '页面组件渲染异常';
    return {
      hasError: true,
      errorMessage: message,
    };
  }

  public componentDidCatch(error: unknown, info: React.ErrorInfo): void {
    console.error(`[ErrorBoundary:${this.props.scopeLabel || 'app'}]`, error, info.componentStack);
  }

  public componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (
      this.state.hasError &&
      !areResetKeysEqual(prevProps.resetKeys, this.props.resetKeys)
    ) {
      this.setState({ hasError: false, errorMessage: '' });
    }
  }

  private handleRetry = (): void => {
    clearChunkReloadFlag();
    if (typeof window !== 'undefined') {
      window.location.reload();
    }
  };

  public render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const { scopeLabel = '页面模块', onResetToSafe, safeActionLabel = '返回盖章工作台' } =
      this.props;

    return (
      <div
        role="alert"
        data-testid="error-boundary-fallback"
        className="bg-white rounded-2xl border border-red-200 shadow-sm p-6 sm:p-8 max-w-xl mx-auto my-6 text-center space-y-4"
      >
        <div className="w-12 h-12 rounded-2xl bg-red-50 text-red-600 flex items-center justify-center mx-auto border border-red-100">
          <AlertTriangle className="w-6 h-6" />
        </div>

        <div className="space-y-1.5">
          <h2 className="text-base font-bold text-gray-900">
            {scopeLabel}加载或渲染遇到异常
          </h2>
          <p className="text-xs text-gray-600 leading-relaxed">
            已为您拦截异常防止整页白屏。您可以点击下方“重新加载此模块”，或刷新浏览器恢复最新版本。
          </p>
          {this.state.errorMessage && (
            <p className="text-[11px] font-mono text-red-700 bg-red-50/80 border border-red-100 rounded-lg px-3 py-1.5 break-all">
              {this.state.errorMessage}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
          <button
            type="button"
            onClick={this.handleRetry}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold shadow-xs transition-colors"
          >
            <RotateCw className="w-3.5 h-3.5" />
            <span>重新加载此模块</span>
          </button>

          {onResetToSafe && (
            <button
              type="button"
              onClick={() => {
                this.setState({ hasError: false, errorMessage: '' });
                onResetToSafe();
              }}
              className="px-4 py-2 rounded-xl bg-gray-100 hover:bg-gray-200 text-gray-800 text-xs font-semibold transition-colors"
            >
              {safeActionLabel}
            </button>
          )}

          <button
            type="button"
            onClick={() => window.location.reload()}
            className="px-4 py-2 rounded-xl bg-white hover:bg-gray-50 border border-gray-300 text-gray-700 text-xs font-semibold transition-colors"
          >
            刷新页面
          </button>
        </div>
      </div>
    );
  }
}
