export interface AppConfig {
  webAddress: string;
  hostname: string;
  gaKey?: string;
  emailContact?: string;
  maxUploadSize?: string;
  purgeTime?: string;
  sampleToken?: string;
  sampleToken2?: string;
}

export interface DownloadConfig extends AppConfig {
  filename: string;
  contentType: string;
  contentLength: string;
  downloadUrl: string;
  previewType?: 'image' | 'video' | 'audio' | 'markdown' | 'code' | 'sandbox';
}

declare global {
  var __CONFIG__: AppConfig | DownloadConfig | undefined;
}

/**
 * The server sends the web address without a trailing slash when it runs
 * behind a path prefix (`http://host/ts`). Every consumer appends to it, so
 * make sure it always ends in exactly one slash.
 */
export function normalizeWebAddress(webAddress: string): string {
  let end = webAddress.length;
  while (end > 0 && webAddress[end - 1] === '/') end--;
  return `${webAddress.slice(0, end)}/`;
}

/**
 * Same-origin path of the site root, with leading and trailing slash
 * (`/` or `/ts/`). Taken from the web address path only: its scheme can be
 * wrong behind a TLS-terminating proxy, the path cannot.
 */
export function sitePath(webAddress: string): string {
  try {
    return new URL(normalizeWebAddress(webAddress)).pathname;
  } catch {
    return '/';
  }
}

export function getConfig<T extends AppConfig = AppConfig>(): T {
  const config = (globalThis.__CONFIG__ ?? {
    webAddress: 'https://transfer.sh/',
    hostname: 'transfer.sh',
  }) as T;
  const webAddress = config.webAddress || 'https://transfer.sh/';
  return {
    ...config,
    webAddress: normalizeWebAddress(webAddress),
  };
}
