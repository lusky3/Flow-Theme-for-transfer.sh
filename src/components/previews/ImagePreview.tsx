import { useRef, useState } from 'react';
import { ZoomIn, ZoomOut, RotateCw } from 'lucide-react';
import { useAssignedSrc } from '../../hooks/useAssignedSrc';
import { useLoadFailure } from '../../hooks/useLoadFailure';
import { GenericPreview } from './GenericPreview';

interface ImagePreviewProps {
  readonly url: string;
  readonly filename: string;
  readonly contentType?: string;
  readonly onGone?: () => void;
}

interface ImageViewerProps {
  readonly src: string;
  readonly filename: string;
  readonly onError?: () => void;
}

/** A picture with zoom and rotate. `src` is a server address or a `blob:` address made in the page. */
export function ImageViewer({ src, filename, onError }: ImageViewerProps) {
  const [scale, setScale] = useState(1);
  const [rotation, setRotation] = useState(0);
  const image = useRef<HTMLImageElement>(null);

  useAssignedSrc(image, src);

  const zoomIn = () => setScale((s) => Math.min(s + 0.25, 3));
  const zoomOut = () => setScale((s) => Math.max(s - 0.25, 0.5));
  const rotate = () => setRotation((r) => (r + 90) % 360);

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <button onClick={zoomOut} className="btn btn-ghost p-2" title="Zoom out">
          <ZoomOut className="w-4 h-4" />
        </button>
        <span className="text-sm text-gray-500">{Math.round(scale * 100)}%</span>
        <button onClick={zoomIn} className="btn btn-ghost p-2" title="Zoom in">
          <ZoomIn className="w-4 h-4" />
        </button>
        <button onClick={rotate} className="btn btn-ghost p-2" title="Rotate">
          <RotateCw className="w-4 h-4" />
        </button>
      </div>

      <div className="overflow-auto bg-gray-100 dark:bg-gray-900 rounded-lg p-4 max-h-[70vh]">
        <div className="flex items-center justify-center min-h-[200px]">
          <img
            ref={image}
            alt={filename}
            onError={onError}
            className="max-w-full transition-transform duration-200"
            style={{
              transform: `scale(${scale}) rotate(${rotation}deg)`,
            }}
          />
        </div>
      </div>
    </div>
  );
}

export function ImagePreview({ url, filename, contentType = '', onGone }: ImagePreviewProps) {
  // Set when the image fails to load. The file is not fetched again; one HEAD tells why.
  const { reason, onError } = useLoadFailure(
    url,
    'the browser could not load or show this image.',
    onGone
  );
  if (reason) {
    return <GenericPreview filename={filename} contentType={contentType} reason={reason} />;
  }
  return <ImageViewer src={url} filename={filename} onError={onError} />;
}
