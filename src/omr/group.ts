/**
 * Decides which scanned pages belong to the same respondent. One PDF page is NOT one respondent: a questionnaire can
 * have several pages, and one PDF can hold many questionnaires. Pages are grouped by the form and page numbers printed
 * on them (page 1 of 2, page 2 of 2, ...). A page that cannot be identified is kept on its own and sent to review.
 */
export interface PageId { ok: boolean; code?: number; page?: number; total?: number; /** The sheet serial printed on the page; pages of different papers never join. */ serial?: string | null }

export function groupPages(pages: PageId[]): number[][] {
  const groups: number[][] = [];
  let open: { code: number; next: number; total: number; serial: string | null } | null = null;
  pages.forEach((page, index) => {
    if (page.ok && open && page.code === open.code && page.page === open.next && open.next <= open.total && (page.serial ?? null) === open.serial) {
      groups[groups.length - 1].push(index);
      open = open.next < open.total ? { ...open, next: open.next + 1 } : null;
      return;
    }
    groups.push([index]);
    open = page.ok && page.page === 1 && (page.total ?? 1) > 1 ? { code: page.code!, next: 2, total: page.total!, serial: page.serial ?? null } : null;
    if (page.ok && page.page !== 1) open = null;
  });
  return groups;
}
