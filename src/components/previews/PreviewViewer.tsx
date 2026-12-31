import { Component, lazy, Suspense, type ComponentType, type ReactNode } from 'react';
import type { PreviewKind } from '../../lib/preview';
import { GenericPreview } from './GenericPreview';
import { PreviewLoading } from './PreviewContainer';
import { VIEWERS, viewerFor, type ViewerProps } from './registry';

/** The viewers, each made once here so that none is created while rendering. Their code loads on demand. */
const COMPONENTS: Record<keyof typeof VIEWERS, ComponentType<ViewerProps>> = {
  image: lazy(VIEWERS.image.load),
  video: lazy(VIEWERS.video.load),
  audio: lazy(VIEWERS.audio.load),
  code: lazy(VIEWERS.code.load),
  markdown: lazy(VIEWERS.markdown.load),
  table: lazy(VIEWERS.table.load),
  notebook: lazy(VIEWERS.notebook.load),
  pdf: lazy(VIEWERS.pdf.load),
  photo: lazy(VIEWERS.photo.load),
  word: lazy(VIEWERS.word.load),
  sheet: lazy(VIEWERS.sheet.load),
  font: lazy(VIEWERS.font.load),
  model: lazy(VIEWERS.model.load),
  archive: lazy(VIEWERS.archive.load),
};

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

/** The registered viewer for a kind. */
function Viewer({ kind, ...props }: PreviewViewerProps) {
  if (kind === 'generic') return null;
  const Registered = COMPONENTS[kind];
  return <Registered {...props} />;
}

/** Shows the viewer the registry names for this kind, loading its code first. */
export function PreviewViewer(props: PreviewViewerProps) {
  const { kind } = props;
  const known = viewerFor(kind) !== null;
  const card = (
    <GenericPreview
      filename={props.filename}
      contentType={props.contentType}
      reason={known ? 'the viewer failed to load or run.' : undefined}
    />
  );
  if (!known) return card;
  return (
    <ViewerBoundary key={kind} fallback={card}>
      <Suspense fallback={<PreviewLoading variant={kind === 'code' ? 'dark' : 'default'} />}>
        <Viewer {...props} />
      </Suspense>
    </ViewerBoundary>
  );
}
