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
// Wingdings characters that Word uses for an empty check box; any other symbol is a mark.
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

const paragraphText = (p: Element, inCell = false): string => {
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
        // a symbol that is not an empty box is a mark (check marks come in several Wingdings fonts)
        out += ` ${UNCHECKED_SYMBOLS.has(code) ? UNCHECKED : CHECKED} `;
      } else if (name === 'drawing' || name === 'pict' || name === 'object') {
        // a picture, shape or ink stroke placed on the line (for example a drawn check mark)
        const hasText = el.getElementsByTagNameNS(W_NS, 't').length > 0;
        // logos and pictures outside a table cell are not marks
        if (!hasText) { if (inCell) out += ` ${CHECKED} `; } else walk(el);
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
          const tcs = Array.from(row.childNodes).filter(cell => cell.nodeType === 1 && (cell as Element).localName === 'tc') as Element[];
          const cells = tcs.map(cell => clean(Array.from(cell.getElementsByTagNameNS(W_NS, 'p')).map(paragraph => paragraphText(paragraph, true)).filter(Boolean).join(' ')));
          // An empty cell that is shaded differently from the other cells of its row was coloured in as the mark.
          const fills = tcs.map(cell => (Array.from(cell.getElementsByTagNameNS(W_NS, 'shd'))[0]?.getAttribute('w:fill') || 'auto').toUpperCase().replace(/^(FFFFFF|AUTO)$/, 'auto'));
          if (tcs.length >= 4) {
            const counts = new Map<string, number>();
            fills.slice(1).forEach(fill => counts.set(fill, (counts.get(fill) || 0) + 1));
            const common = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
            const odd = fills.map((fill, index) => ({ fill, index })).filter(item => item.index > 0 && item.fill !== common && item.fill !== 'auto' && !cells[item.index]);
            if (odd.length === 1 && counts.size > 1) cells[odd[0].index] = CHECKED;
          }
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
