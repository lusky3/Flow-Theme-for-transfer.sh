import pako from 'pako';

/**
 * utif2 reads its inflate library from `require("pako")` where `require` exists (Node, so in the
 * unit tests) and from `self.pako` where it does not, as in a worker. It reads it when it is
 * evaluated, so this module has to be imported before utif2 is, and a worker script imports it as
 * its first line (imports run in the order they are written).
 */
(self as unknown as { pako: typeof pako }).pako = pako;
