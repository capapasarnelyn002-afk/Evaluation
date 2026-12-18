import { FormQuestion, FormSection } from '../types';
import { ImportedEvaluationDraft, buildLayoutEvaluationDraft } from './evaluationXlsx';

/** A paragraph or a table from a Word document, in reading order. */
export type DocxBlock =
  | { kind: 'p'; text: string; bold: boolean }
  | { kind: 'table'; rows: string[][] };

const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';

const cleanText = (value: string) => value.replace(/[ \s]+/g, ' ').trim();

const paragraphText = (p: Element): string => {
  let out = '';
  const walk = (node: Node) => {
    Array.from(node.childNodes).forEach(child => {
      if (child.nodeType !== 1) return;
      const el = child as Element;
      if (el.namespaceURI !== W_NS) { walk(el); return; }
      if (el.localName === 't') out += el.textContent || '';
      else if (el.localName === 'tab') out += ' ';
      else if (el.localName === 'br' || el.localName === 'cr') out += ' ';
      else if (el.localName === 'sym') {
        // Word check-box / bullet symbols
        out += ' ☐ ';
      } else walk(el);
    });
  };
  walk(p);
  return out;
};

const isBoldParagraph = (p: Element): boolean => {
  const runs = Array.from(p.getElementsByTagNameNS(W_NS, 'r')).filter(r => cleanText(r.textContent || ''));
  if (!runs.length) return false;
  return runs.every(r => {
    const rPr = r.getElementsByTagNameNS(W_NS, 'rPr')[0];
    const b = rPr?.getElementsByTagNameNS(W_NS, 'b')[0];
    return !!b && b.getAttributeNS(W_NS, 'val') !== '0' && b.getAttributeNS(W_NS, 'val') !== 'false';
  });
};

/** Reads the body of a .docx (a zip of XML files) into paragraphs and tables. */
export const parseDocxBlocks = async (data: ArrayBuffer): Promise<DocxBlock[]> => {
  const JSZip = (await import('jszip')).default;
  const zip = await JSZip.loadAsync(data);
  const file = zip.file('word/document.xml');
  if (!file) throw new Error('This file is not a Word (.docx) document.');
  const xml = new DOMParser().parseFromString(await file.async('string'), 'application/xml');
  if (xml.getElementsByTagName('parsererror').length) throw new Error('The Word document could not be read.');
  const body = xml.getElementsByTagNameNS(W_NS, 'body')[0];
  const blocks: DocxBlock[] = [];
  const readTable = (tbl: Element): string[][] => Array.from(tbl.childNodes)
    .filter(node => node.nodeType === 1 && (node as Element).localName === 'tr')
    .map(tr => Array.from(tr.childNodes)
      .filter(node => node.nodeType === 1 && (node as Element).localName === 'tc')
      .map(tc => Array.from((tc as Element).getElementsByTagNameNS(W_NS, 'p')).map(p => cleanText(paragraphText(p))).filter(Boolean).join(' ')));
  const walk = (parent: Element) => {
    Array.from(parent.childNodes).forEach(node => {
      if (node.nodeType !== 1) return;
      const el = node as Element;
      if (el.namespaceURI !== W_NS) return;
      if (el.localName === 'p') {
        const text = cleanText(paragraphText(el));
        if (text) blocks.push({ kind: 'p', text, bold: isBoldParagraph(el) });
      } else if (el.localName === 'tbl') {
        const rows = readTable(el);
        if (rows.length) blocks.push({ kind: 'table', rows });
      } else if (el.localName === 'sdt') {
        const content = Array.from(el.childNodes).find(child => child.nodeType === 1 && (child as Element).localName === 'sdtContent') as Element | undefined;
        if (content) walk(content);
      }
    });
  };
  if (body) walk(body);
  return blocks;
};

