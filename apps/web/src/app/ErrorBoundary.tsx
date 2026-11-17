import { Component, type ReactNode } from "react";

export class ErrorBoundary extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError(): { failed: boolean } { return { failed: true }; }
  override render() { return this.state.failed ? this.props.fallback : this.props.children; }
}

export function GraphicsFallback({ toDebugger }: { toDebugger: () => void }) {
  return <section className="panel world" aria-label="3D world"><div className="world-fallback" role="alert">
    <p>The 3D view could not start. A browser with WebGL 2 is required.</p>
    <button type="button" className="btn" onClick={toDebugger}>Go to the 2D view</button>
  </div></section>;
}
