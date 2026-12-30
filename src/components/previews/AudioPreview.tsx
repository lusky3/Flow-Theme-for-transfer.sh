import { useRef, useState } from 'react';
import { Music } from 'lucide-react';
import { useAssignedSrc } from '../../hooks/useAssignedSrc';
import { GenericPreview } from './GenericPreview';

interface AudioPreviewProps {
  readonly url: string;
  readonly filename: string;
  readonly contentType?: string;
}

export function AudioPreview({ url, filename, contentType = '' }: AudioPreviewProps) {
  // Set when the browser cannot play the file. The file is not fetched again.
  const [failed, setFailed] = useState(false);
  const audio = useRef<HTMLAudioElement>(null);
  useAssignedSrc(audio, url);
  if (failed) {
    return (
      <GenericPreview
        filename={filename}
        contentType={contentType}
        reason="the browser could not load or play this audio file."
      />
    );
  }
  return (
    <div className="bg-gray-100 dark:bg-gray-900 rounded-lg p-8">
      <div className="flex flex-col items-center gap-6">
        <div className="w-32 h-32 bg-gray-200 dark:bg-gray-800 rounded-full flex items-center justify-center">
          <Music className="w-16 h-16 text-gray-400" />
        </div>

        <p className="font-medium text-center break-all">{filename}</p>

        <audio
          controls
          ref={audio}
          className="w-full max-w-md"
          onError={() => {
            setFailed(true);
          }}
        >
          <track kind="captions" />
          Your browser does not support the audio element.
        </audio>
      </div>
    </div>
  );
}
