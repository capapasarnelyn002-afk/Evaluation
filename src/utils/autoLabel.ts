/**
 * Gives every form control an accessible name.
 *
 * Many screens render `<label>Text</label><input />` as siblings without `htmlFor`,
 * and some filter dropdowns have no label at all. This derives an `aria-label`
 * from the nearest visible label text, the placeholder, or (for selects) the first option,
 * so screen readers can announce every field. Controls that already have a name are untouched.
 */
const CONTROL_SELECTOR = 'input:not([type="hidden"]):not([type="submit"]):not([type="button"]), select, textarea';

const hasAccessibleName = (el: HTMLElement) =>
  Boolean(
    el.getAttribute('aria-label') ||
    el.getAttribute('aria-labelledby') ||
    el.title ||
    (el.id && document.querySelector(`label[for="${CSS.escape(el.id)}"]`)) ||
    el.closest('label')
  );

const cleanText = (text: string | null | undefined) => (text || '').replace(/\s+/g, ' ').replace(/[:*]+\s*$/, '').trim();

const deriveName = (el: HTMLElement): string => {
  // 1. a <label> sibling inside the same wrapper
  let node: HTMLElement | null = el.parentElement;
  for (let depth = 0; node && depth < 2; depth++, node = node.parentElement) {
    const label = node.querySelector(':scope > label');
    if (label && cleanText(label.textContent)) return cleanText(label.textContent);
  }
  // 2. placeholder
  const placeholder = el.getAttribute('placeholder');
  if (placeholder) return cleanText(placeholder);
  // 3. selects: first option describes the filter ("All Statuses")
  if (el instanceof HTMLSelectElement && el.options.length > 0) return cleanText(el.options[0].textContent);
  // 4. a heading/previous text in the wrapper
  const previous = el.previousElementSibling;
  if (previous && cleanText(previous.textContent)) return cleanText(previous.textContent).slice(0, 60);
  return el.getAttribute('name') || el.getAttribute('type') || 'Field';
};

/** Copies each column header into the cells below it so stacked mobile tables show labels. */
const labelStackTables = (root: ParentNode) => {
  root.querySelectorAll<HTMLTableElement>('table.stack-table').forEach(table => {
    const headers = Array.from(table.querySelectorAll('thead th')).map(th => cleanText(th.textContent));
    table.querySelectorAll('tbody tr').forEach(row => {
      Array.from(row.children).forEach((cell, index) => {
        if (cell.tagName === 'TD' && headers[index] && cell.getAttribute('data-label') !== headers[index]) {
          cell.setAttribute('data-label', headers[index]);
        }
      });
    });
  });
};

export const labelUnnamedControls = (root: ParentNode = document) => {
  labelStackTables(root);
  root.querySelectorAll<HTMLElement>(CONTROL_SELECTOR).forEach(el => {
    if (hasAccessibleName(el)) return;
    el.setAttribute('aria-label', deriveName(el));
  });
};

export const startAutoLabeling = () => {
  let scheduled = false;
  const run = () => {
    scheduled = false;
    labelUnnamedControls();
  };
  const observer = new MutationObserver(() => {
    if (scheduled) return;
    scheduled = true;
    window.requestAnimationFrame(run);
  });
  observer.observe(document.body, { childList: true, subtree: true });
  run();
  return () => observer.disconnect();
};
