import { Component, type ReactNode } from "react";

/** If a screen crashes, show a friendly message with a way back instead of a blank window. */
export default class ErrorBoundary extends Component<
  { children: ReactNode; onReset: () => void; resetKey: string },
  { error: Error | null }
> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidUpdate(prev: { resetKey: string }) {
    // Moving to another screen clears the error.
    if (prev.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: null });
  }

  componentDidCatch(error: Error) {
    console.error("Screen crashed:", error);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="crash">
        <h2>Something went wrong</h2>
        <p className="muted">This screen hit an error. Your library and progress are safe.</p>
        <code className="crash-detail">{this.state.error.message}</code>
        <button
          className="btn primary"
          onClick={() => {
            this.setState({ error: null });
            this.props.onReset();
          }}
        >
          Go back
        </button>
      </div>
    );
  }
}
