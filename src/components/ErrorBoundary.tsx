import { Component, type ComponentType, type ReactNode } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { Button } from './ui';
import s from './ErrorBoundary.module.css';

type Props = { resetKey: string; fallback: ReactNode; children: ReactNode };

class Boundary extends Component<Props, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidUpdate(previous: Props) {
    // Moving to another page tries again without a full reload.
    if (this.state.failed && previous.resetKey !== this.props.resetKey) this.setState({ failed: false });
  }

  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

function Reload() {
  return <Button onClick={() => window.location.reload()}>Reload</Button>;
}

/** Last resort: covers sign-in pages and a failing sidebar or header. */
export function AppErrorBoundary({ children }: { children: ReactNode }) {
  const { key } = useLocation();
  return (
    <Boundary resetKey={key} fallback={<main className={s.app} role="alert"><h1>Something went wrong</h1><Reload /></main>}>
      {children}
    </Boundary>
  );
}

/** Keeps the workspace sidebar usable when a page fails to render. */
export function PageErrorBoundary({ layout: Layout }: { layout: ComponentType<{ title: string; children: ReactNode }> }) {
  const { key } = useLocation();
  return (
    <Boundary resetKey={key} fallback={
      <Layout title="Something went wrong">
        <div className={s.page} role="alert"><p>This page could not be shown.</p><Reload /></div>
      </Layout>
    }>
      <Outlet />
    </Boundary>
  );
}
