import { useEffect, useId, useState } from 'react';
import { useLoadBody } from '../../hooks/useLoadBody';
import {
  ALPHABET_LOWER,
  ALPHABET_UPPER,
  DEFAULT_TEXT,
  DIGITS,
  FontError,
  MAX_SAMPLE_CHARS,
  PUNCTUATION,
  SAMPLE_SIZES,
  SENTENCE,
  fontReason,
  limitSample,
  loadFont,
  randomFamily,
} from '../../lib/font';
import { MAX_FONT_BYTES } from '../../lib/preview';
import { GenericPreview } from './GenericPreview';
import { PreviewContainer, PreviewLoading } from './PreviewContainer';
import type { ViewerProps } from './registry';

const TOO_BIG = `this font is larger than ${MAX_FONT_BYTES / (1024 * 1024)} MB.`;

type FontState =
  | { readonly status: 'working' }
  | { readonly status: 'ready'; readonly family: string }
  | { readonly status: 'failed'; readonly reason: string };

/**
 * Gives the bytes to the browser as a font with a name of its own, and takes it away again when the
 * viewer closes or the bytes change. Nothing is shown for a font that finished loading after that.
 */
function useFont(bytes: Uint8Array): FontState {
  const [done, setDone] = useState<{ bytes: Uint8Array; state: FontState } | null>(null);
  useEffect(() => {
    let stopped = false;
    let release: (() => void) | undefined;
    loadFont(bytes, randomFamily()).then(
      (font) => {
        release = font.release;
        if (stopped) release();
        else setDone({ bytes, state: { status: 'ready', family: font.family } });
      },
      (error: unknown) => {
        if (stopped) return;
        const code = error instanceof FontError ? error.code : 'damaged';
        setDone({ bytes, state: { status: 'failed', reason: fontReason(code) } });
      }
    );
    return () => {
      stopped = true;
      release?.();
    };
  }, [bytes]);
  return done?.bytes === bytes ? done.state : { status: 'working' };
}

interface SampleProps {
  readonly family: string;
  readonly label: string;
  readonly text: string;
  readonly size?: number;
}

/** One line of sample text in the font. A missing character is shown in the page's own font. */
function Sample({ family, label, text, size = 24 }: SampleProps) {
  return (
    <section aria-label={label} className="min-w-0">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
        {label}
      </h3>
      <p
        className="break-words text-gray-900 dark:text-gray-100"
        style={{ fontFamily: `"${family}", sans-serif`, fontSize: `${size}px`, lineHeight: 1.3 }}
      >
        {text}
      </p>
    </section>
  );
}

function FontView({ family, filename }: { readonly family: string; readonly filename: string }) {
  const [text, setText] = useState(DEFAULT_TEXT);
  const inputId = useId();
  return (
    <PreviewContainer variant="bordered" className="min-w-0 max-w-full space-y-6 p-4 sm:p-8">
      <Sample family={family} label="Uppercase" text={ALPHABET_UPPER} size={32} />
      <Sample family={family} label="Lowercase" text={ALPHABET_LOWER} size={32} />
      <Sample family={family} label="Digits" text={DIGITS} size={32} />
      <Sample family={family} label="Punctuation" text={PUNCTUATION} size={28} />
      <div className="space-y-3">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
          Sample sentence
        </h3>
        {SAMPLE_SIZES.map((size) => (
          <p
            key={size}
            aria-label={`${SENTENCE} at ${size} pixels`}
            className="break-words text-gray-900 dark:text-gray-100"
            style={{
              fontFamily: `"${family}", sans-serif`,
              fontSize: `${size}px`,
              lineHeight: 1.3,
            }}
          >
            {SENTENCE}
          </p>
        ))}
      </div>
      <div className="space-y-2">
        <label htmlFor={inputId} className="block text-sm font-medium">
          Type your own text
        </label>
        <input
          id={inputId}
          type="text"
          value={text}
          maxLength={MAX_SAMPLE_CHARS}
          onChange={(event) => {
            setText(limitSample(event.target.value));
          }}
          className="w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-base dark:border-gray-700 dark:bg-gray-950"
        />
        <p
          aria-label={`Your text in ${filename}`}
          className="min-h-[1.5em] break-words text-gray-900 dark:text-gray-100"
          style={{ fontFamily: `"${family}", sans-serif`, fontSize: '36px', lineHeight: 1.3 }}
        >
          {text}
        </p>
      </div>
    </PreviewContainer>
  );
}

type ViewerFileProps = Pick<ViewerProps, 'filename' | 'contentType'>;

function Loaded({ bytes, filename, contentType }: ViewerFileProps & { bytes: Uint8Array }) {
  const state = useFont(bytes);
  if (state.status === 'working') return <PreviewLoading />;
  if (state.status === 'failed') {
    return <GenericPreview filename={filename} contentType={contentType} reason={state.reason} />;
  }
  return <FontView family={state.family} filename={filename} />;
}

/**
 * A font file (`.ttf`, `.otf`, `.woff`, `.woff2`) loaded with one GET into the browser's own font
 * loader under a name nobody else uses, and shown as an alphabet, digits, punctuation, a sample
 * sentence at several sizes and a box for your own text. The font is removed when the viewer closes.
 */
export function FontPreview({ url, filename, contentType, onGone }: ViewerProps) {
  const body = useLoadBody(url, 'bytes', onGone);
  const card = (reason: string) => (
    <GenericPreview filename={filename} contentType={contentType} reason={reason} />
  );
  if (body.status === 'loading') return <PreviewLoading />;
  if (body.status === 'failed') return card(body.reason);
  if (body.data.length > MAX_FONT_BYTES) return card(TOO_BIG);
  return <Loaded bytes={body.data} filename={filename} contentType={contentType} />;
}
