import { Component, lazy, Suspense, type ReactNode } from 'react';
import type { PreviewKind } from '../../lib/preview';
import { GenericPreview } from './GenericPreview';
import { PreviewLoading } from './PreviewContainer';
import { VIEWERS, viewerFor, type ViewerProps } from './registry';

const ImageViewer = lazy(VIEWERS.image.load);
const VideoViewer = lazy(VIEWERS.video.load);
const AudioViewer = lazy(VIEWERS.audio.load);
const CodeViewer = lazy(VIEWERS.code.load);
const MarkdownViewer = lazy(VIEWERS.markdown.load);
const TableViewer = lazy(VIEWERS.table.load);
const NotebookViewer = lazy(VIEWERS.notebook.load);
const PdfViewer = lazy(VIEWERS.pdf.load);
const PhotoViewer = lazy(VIEWERS.photo.load);
const WordViewer = lazy(VIEWERS.word.load);
const SheetViewer = lazy(VIEWERS.sheet.load);
const FontViewer = lazy(VIEWERS.font.load);
const ModelViewer = lazy(VIEWERS.model.load);
const ArchiveViewer = lazy(VIEWERS.archive.load);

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

/** The registered viewer for a kind. Each is declared above, once, so none is created while rendering. */
function Viewer({ kind, ...props }: PreviewViewerProps) {
  switch (kind) {
    case 'image':
      return <ImageViewer {...props} />;
    case 'video':
      return <VideoViewer {...props} />;
    case 'audio':
      return <AudioViewer {...props} />;
    case 'code':
      return <CodeViewer {...props} />;
    case 'markdown':
      return <MarkdownViewer {...props} />;
    case 'table':
      return <TableViewer {...props} />;
    case 'notebook':
      return <NotebookViewer {...props} />;
    case 'pdf':
      return <PdfViewer {...props} />;
    case 'photo':
      return <PhotoViewer {...props} />;
    case 'word':
      return <WordViewer {...props} />;
    case 'sheet':
      return <SheetViewer {...props} />;
    case 'font':
      return <FontViewer {...props} />;
    case 'model':
      return <ModelViewer {...props} />;
    case 'archive':
      return <ArchiveViewer {...props} />;
    default:
      return null;
  }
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
