/**
 * Word downloads on the SLSU letterhead.
 * The generated document HTML (headings, paragraphs, tables) is converted to Word XML and placed inside
 * the official SLSU blank letterhead (header with logos and campus address, footer with document code).
 */
export const LETTERHEAD_URL = '/templates/SLSU_Blank_Letterhead.docx';
/** The Word template for the Results and Reports downloads. */
export const REPORT_TEMPLATE_URL = '/templates/SLSU_Report_Template.docx';

const xmlEsc = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

interface RunStyle { bold?: boolean; italic?: boolean; size?: number; color?: string }

const runXml = (text: string, style: RunStyle): string => {
  if (!text) return '';
  const props = `${style.bold ? '<w:b/><w:bCs/>' : ''}${style.italic ? '<w:i/><w:iCs/>' : ''}${style.color ? `<w:color w:val="${style.color}"/>` : ''}${style.size ? `<w:sz w:val="${style.size}"/><w:szCs w:val="${style.size}"/>` : ''}`;
  return `<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ''}<w:t xml:space="preserve">${xmlEsc(text)}</w:t></w:r>`;
};

const inlineXml = (node: Node, style: RunStyle): string => {
  let out = '';
  Array.from(node.childNodes).forEach(child => {
    if (child.nodeType === 3) {
      out += runXml((child.textContent || '').replace(/[\r\n\t ]+/g, ' '), style);
    } else if (child.nodeType === 1) {
      const el = child as Element;
      const tag = el.tagName.toLowerCase();
      if (tag === 'br') out += '<w:r><w:br/></w:r>';
      else if (tag === 'b' || tag === 'strong') out += inlineXml(el, { ...style, bold: true });
      else if (tag === 'i' || tag === 'em') out += inlineXml(el, { ...style, italic: true });
      else out += inlineXml(el, style);
    }
  });
  return out;
};

const paragraphXml = (el: Element, style: RunStyle = {}): string => {
  const cls = el.getAttribute('class') || '';
  let ppr = '';
  if (cls.includes('line')) return '<w:p><w:pPr><w:tabs><w:tab w:val="right" w:leader="underscore" w:pos="9746"/></w:tabs><w:spacing w:before="160" w:after="0"/></w:pPr><w:r><w:tab/></w:r></w:p>';
  if (cls.includes('q')) ppr = '<w:pPr><w:keepNext/><w:spacing w:before="180" w:after="40"/></w:pPr>';
  else if (cls.includes('o')) ppr = '<w:pPr><w:spacing w:before="0" w:after="20"/><w:ind w:left="360"/></w:pPr>';
  else ppr = '<w:pPr><w:spacing w:before="40" w:after="80"/></w:pPr>';
  return `<w:p>${ppr}${inlineXml(el, style)}</w:p>`;
};

const headingXml = (el: Element, level: 1 | 2 | 3): string => {
  const size = level === 1 ? 32 : level === 2 ? 26 : 24;
  return `<w:p><w:pPr><w:keepNext/><w:spacing w:before="${level === 1 ? 120 : 240}" w:after="80"/><w:outlineLvl w:val="${level - 1}"/></w:pPr>${inlineXml(el, { bold: true, size, color: '0B2E5C' })}</w:p>`;
};

