import { Component, lazy, Suspense, type ComponentType, type ReactNode } from 'react';
import type { PreviewKind } from '../../lib/preview';
import { GenericPreview } from './GenericPreview';
import { PreviewLoading } from './PreviewContainer';
import { VIEWERS, type ViewerProps } from './registry';

const LAZY = Object.fromEntries(
  Object.entries(VIEWERS).map(([kind, spec]) => [kind, lazy(spec.load)])
) as Record<string, ComponentType<ViewerProps>>;

interface BoundaryProps {
  readonly fallback: ReactNode;
  readonly children: ReactNode;
}

/** A viewer whose code failed to load, or that throws while it renders, becomes the plain card. */
export class ViewerBoundary extends Component<BoundaryProps, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

interface PreviewViewerProps extends ViewerProps {
  readonly kind: PreviewKind;
}

/** Shows the viewer the registry names for this kind, loading its code first. */
export function PreviewViewer({ kind, ...props }: PreviewViewerProps) {
  const Viewer = kind === 'generic' ? undefined : LAZY[kind];
  const card = (
    <GenericPreview
      filename={props.filename}
      contentType={props.contentType}
      reason={Viewer ? 'the viewer failed to load or run.' : undefined}
    />
  );
  if (!Viewer) return card;
  return (
    <ViewerBoundary key={kind} fallback={card}>
      <Suspense fallback={<PreviewLoading variant={kind === 'code' ? 'dark' : 'default'} />}>
        <Viewer {...props} />
      </Suspense>
    </ViewerBoundary>
  );
}
