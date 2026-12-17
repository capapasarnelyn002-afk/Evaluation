# OMR Scanner (paper questionnaires)

Admin page **OMR Scanner** (Optical Mark Recognition) (`#/scanner`). It reads scans of paper questionnaires that were printed from this system, lets an admin check them, and saves them as normal evaluation records.

## How it works
1. **Print** a blank sheet: *Print a blank scannable questionnaire* → choose a form → print at 100 % on A4. The layout is generated from the form itself (`src/omr/template.ts`), so no question ids are hard-coded and every form works. Each page has four black corner squares and a small code strip that says which form and which page it is.
2. **Scan** with the IRIScan Express software (300 dpi, whole page) and save as PDF, JPG or PNG. The browser cannot talk to the scanner; files are imported.
3. **Import** (drag and drop, multi-file). PDFs are split into pages (pdf.js), pages are read in a Web Worker (`omr.worker.ts`, `engine.ts`): corner squares → perspective correction → form/page code → how filled each circle/box is.
4. **Grouping**: pages are grouped by the printed form and page numbers (`group.ts`), so one PDF with many two-page questionnaires becomes many respondents.
5. **Review** (side by side: scan left, answers right): multiple marks, faint marks, low confidence, blank required questions and unreadable pages must be resolved by the admin. Handwritten text is shown as a picture crop and typed in. Rotate, reorder and remove pages are available.
6. **Confirm** → status VERIFIED → PENDING SYNC → SYNCING → SYNCED (or FAILED with the reason). Sending uses `POST /api/admin/scanned-evaluations` with an `Idempotency-Key`, so a retry never duplicates a record.

Statuses: UPLOADED, PROCESSING, REVIEW REQUIRED, VERIFIED, PENDING SYNC, SYNCING, SYNCED, FAILED. Counters on the page act as filters; records in the system are counted as "Scanned records" and carry a *Scanned* badge in the Submissions Feed (`verificationMethod = scanned_questionnaire`, `submissionSource = offline_synced`; the file name, page count, confidence, number of corrections and reviewer are written to `deviceInfo` and the audit log). No database migration is needed.

## Offline
Scans, readings and corrections are kept in the browser's IndexedDB (`eseda-scans`) and survive refreshes. Everything up to confirmation works without internet; confirmed sheets wait as PENDING SYNC and are sent automatically when the connection returns. A pending sheet cannot be deleted before the server confirms it.

## Honest limits
- **Accuracy is not measured.** The reader is tested only on synthetic scans (tilt, shift, noise, rotated sheets, faint and double marks; `src/omr/omr.test.ts`). Test with real IRIScan output and your pens before relying on it, and keep reviewing every sheet.
- **Only sheets printed by this system** can be read automatically. Other paper forms need the corner squares and code strip.
- **Handwriting is not recognised.** Reliable offline handwriting OCR is not possible in a browser; the app shows a crop for typing instead. Tesseract.js was not added because it would give unreliable text and a large download.
- **TIFF** cannot be opened by browsers: export as PDF/JPG/PNG.
- **OpenCV.js** is not used; the mark reader is plain TypeScript (smaller, works in a worker and in tests).
- **Offline sign-in is not supported**: the admin must already be signed in on the device (and the form list loaded) before going offline.
- Original scan files stay with the staff; the system stores the file name and page count, not the images.
- Very large batches (hundreds of pages) are processed one page at a time; keep batches to about 50–100 pages for memory reasons.
