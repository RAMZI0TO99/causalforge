import { Component, type ErrorInfo, type ReactNode } from "react";

interface Props {
  label: string;
  children: ReactNode;
}

interface State {
  hasError: boolean;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(`[ErrorBoundary:${this.props.label}]`, error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="panel" role="alert">
          <h2 className="panel-title">{this.props.label} unavailable</h2>
          <p className="critic-body">
            This visualization encountered a rendering error. Resetting the view usually recovers it.
          </p>
          <button
            type="button"
            className="btn-secondary"
            onClick={() => this.setState({ hasError: false })}
          >
            Reload section
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
