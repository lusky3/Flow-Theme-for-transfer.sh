import { GenericPreview } from './GenericPreview';
import type { ViewerProps } from './registry';

/** Placeholder until the 3D viewer is added: the card, with the reason. */
export function ModelPreview({ filename, contentType }: ViewerProps) {
  return (
    <GenericPreview
      filename={filename}
      contentType={contentType}
      reason="this kind of file is not shown yet."
    />
  );
}
