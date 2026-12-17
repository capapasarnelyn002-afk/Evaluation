/** What the pages of one scanned sheet say about the paper they came from. */
export interface PageSerial { reading?: { ok: boolean; serial?: string | null; layout?: number } }

export interface SheetSerial {
  /** The serial printed on the paper, or null when the sheet has none (printed before serials existed, or not readable). */
  serial: string | null;
  /** True when the pages of this sheet carry different serials, so they are not from the same paper. */
  mixed: boolean;
}

export function sheetSerial(pages: PageSerial[]): SheetSerial {
  const found = pages.filter(page => page.reading?.ok).map(page => page.reading!.serial ?? null);
  const withSerial = new Set(found.filter((value): value is string => !!value));
  const mixed = withSerial.size > 1 || (withSerial.size === 1 && found.some(value => !value));
  return { serial: withSerial.size === 1 && !mixed ? [...withSerial][0] : null, mixed };
}
