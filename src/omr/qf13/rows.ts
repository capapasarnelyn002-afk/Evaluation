/**
 * The rating table of the original SLSU QF-EX13 "Extension Activity Evaluation Form" (Revision 02), row by row, in the order
 * the rows are printed. The scanner does not look for printed marks: it finds the ruled table on the photograph and counts rows.
 * Wording is taken from the real form; the Bisaya form has the same rows, and for it the system form's own wording is shown.
 */
export type QfRowKind = 'heading' | 'criterion';
export interface QfRow { index: number; kind: QfRowKind; /** e.g. "I", "A" for headings; "I.a", "A.1" for criteria */ code: string; section: string; label: string }

const SECTIONS: Array<{ code: string; title: string; items: string[] }> = [
  { code: 'I', title: 'Quality and Relevance', items: [
    'The training was clear and easy to understand.',
    'The materials used (handouts, presentations) were appropriate and useful.',
    'The objectives and content were relevant and applicable to real-life situations of the community.',
    'The training introduced me to new ideas and perspectives.',
    'The training met my learning needs and expectations.'] },
  { code: 'II', title: 'Effectiveness', items: [
    'The speakers demonstrated mastery of the topic.',
    'The learning methods used were engaging and effective.',
    'The participants were encouraged to ask questions and share insights.'] },
  { code: 'III', title: 'Timeliness', items: [
    'The activity was scheduled and implemented on time.',
    'The duration of the activity was appropriate and sufficient.'] },
  { code: 'IV', title: 'Venue and Facilitators', items: [
    'The venue was comfortable and adequately equipped.',
    'The facilitators/secretariats were helpful and responsive.',
    'The learning environment (venue, facilities) was conducive to learning.'] }
];
const SPEAKER_ITEMS = ['Demonstrated expertise in the subject matter.', 'Was well prepared and organized.', 'Answered questions clearly and confidently.'];

export const QF_ROWS: QfRow[] = (() => {
  const rows: QfRow[] = [];
  const push = (kind: QfRowKind, code: string, section: string, label: string) => rows.push({ index: rows.length, kind, code, section, label });
  for (const section of SECTIONS) {
    push('heading', section.code, section.title, section.title);
    section.items.forEach((label, i) => push('criterion', `${section.code}.${String.fromCharCode(97 + i)}`, section.title, label));
  }
  push('heading', 'V', 'Resource Speakers', 'Resource Speakers');
  ['A', 'B', 'C'].forEach((letter, speaker) => {
    push('heading', letter, 'Resource Speakers', `Resource Speaker ${speaker + 1}`);
    SPEAKER_ITEMS.forEach((label, i) => push('criterion', `${letter}.${i + 1}`, `Resource Speaker ${speaker + 1}`, `Resource Speaker ${speaker + 1}: ${label}`));
  });
  return rows;
})();

export const QF_CRITERIA = QF_ROWS.filter(row => row.kind === 'criterion');
export const QF_ROW_COUNT = QF_ROWS.length;
export const QF_PAGES_NOTE = 'The form has two pages; where the first page ends depends on how it was printed, so the rows of all pages are counted together.';
