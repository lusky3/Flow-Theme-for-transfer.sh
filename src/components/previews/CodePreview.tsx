import { useState } from 'react';
import { Highlight, themes } from 'prism-react-renderer';
import { Copy, Check } from 'lucide-react';
import { useFetchContent } from '../../hooks/useFetchContent';
import { useReportPgp } from '../../hooks/useReportPgp';
import { copyText } from '../../lib/clipboard';
import { PreviewLoading, PreviewError } from './PreviewContainer';

interface CodePreviewProps {
  readonly url: string;
  readonly filename: string;
  readonly onPgp?: () => void;
}

function getLanguage(filename: string): string {
  const ext = filename.split('.').pop()?.toLowerCase() || '';
  const languageMap: Record<string, string> = {
    js: 'javascript',
    jsx: 'jsx',
    ts: 'typescript',
    tsx: 'tsx',
    py: 'python',
    rb: 'ruby',
    go: 'go',
    rs: 'rust',
    java: 'java',
    c: 'c',
    cpp: 'cpp',
    h: 'c',
    hpp: 'cpp',
    cs: 'csharp',
    php: 'php',
    swift: 'swift',
    kt: 'kotlin',
    scala: 'scala',
    sh: 'bash',
    bash: 'bash',
    zsh: 'bash',
    fish: 'bash',
    ps1: 'powershell',
    sql: 'sql',
    html: 'html',
    htm: 'html',
    css: 'css',
    scss: 'scss',
    less: 'less',
    json: 'json',
    xml: 'xml',
    yaml: 'yaml',
    yml: 'yaml',
    toml: 'toml',
    md: 'markdown',
    txt: 'text',
    log: 'text',
    dockerfile: 'docker',
    makefile: 'makefile',
  };
  return languageMap[ext] || 'text';
}

export function CodePreview({ url, filename, onPgp }: CodePreviewProps) {
  const { data: code, loading, error } = useFetchContent(url);
  useReportPgp(code, onPgp);

  if (loading) return <PreviewLoading variant="dark" />;
  if (error) return <PreviewError message={error} variant="dark" />;
  if (!code) return null;
  return <CodeView code={code} filename={filename} />;
}

/** Highlighted, copyable source for text that is already loaded. */
export function CodeView({ code, filename }: { readonly code: string; readonly filename: string }) {
  const [copied, setCopied] = useState(false);

  const language = getLanguage(filename);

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
