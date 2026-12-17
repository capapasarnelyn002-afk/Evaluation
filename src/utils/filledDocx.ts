/**
 * Reads a filled-in Word questionnaire (.docx) into plain entries (paragraphs and table rows) in reading order.
 * Check boxes are normalised: a ticked box becomes "☒" and an empty one "☐", whether it was a Word check-box
 * control, a Wingdings symbol, a form-field check box, or typed text such as ☑, ✔, [x] or [ ].
 */

export interface FilledEntry {
  /** The visible text of the entry; table cells are joined with " | ". */
  text: string;
  /** Present for table rows. */
  cells?: string[];
}

const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const W14_NS = 'http://schemas.microsoft.com/office/word/2010/wordml';

export const CHECKED = '☒';
export const UNCHECKED = '☐';

const CHECKED_GLYPHS = /[☒☑✔✓✅🗹■◉⦿✗✘√]/g;
const UNCHECKED_GLYPHS = /[☐□○◯]/g;
// Wingdings / Wingdings 2 characters that Word uses for check boxes.
const CHECKED_SYMBOLS = new Set(['F0FE', 'F0FD', 'F078', 'F0FC', 'F052', 'F0D6', '2612', '2611']);
const UNCHECKED_SYMBOLS = new Set(['F0A8', 'F06F', 'F0A3', 'F0A1', '2610']);

const clean = (value: string) => value.replace(/[\u00a0\s]+/g, ' ').trim();

/** Turns typed check marks into the two normal signs. */
export const normalizeMarks = (value: string): string =>
  value
    // a mark written on a blank line: "__X__ None" is ticked, "____ Some" is empty
    .replace(/(?<![A-Za-z0-9])_*\s*[xX✓✔√]\s*_+|_+\s*[xX✓✔√]\s*_*(?=\s*[A-Za-zÀ-ÿ(])/g, ` ${CHECKED} `)
    .replace(/_{2,}/g, ` ${UNCHECKED} `)
    .replace(/\[\s*[xX✓✔]\s*\]|\(\s*[xX✓✔]\s*\)/g, CHECKED)
    .replace(/\[\s*\]|\(\s*\)/g, UNCHECKED)
    .replace(CHECKED_GLYPHS, CHECKED)
    .replace(UNCHECKED_GLYPHS, UNCHECKED);

const attr = (el: Element, ns: string, name: string) => el.getAttributeNS(ns, name) ?? el.getAttribute(`w:${name}`) ?? el.getAttribute(`w14:${name}`);

const paragraphText = (p: Element): string => {
  let out = '';
  const walk = (node: Node) => {
    Array.from(node.childNodes).forEach(child => {
      if (child.nodeType !== 1) return;
      const el = child as Element;
      const name = el.localName;
      if (name === 'sdt') {
        const checkbox = Array.from(el.getElementsByTagNameNS(W14_NS, 'checkbox'))[0];
        if (checkbox) {
          const checked = checkbox.getElementsByTagNameNS(W14_NS, 'checked')[0];
          const value = checked ? attr(checked, W14_NS, 'val') : null;
          out += ` ${value === '1' || value === 'true' ? CHECKED : UNCHECKED} `;
          return;
        }
        walk(el);
      } else if (name === 't') out += el.textContent || '';
      else if (name === 'tab' || name === 'br' || name === 'cr') out += ' ';
      else if (name === 'sym') {
        const code = (attr(el, W_NS, 'char') || '').toUpperCase();
        out += ` ${CHECKED_SYMBOLS.has(code) ? CHECKED : UNCHECKED_SYMBOLS.has(code) ? UNCHECKED : ''} `;
      } else if (name === 'checkBox') {
        const checked = el.getElementsByTagNameNS(W_NS, 'checked')[0];
        const def = el.getElementsByTagNameNS(W_NS, 'default')[0];
        const flag = (node?: Element) => !!node && !['0', 'false'].includes(attr(node, W_NS, 'val') ?? 'true');
        out += ` ${checked ? (flag(checked) ? CHECKED : UNCHECKED) : flag(def) ? CHECKED : UNCHECKED} `;
      } else walk(el);
    });
  };
  walk(p);
  return clean(normalizeMarks(out));
};

/** The entries of a document.xml string. */
export function entriesFromXml(xmlText: string): FilledEntry[] {
  const xml = new DOMParser().parseFromString(xmlText, 'application/xml');
  if (xml.getElementsByTagName('parsererror').length) throw new Error('The Word document could not be read.');
  const body = xml.getElementsByTagNameNS(W_NS, 'body')[0];
  const entries: FilledEntry[] = [];
  const walk = (parent: Element) => {
    Array.from(parent.childNodes).forEach(node => {
      if (node.nodeType !== 1) return;
      const el = node as Element;
      if (el.localName === 'p') {
        const text = paragraphText(el);
        if (text) entries.push({ text });
      } else if (el.localName === 'tbl') {
        Array.from(el.childNodes).filter(row => row.nodeType === 1 && (row as Element).localName === 'tr').forEach(row => {
          const cells = Array.from(row.childNodes)
            .filter(cell => cell.nodeType === 1 && (cell as Element).localName === 'tc')
            .map(cell => clean(Array.from((cell as Element).getElementsByTagNameNS(W_NS, 'p')).map(paragraphText).filter(Boolean).join(' ')));
          if (cells.some(Boolean)) entries.push({ text: cells.filter(Boolean).join(' | '), cells });
        });
      } else if (el.localName === 'sdt' || el.localName === 'sdtContent') {
        const content = el.localName === 'sdt' ? Array.from(el.childNodes).find(child => child.nodeType === 1 && (child as Element).localName === 'sdtContent') as Element | undefined : el;
        if (content) walk(content);
      }
    });
  };
  if (body) walk(body);
  return entries;
}

export async function readFilledDocx(data: ArrayBuffer): Promise<FilledEntry[]> {
  const JSZip = (await import('jszip')).default;
  const zip = await JSZip.loadAsync(data);
  const file = zip.file('word/document.xml');
  if (!file) throw new Error('This file is not a Word (.docx) document.');
  return entriesFromXml(await file.async('string'));
}
