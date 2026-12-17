/** Matches the title of a filled-in document to the title of a survey or evaluation form. */

const FILLER = new Set([
  'the', 'a', 'an', 'of', 'for', 'on', 'in', 'and', 'to', 'sa', 'ng', 'nga',
  'survey', 'questionnaire', 'form', 'evaluation', 'assessment', 'needs', 'pre', 'post', 'feedback', 'sheet', 'copy', 'final', 'filled', 'answered'
]);

const stripMarks = (value: string) => value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export const titleTokens = (title: string): string[] =>
  stripMarks(title).replace(/\.(docx?|pdf)$/i, '').split(/[^a-z0-9]+/).filter(token => token && !FILLER.has(token));

/** 0 to 1: how much the two titles share (the smaller title must be mostly inside the other). */
export const titleScore = (a: string, b: string): number => {
  const first = titleTokens(a), second = titleTokens(b);
  if (!first.length || !second.length) return stripMarks(a).trim() && stripMarks(a).trim() === stripMarks(b).trim() ? 1 : 0;
  const setB = new Set(second);
  const shared = first.filter(token => setB.has(token)).length;
  const containment = shared / Math.min(first.length, second.length);
  const jaccard = shared / new Set([...first, ...second]).size;
  return Math.max(jaccard, containment * 0.9);
};

export interface TitleMatch<T> { item: T; score: number }

/** The best candidate, but only when it is clearly better than the second best. */
export function bestTitleMatch<T>(titles: string[], candidates: T[], titleOf: (item: T) => string, minimum = 0.6): TitleMatch<T> | null {
  let best: TitleMatch<T> | null = null;
  let second = 0;
  for (const item of candidates) {
    const score = Math.max(0, ...titles.map(title => titleScore(title, titleOf(item))));
    if (!best || score > best.score) { second = best?.score ?? 0; best = { item, score }; }
    else if (score > second) second = score;
  }
  if (!best || best.score < minimum) return null;
  if (second > 0 && best.score - second < 0.1 && second >= minimum) return null;
  return best;
}
