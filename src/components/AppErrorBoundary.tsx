import React from 'react';

interface AppErrorBoundaryState {
  error: Error | null;
}

export class AppErrorBoundary extends React.Component<React.PropsWithChildren, AppErrorBoundaryState> {
  state: AppErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): AppErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('NYC Street Walker failed to render', error, info);
  }

  render() {
    if (!this.state.error) return this.props.children;

    return (
      <main className="flex min-h-screen items-center justify-center bg-gray-100 p-6 text-gray-900 dark:bg-gray-900 dark:text-white">
        <div className="max-w-lg rounded-2xl border border-red-200 bg-white p-6 shadow-xl dark:border-red-900 dark:bg-gray-800">
          <h1 className="text-lg font-bold">The map hit an unexpected error</h1>
          <p className="mt-2 text-sm text-gray-600 dark:text-gray-300">{this.state.error.message}</p>
          <button
            onClick={() => window.location.reload()}
            className="mt-4 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700"
          >
            Reload the app
          </button>
        </div>
      </main>
    );
  }
}
