/** Keeps a part that can't be drawn from taking the whole chat with it. */
import { Component, type ReactNode } from "react";

type Props = { children: ReactNode; instead: ReactNode };

export class Shield extends Component<Props, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override componentDidCatch(error: unknown) {
    console.error("[power-chat]", error);
  }

  override render() {
    return this.state.failed ? this.props.instead : this.props.children;
  }
}
