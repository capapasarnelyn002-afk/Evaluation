/**
 * Duplicate-paper protection, shared by the server and its tests.
 * A printed sheet has a serial. A sheet with a serial is saved under a control number built from form + serial, which the
 * database's UNIQUE index on controlNumber keeps to one record. Who saved it, and with which scan token, is written at the
 * end of the record's device note so a second request can tell a network retry from a second scan of the same paper.
 */
export const SHEET_SERIAL_PATTERN = /^[0-9A-HJKMNP-TV-Z]{8}$/;
/** Original SLSU QF-EX13 papers have no printed serial. They are recognised by a fingerprint of the uploaded files (32 hex characters), which keeps the very same photo or PDF from being saved twice. */
export const PAPER_FINGERPRINT_PATTERN = /^[0-9a-f]{32}$/;
const SHEET_MARK = /\[sheet ([0-9A-HJKMNP-TV-Z]{8}|[0-9a-f]{32}); saved-by (.+); scan ([0-9a-f-]{36})\]$/i;

export const sheetControlNumber = (formId: string, serial: string) => `SCAN-S-${formId}-${serial}`;
export const fingerprintControlNumber = (formId: string, fingerprint: string) => `SCAN-Q-${formId}-${fingerprint}`;
export const sheetMark = (serial: string, savedBy: string, scanId: string) =>
  `[sheet ${serial}; saved-by ${savedBy.replace(/[\u0000-\u001F\u007F;[\]]/g, ' ').replace(/ +/g, ' ').slice(0, 80).trim() || 'an administrator'}; scan ${scanId.toLowerCase()}]`;

export interface SavedSheet { id: string; savedAt: string; savedBy: string; scanId: string }

export function savedSheetFrom(row: { id: string; submittedAt?: string; deviceInfo?: string }): SavedSheet {
  const mark = String(row.deviceInfo || '').match(SHEET_MARK);
  return { id: row.id, savedAt: row.submittedAt || '', savedBy: mark?.[2] || 'an administrator', scanId: mark?.[3]?.toLowerCase() || '' };
}

export const alreadySavedMessage = (saved: SavedSheet) =>
  `This sheet was already saved on ${saved.savedAt ? new Date(saved.savedAt).toLocaleString('en-PH', { timeZone: 'Asia/Manila', dateStyle: 'medium', timeStyle: 'short' }) : 'an earlier date'} by ${saved.savedBy}.`;

/** 'new' = nothing saved yet; 'retry' = the very same scan arriving again; 'duplicate' = another scan of a paper already saved. */
export function classifySave(prior: SavedSheet | null, serial: string, scanId: string): 'new' | 'retry' | 'duplicate' {
  if (!prior) return 'new';
  if (!serial || prior.scanId === scanId.toLowerCase()) return 'retry';
  return 'duplicate';
}
