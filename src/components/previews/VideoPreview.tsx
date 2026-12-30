import { useRef } from 'react';
import { useAssignedSrc } from '../../hooks/useAssignedSrc';
import { useLoadFailure } from '../../hooks/useLoadFailure';
import { GenericPreview } from './GenericPreview';

interface VideoPreviewProps {
  readonly url: string;
  readonly contentType: string;
  readonly filename?: string;
  readonly onGone?: () => void;
}

export function VideoPreview({ url, contentType, filename = '', onGone }: VideoPreviewProps) {
  // Set when the file fails to load. The file is not fetched again; one HEAD tells why.
  const { reason, onError } = useLoadFailure(
    url,
    'the browser could not load or play this video.',
    onGone
  );
  const video = useRef<HTMLVideoElement>(null);
  useAssignedSrc(video, url);
  if (reason) {
    return <GenericPreview filename={filename} contentType={contentType} reason={reason} />;
  }
  return (
    <div className="bg-black rounded-lg overflow-hidden">
      {/* The file goes in `src`, not in a `<source>`: a file the browser cannot open raises
          `error` on the video itself, while a `<source>` of such a file stays silent in Chromium. */}
      <video
        controls
        ref={video}
        className="w-full max-h-[70vh]"
        preload="metadata"
        onError={onError}
      >
        <track kind="captions" />
        Your browser does not support the video tag.
      </video>
    </div>
  );
}
