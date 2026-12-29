import { useEffect } from 'react';
import { isPgpArmor } from '../lib/password';

/** Tell the page when a loaded preview turns out to be PGP armour, i.e. an encrypted file. */
export function useReportPgp(text: string | null | undefined, onPgp: (() => void) | undefined) {
  useEffect(() => {
    if (text && onPgp && isPgpArmor(text)) onPgp();
  }, [text, onPgp]);
}
