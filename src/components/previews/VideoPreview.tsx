import { useRef, useState } from 'react';
import { useAssignedSrc } from '../../hooks/useAssignedSrc';
import { GenericPreview } from './GenericPreview';

interface VideoPreviewProps {
  readonly url: string;
  readonly contentType: string;
  readonly filename?: string;
}

export function VideoPreview({ url, contentType, filename = '' }: VideoPreviewProps) {
  // Set when the browser cannot play the file (AVI, some MKV). The file is not fetched again.
  const [failed, setFailed] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  useAssignedSrc(video, url);
  if (failed) {
    return (
      <GenericPreview
        filename={filename}
        contentType={contentType}
        reason="the browser could not load or play this video."
      />
    );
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
        onError={() => {
          setFailed(true);
        }}
      >
        <track kind="captions" />
        Your browser does not support the video tag.
      </video>
    </div>
  );
}