const titleCase = (value: string) => value === value.toUpperCase()
  ? value.toLowerCase().replace(/(^|[\s(/-])([a-z])/g, (_m, a, b) => a + b.toUpperCase())
  : value;

const BLANK = /(?:_{2,}|☐|☑|□|\[\s*\]|\(\s*\))/;
const BLANK_G = new RegExp(BLANK.source, 'g');

/** "Sex: ___Male ___Female" or "___ None ___ Some (1-2 trainings) ___ Extensive" -> options. */
const blankOptions = (text: string): string[] => text.split(BLANK_G).map(part => cleanText(part.replace(/^[:\-–—]+/, ''))).filter(Boolean);

const ratingLabelsFrom = (text: string): Record<number, string> => {
  const labels: Record<number, string> = {};
  for (const match of text.matchAll(/(?:^|[\s,:;])([1-9])\s*[-–—]+\s*([^,;.]+?)(?=\s*(?:,|;|\.|$|\s[1-9]\s*[-–—]))/g)) labels[Number(match[1])] = cleanText(match[2]);
  return labels;
};

/**
 * Builds a draft form from a Word document. Recognises: a title line, "Label:" fields
 * (several on one line are split), check-box choices, an "Instructions:" paragraph,
 * a rating table (criteria rows with numbered columns, grouped by Roman-numeral headings),
 * and numbered open-ended questions. Anything else falls back to the generic layout reader.
 */
export const buildDocxEvaluationDraft = (blocks: DocxBlock[], fileTitle: string): ImportedEvaluationDraft => {
  const warnings: string[] = [];
  const errors: string[] = [];
  const sections: FormSection[] = [];
  let counter = 0;
  const nextId = () => `docx-q-${counter++}`;
  const sectionFor = (title: string): FormSection => {
    let section = sections.find(item => item.title === title);
    if (!section) { section = { id: `docx-section-${sections.length + 1}`, title, questions: [] }; sections.push(section); }
    return section;
  };
  const add = (sectionTitle: string, question: Omit<FormQuestion, 'id' | 'required'> & { required?: boolean }) => {
    sectionFor(sectionTitle).questions.push({ id: nextId(), required: false, ...question } as FormQuestion);
  };

  let title = '';
  let instructions = '';
  let ratingLabels: Record<number, string> = {};
  let sawRatingTable = false;
  let infoSection = 'Participant Information';
  let openSection = 'Comments and Suggestions';

  // Title: the first bold/uppercase line that mentions "form", "evaluation" or "questionnaire".
  const titleBlock = blocks.find(block => block.kind === 'p' && /\b(evaluation|questionnaire|survey|feedback)\b/i.test(block.text) && block.text.length < 120 && !/^instructions?/i.test(block.text) && !block.text.includes(':'));
  if (titleBlock && titleBlock.kind === 'p') title = titleCase(titleBlock.text);

  const instructionBlock = blocks.find(block => block.kind === 'p' && /^instructions?\s*:/i.test(block.text));
  if (instructionBlock && instructionBlock.kind === 'p') {
    instructions = instructionBlock.text.replace(/^instructions?\s*:\s*/i, '');
    ratingLabels = ratingLabelsFrom(instructions);
  }

  const handleFieldLine = (text: string) => {
    // Line with several "Label:" parts, e.g. "Venue: Duration: Date:" or "Age: Sex: ___Male ___Female Occupation:".
    const parts: Array<{ label: string; rest: string }> = [];
    const labelPattern = /([A-Z][A-Za-z()\/ ]{1,60}?)\s*:/g;
    const matches = [...text.matchAll(labelPattern)];
    matches.forEach((match, index) => {
      const start = (match.index || 0) + match[0].length;
      const end = index + 1 < matches.length ? (matches[index + 1].index || text.length) : text.length;
      parts.push({ label: cleanText(match[1]), rest: text.slice(start, end) });
    });
    if (!parts.length) return false;
    // "___Male ___Female Occupation:" -> the first word after the last blank is an option, the rest names the next label.
    parts.forEach((part, index) => {
      const next = parts[index + 1];
      if (!next || !BLANK.test(part.rest)) return;
      const words = next.label.split(' ');
      if (words.length >= 2) { part.rest += ' ' + words[0]; next.label = words.slice(1).join(' '); }
    });
    parts.forEach(part => {
      const label = part.label.replace(/\s*\(\s*optional\s*\)\s*/i, ' (Optional)').trim();
      const options = BLANK.test(part.rest) ? blankOptions(part.rest) : [];
      if (options.length >= 2) add(infoSection, { label, type: 'single_choice', options });
      else add(infoSection, { label, type: /\bage\b/i.test(label) ? 'number' : /\bdate\b/i.test(label) ? 'date' : /\bemail\b/i.test(label) ? 'email' : 'short_text' });
    });
    return true;
  };

  const handleRatingTable = (rows: string[][]) => {
    const headerIndex = rows.findIndex(row => row.filter(cell => /^[1-9]$/.test(cell.trim())).length >= 2);
    if (headerIndex < 0) return false;
    const header = rows[headerIndex];
    const scale = header.map(cell => cell.trim()).filter(cell => /^[1-9]$/.test(cell)).map(Number);
    const scaleMin = Math.min(...scale);
    const scaleMax = Math.max(...scale);
    if (scaleMax <= scaleMin || scaleMax - scaleMin > 9) return false;
    sawRatingTable = true;
    let current = 'Ratings';
    let group = '';
    rows.slice(headerIndex + 1).forEach(row => {
      const label = cleanText(row[0] || '');
      const filledScore = row.slice(1).some(cell => cleanText(cell));
      if (!label) return;
      if (/^[IVX]+[.)]\s*\S/.test(label)) {
        current = cleanText(label.replace(/\(.*?\)\s*$/g, '').replace(/\*/g, '')).replace(/^([IVX]+)[.)]\s*/, '$1. ');
        group = '';
        sectionFor(current);
        return;
      }
      const groupMatch = label.match(/^([A-Z])\s+(.*:)\s*$/); // "A Resource Speaker 1:"
      if (groupMatch && !filledScore) { group = groupMatch[2].replace(/:$/, ''); return; }
      if (/^\(.*\)$/.test(label) || /^pls\.?/i.test(label)) return;
      const question = label.replace(/^[A-Za-z]{1,2}(?:\.\d+)?[.)]\s*/, '');
      add(current, {
        label: group ? `${group}: ${question}` : question,
        type: 'rating_scale',
        // Every rating must be answered, except Resource Speaker 2 and 3: an activity may have only one speaker.
        required: !/^Resource Speaker\s*[2-9]/i.test(group ?? ''),
        scaleMin,
        scaleMax,
        scaleMinLabel: ratingLabels[scaleMin],
        scaleMaxLabel: ratingLabels[scaleMax],
        weight: 1,
      });
    });
    return true;
  };

  blocks.forEach(block => {
    if (block.kind === 'table') { handleRatingTable(block.rows); return; }
    const text = block.text;
    if (block === titleBlock || block === instructionBlock) return;
    if (/^office of\b/i.test(text) || /^(republic of the philippines|southern leyte state university)/i.test(text)) return;
    if (/^\d+[.)]\s*\S/.test(text)) {
      const label = text.replace(/^\d+[.)]\s*/, '').replace(/\s*:\s*$/, '');
      add(sawRatingTable ? openSection : 'Comments and Suggestions', { label, type: 'long_text' });
      return;
    }
    if (/:/.test(text) || BLANK.test(text)) {
      const label = text.replace(/\s*:\s*$/, '');
      if (!sawRatingTable && /:/.test(text)) {
        const hasInline = BLANK.test(text) && !/:/.test(text);
        if (!hasInline && handleFieldLine(text)) return;
      }
      if (BLANK.test(text) && !/:/.test(text)) {
        const options = blankOptions(text);
        if (options.length >= 2) {
          const last = sections.find(section => section.title === infoSection)?.questions.slice(-1)[0];
          if (last && last.type === 'short_text') { last.type = 'single_choice'; last.options = options; return; }
          warnings.push(`The choices "${options.join(' / ')}" had no label of their own; add a question text for them in the review.`);
          add(infoSection, { label: 'Select one', type: 'single_choice', options });
          return;
        }
      }
      warnings.push(`This line was not recognised as a question and was skipped: "${label.slice(0, 80)}".`);
      return;
    }
    warnings.push(`This line was not recognised as a question and was skipped: "${text.slice(0, 80)}".`);
  });

  // Section order: participant info, ratings, then comments (already in document order, except the open-ended section).
  const cleaned = sections.filter(section => section.questions.length);
  if (!cleaned.length) {
    // Fallback: treat paragraphs as one-cell rows and table rows as multi-cell rows, then use the generic reader.
    const rows: unknown[][] = [];
    blocks.forEach(block => block.kind === 'p' ? rows.push([block.text]) : block.rows.forEach(row => rows.push(row)));
    const generic = buildLayoutEvaluationDraft(rows, title || fileTitle, 'the Word document');
    return generic;
  }
  if (sawRatingTable) warnings.push('Rating questions were imported as 1–5 scales. Required settings were not in the document, so every question is optional; mark the ones that must be answered.');
  return {
    title: title || fileTitle,
    description: 'Imported evaluation form from a Word document.',
    instructions: instructions || 'Please answer each question.',
    sections: cleaned,
    errors,
    warnings,
  };
};
