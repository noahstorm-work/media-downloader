import { Component, type ErrorInfo, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import i18n from "@/lib/i18n";

interface Props {
  children: ReactNode;
}

interface State {
  error: Error | null;
}

/**
 * A single bad queue entry or settings value must not blank the whole app.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error("UI error:", error, info.componentStack);
  }

  render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;

    return (
      <div className="flex h-screen items-center justify-center p-8">
        <div
          role="alert"
          className="border-border bg-card max-w-md space-y-3 rounded-lg border p-6 text-center"
        >
          <h1 className="text-lg font-semibold">{i18n.t("error.title")}</h1>
          <p className="text-muted-foreground text-sm">{error.message}</p>
          <Button
            variant="outline"
            onClick={() => this.setState({ error: null })}
          >
            {i18n.t("error.retry")}
          </Button>
        </div>
      </div>
    );
  }
}
