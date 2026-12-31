import DOMPurify, { type DOMPurify as Purifier } from 'dompurify';

/** Elements and attributes a Word document may have on the page: text, lists, tables and pictures. */
const TAGS = [
  'p',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'ul',
  'ol',
  'li',
  'table',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'td',
  'th',
  'caption',
  'strong',
  'em',
  'b',
  'i',
  'u',
  's',
  'sub',
  'sup',
  'br',
  'hr',
  'a',
  'img',
  'blockquote',
  'pre',
  'code',
  'span',
  'div',
];
const ATTRIBUTES = ['href', 'src', 'alt', 'colspan', 'rowspan', 'title'];

const LINK = /^(?:https?:|mailto:)/i;
const PICTURE = /^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/]*={0,2}$/;

/** A sanitizer of its own, so that its rules do not change how other files are shown. */
let purify: Purifier | null = null;

function wordPurify(): Purifier {
  if (purify) return purify;
  purify = DOMPurify(window);
  purify.addHook('afterSanitizeAttributes', (node) => {
    if (node.nodeName === 'A') {
      const href = node.getAttribute('href') ?? '';
      if (!LINK.test(href)) node.removeAttribute('href');
      if (node.hasAttribute('href')) {
        // a link that is kept opens in a new tab, without the opener
        node.setAttribute('target', '_blank');
        node.setAttribute('rel', 'noopener noreferrer');
      }
    } else if (node.nodeName === 'IMG' && !PICTURE.test(node.getAttribute('src') ?? '')) {
      node.remove();
    }
  });
  return purify;
}

/**
 * The HTML of a Word document, cleaned: no script, no style, no class or id, no picture that is not
 * stored in the page as PNG or JPEG, and no link that is not `http`, `https` or `mailto`.
 */
export function cleanWordHtml(html: string): string {
  return wordPurify().sanitize(html, {
    ALLOWED_TAGS: TAGS,
    ALLOWED_ATTR: ATTRIBUTES,
    ALLOWED_URI_REGEXP: LINK,
    // a number is not a link: without this the link rule would drop the span of a table cell
    ADD_URI_SAFE_ATTR: ['colspan', 'rowspan'],
    ALLOW_DATA_ATTR: false,
  });
}
