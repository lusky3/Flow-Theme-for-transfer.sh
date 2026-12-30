import { useEffect, useState } from 'react';
import { Highlight, themes } from 'prism-react-renderer';
import { Copy, Check } from 'lucide-react';
import { useLoadBody } from '../../hooks/useLoadBody';
import { useReportPgp } from '../../hooks/useReportPgp';
import { copyText } from '../../lib/clipboard';
import { ensureGrammar, hasGrammar, languageForFile } from '../../lib/grammars';
import { GenericPreview } from './GenericPreview';
import { PreviewLoading } from './PreviewContainer';

interface CodePreviewProps {
  readonly url: string;
  readonly filename: string;
  readonly contentType?: string;
  readonly onPgp?: () => void;
  readonly onGone?: () => void;
}

/**
 * The language to colour with. The source is shown at once as plain text and
 * coloured as soon as its grammar has loaded, so a slow or failed grammar chunk
 * costs the colour and nothing else.
 */
function useGrammar(filename: string): string {
  const wanted = languageForFile(filename);
  const [, setLoaded] = useState(0);
  useEffect(() => {
    let cancelled = false;
    if (!hasGrammar(wanted)) {
      void ensureGrammar(wanted).then((ok) => {
        if (!cancelled && ok) setLoaded((n) => n + 1);
      });
    }
    return () => {
      cancelled = true;
    };
  }, [wanted]);
  return hasGrammar(wanted) ? wanted : 'text';
}

export function CodePreview({ url, filename, contentType = '', onPgp, onGone }: CodePreviewProps) {
  const body = useLoadBody(url, 'text', onGone);
  useReportPgp(body.status === 'ready' ? body.data : null, onPgp);

  if (body.status === 'loading') return <PreviewLoading variant="dark" />;
  if (body.status === 'failed') {
    return <GenericPreview filename={filename} contentType={contentType} reason={body.reason} />;
  }
  if (!body.data) return null;
  return <CodeView code={body.data} filename={filename} />;
}

/** Highlighted, copyable source for text that is already loaded. */
export function CodeView({ code, filename }: { readonly code: string; readonly filename: string }) {
  const [copied, setCopied] = useState(false);

  const language = useGrammar(filename);

  const handleCopy = async () => {
    if (!(await copyText(code))) return;
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="relative group">
      <button
        onClick={handleCopy}
        className="absolute top-3 right-3 p-2 rounded-md bg-gray-700 opacity-0 group-hover:opacity-100 transition-opacity z-10"
        title="Copy code"
      >
        {copied ? (
          <Check className="w-4 h-4 text-green-400" />
        ) : (
          <Copy className="w-4 h-4 text-gray-300" />
        )}
      </button>

      <div className="bg-gray-900 rounded-lg overflow-hidden max-h-[70vh] overflow-auto">
        <Highlight theme={themes.nightOwl} code={code} language={language}>
          {({ className, style, tokens, getLineProps, getTokenProps }) => (
            <pre className={`${className} p-4 text-sm font-mono`} style={style}>
              {tokens.map((line, i) => {
                const lineKey = `line-${i}-${line
                  .map((t) => t.content)
                  .join('')
                  .slice(0, 20)}`;
                return (
                  <div key={lineKey} {...getLineProps({ line })} className="table-row">
                    <span className="table-cell pr-4 text-gray-500 select-none text-right w-12">
                      {i + 1}
                    </span>
                    <span className="table-cell">
                      {line.map((token, key) => {
                        const tokenKey = `token-${i}-${key}-${token.content.slice(0, 10)}`;
                        return <span key={tokenKey} {...getTokenProps({ token })} />;
                      })}
                    </span>
                  </div>
                );
              })}
            </pre>
          )}
        </Highlight>
      </div>
    </div>
  );
}
