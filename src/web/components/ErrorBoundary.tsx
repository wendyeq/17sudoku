import { Component, type ErrorInfo, type ReactNode } from 'react';
import {
  KEY_DAILY_GAME,
  KEY_GAME,
  KEY_PLAYED,
  KEY_PLAYED_V2,
  KEY_SETTINGS,
  KEY_STATS,
} from '../state/persistence.ts';
import { getWebStorage } from '../storage/adapter.ts';

interface ErrorBoundaryProps {
  readonly children: ReactNode;
}

interface ErrorBoundaryState {
  readonly hasError: boolean;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  override state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[17sudoku] Unhandled render error:', error, info.componentStack);
  }

  private readonly handleReload = (): void => {
    window.location.reload();
  };

  private readonly handleResetAndReload = async (): Promise<void> => {
    try {
      const storage = getWebStorage().stateStorage;
      await Promise.all([
        storage.remove(KEY_GAME),
        storage.remove(KEY_DAILY_GAME),
        storage.remove(KEY_SETTINGS),
        storage.remove(KEY_STATS),
        storage.remove(KEY_PLAYED),
        storage.remove(KEY_PLAYED_V2),
      ]);
    } finally {
      window.location.reload();
    }
  };

  override render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }
    return (
      <div
        role="alert"
        style={{
          maxWidth: 420,
          margin: '48px auto',
          padding: 24,
          borderRadius: 12,
          border: '1px solid var(--border-subtle, #d4d4d8)',
          background: 'var(--bg-elevated, #ffffff)',
          color: 'var(--text-primary, #18181b)',
          textAlign: 'center',
          fontFamily: 'system-ui, sans-serif',
        }}
      >
        <h2 style={{ margin: '0 0 8px', fontSize: 18 }}>界面发生异常</h2>
        <p style={{ margin: '0 0 16px', fontSize: 14, opacity: 0.8 }}>
          可能是本地存档数据异常导致渲染失败，可尝试刷新或重置当前存档。
        </p>
        <div style={{ display: 'flex', gap: 10, justifyContent: 'center' }}>
          <button type="button" onClick={this.handleReload} style={{ padding: '8px 14px' }}>
            刷新重试
          </button>
          <button
            type="button"
            onClick={() => void this.handleResetAndReload()}
            style={{ padding: '8px 14px' }}
          >
            重置存档并刷新
          </button>
        </div>
      </div>
    );
  }
}