const tableXml = (table: Element): string => {
  const border = '<w:top w:val="single" w:sz="4" w:color="777777"/><w:left w:val="single" w:sz="4" w:color="777777"/><w:bottom w:val="single" w:sz="4" w:color="777777"/><w:right w:val="single" w:sz="4" w:color="777777"/><w:insideH w:val="single" w:sz="4" w:color="777777"/><w:insideV w:val="single" w:sz="4" w:color="777777"/>';
  const rows = Array.from(table.querySelectorAll('tr'));
  const columnCount = Math.max(1, ...rows.map(row => row.children.length));
  const grid = Array.from({ length: columnCount }, () => `<w:gridCol w:w="${Math.floor(9746 / columnCount)}"/>`).join('');
  const body = rows.map((row, rowIndex) => {
    const cells = Array.from(row.children).map((cell, cellIndex) => {
      const isHead = cell.tagName.toLowerCase() === 'th';
      const left = cellIndex === 0 || /text-align:\s*left/i.test(cell.getAttribute('style') || '');
      const content = `<w:p><w:pPr><w:spacing w:before="20" w:after="20"/><w:jc w:val="${left || (!isHead && columnCount > 6) ? 'left' : isHead ? 'center' : 'center'}"/></w:pPr>${inlineXml(cell, { bold: isHead, size: 20 })}</w:p>`;
      return `<w:tc><w:tcPr><w:tcW w:w="${Math.floor(9746 / columnCount)}" w:type="dxa"/>${isHead ? '<w:shd w:val="clear" w:color="auto" w:fill="DCE6F2"/>' : ''}</w:tcPr>${content}</w:tc>`;
    }).join('');
    return `<w:tr><w:trPr><w:cantSplit/>${rowIndex === 0 ? '<w:tblHeader/>' : ''}</w:trPr>${cells}</w:tr>`;
  }).join('');
  return `<w:tbl><w:tblPr><w:tblW w:w="9746" w:type="dxa"/><w:tblBorders>${border}</w:tblBorders><w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="80" w:type="dxa"/><w:right w:w="80" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${grid}</w:tblGrid>${body}</w:tbl><w:p><w:pPr><w:spacing w:before="0" w:after="60"/></w:pPr></w:p>`;
};

/** Converts the generated HTML document body to Word body XML. */
export const htmlToWordBody = (html: string): string => {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  let out = '';
  const walk = (parent: Element) => {
    Array.from(parent.children).forEach(el => {
      const tag = el.tagName.toLowerCase();
      if (tag === 'h1') out += headingXml(el, 1);
      else if (tag === 'h2') out += headingXml(el, 2);
      else if (tag === 'h3' || tag === 'h4') out += headingXml(el, 3);
      else if (tag === 'p') out += paragraphXml(el);
      else if (tag === 'table') out += tableXml(el);
      else if (tag === 'ul' || tag === 'ol') Array.from(el.children).forEach(li => { out += `<w:p><w:pPr><w:spacing w:before="0" w:after="40"/><w:ind w:left="360" w:hanging="220"/></w:pPr>${runXml('• ', {})}${inlineXml(li, {})}</w:p>`; });
      else if (tag === 'div' || tag === 'section' || tag === 'body') walk(el);
      else if (['style', 'script', 'title', 'meta', 'head'].includes(tag)) return;
      else if (cleanText(el)) out += paragraphXml(el);
    });
  };
  const cleanText = (el: Element) => (el.textContent || '').trim();
  walk(doc.body);
  return out || '<w:p/>';
};

/** Builds a .docx Blob: the letterhead template with the document body inside it. */
export const buildLetterheadDocx = async (html: string, templateData: ArrayBuffer): Promise<Blob> => {
  const JSZip = (await import('jszip')).default;
  const zip = await JSZip.loadAsync(templateData);
  const file = zip.file('word/document.xml');
  if (!file) throw new Error('The letterhead template is not a valid Word document.');
  const xml = await file.async('string');
  const sect = xml.match(/<w:sectPr[\s\S]*<\/w:sectPr>/);
  if (!sect) throw new Error('The letterhead template has no page setup.');
  const start = xml.indexOf('<w:body>');
  if (start < 0) throw new Error('The letterhead template has no body.');
  zip.file('word/document.xml', `${xml.slice(0, start)}<w:body>${htmlToWordBody(html)}${sect[0]}</w:body></w:document>`);
  return zip.generateAsync({ type: 'blob', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
};

export const fetchLetterhead = async (url: string = LETTERHEAD_URL): Promise<ArrayBuffer> => {
  const response = await fetch(url, { cache: 'force-cache' });
  if (!response.ok) throw new Error('The SLSU letterhead template could not be loaded.');
  return response.arrayBuffer();
};
