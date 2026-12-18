# OMR Scanner (paper questionnaires)

Admin page **OMR Scanner** (Optical Mark Recognition) (`#/scanner`). It reads scans of paper questionnaires that were printed from this system, lets an admin check them, and saves them as normal evaluation records.

## How it works
1. **Print** a blank sheet: *Print a blank scannable questionnaire* → choose a form → choose the number of **copies** → print at 100 % on A4. The layout is generated from the form itself (`src/omr/template.ts`), so no question ids are hard-coded and every form works. Each page has four black corner squares, a code strip (form and page) and a second strip (layout version and **sheet serial**). Every copy gets its own serial, printed as "Sheet no. XXXX-XXXX" at the top and bottom of every page.
2. **Scan** with the IRIScan Express software (300 dpi, whole page) and save as PDF, JPG or PNG. The browser cannot talk to the scanner; files are imported.
3. **Import** (drag and drop, multi-file). PDFs are split into pages (pdf.js), pages are read in a Web Worker (`omr.worker.ts`, `engine.ts`): corner squares → perspective correction → form/page code → how filled each circle/box is.
4. **Grouping**: pages are grouped by the printed form and page numbers (`group.ts`), so one PDF with many two-page questionnaires becomes many respondents.
5. **Review** (side by side: scan left, answers right): multiple marks, faint marks, low confidence, blank required questions and unreadable pages must be resolved by the admin. Handwritten text is shown as a picture crop and typed in. Rotate, reorder and remove pages are available.
6. **Confirm** (blocked when the sheet was already saved, see *Duplicate paper protection*) → status VERIFIED → PENDING SYNC → SYNCING → SYNCED (or FAILED with the reason). Sending uses `POST /api/admin/scanned-evaluations` with an `Idempotency-Key`, so a retry never duplicates a record.

## Sheet layouts and version numbers
| Layout | Printed | Bubble | Second strip |
| --- | --- | --- | --- |
| 1 | before version numbers existed | 2.5 mm radius (5 mm diameter) | none |
| 2 | now | 3.75 mm radius (7.5 mm diameter) | version + serial |

The larger bubbles are easier to shade for farmers and older respondents; rating rows, choice lists and rubric rows were spaced so that neighbouring bubbles keep a clear gap (tests check at least 1 mm) and the page count of a form may grow.
- The **second strip** (`EXT_STRIP`, under the form code) holds: layout version (4 bits), sheet serial (40 bits) and a 12-bit check that also depends on the form code, so a strip cannot be copied onto another form.
- The engine reads the form code first, then the second strip, and picks the layout from the version it reads. A sheet with **no** marks in the second strip is read as layout 1, so sheets already printed with 2.5 mm bubbles still work (`omr.test.ts` fixes the layout-1 geometry with a fingerprint and runs every behaviour test on both layouts).
- A second strip that **has marks but cannot be decoded** is never read as layout 1: the page is held with "the layout of this paper could not be confirmed" and goes to review/rescan. If the reviewer forces the form and page when the form code is unreadable, the latest layout is assumed (limitation).
- Review, answers and crops use the template of the sheet's own layout (`ScannerView.templateOf(formId, sheet)`). Scans saved in the browser before this change have no layout stored and are treated as layout 1.

## Duplicate paper protection
- Each printed copy has a random 40-bit serial (8 characters, `src/omr/template.ts: generateSerial`). Pages of one paper share it; `group.ts` never joins pages with different serials, and a scan whose pages carry different serials is blocked ("not from the same paper").
- **Server** (`server.ts`, `src/utils/sheetSerial.ts`): a sheet with a serial is saved under control number `SCAN-S-<formId>-<serial>`. The existing **UNIQUE index `evaluations_control_number_uidx`** makes a second record impossible even when two requests race; no migration was needed. The record's `deviceInfo` ends with `[sheet <serial>; saved-by <admin>; scan <token>]`.
  - A repeat of the same scan token (a network retry) is accepted as already done (`Idempotency-Key` behaviour is unchanged).
  - Another scan of the same paper is refused with **409** `SHEET_ALREADY_SAVED`: "This sheet was already saved on <date> by <admin>."
  - `GET /api/admin/scanned-evaluations/serial?formId=&serial=` tells the review screen, before the admin confirms, whether the sheet was saved. Both routes are admin-only on the server.
- **Review screen**: a banner shows "Sheet no. … not saved before", or the red already-saved message (Confirm is disabled), or "another scan in this list has the same number". If the server cannot be asked (offline), a warning is shown and the server still refuses a duplicate when the sheet is sent; the sheet then ends as FAILED with the message.
- **Old sheets without a serial** still work; the review shows "No sheet number: check by hand that it has not been saved already." Nothing stops a duplicate of such a sheet except that person.
- Word/PDF-text imports are not printed sheets and have no serial.

Statuses: UPLOADED, PROCESSING, REVIEW REQUIRED, VERIFIED, PENDING SYNC, SYNCING, SYNCED, FAILED. Counters on the page act as filters; records in the system are counted as "Scanned records" and carry a *Scanned* badge in the Submissions Feed (`verificationMethod = scanned_questionnaire`, `submissionSource = offline_synced`; the file name, page count, confidence, number of corrections and reviewer are written to `deviceInfo` and the audit log). No database migration is needed.

## Offline
Scans, readings and corrections are kept in the browser's IndexedDB (`eseda-scans`) and survive refreshes. Everything up to confirmation works without internet; confirmed sheets wait as PENDING SYNC and are sent automatically when the connection returns. A pending sheet cannot be deleted before the server confirms it.

## Honest limits
- **Accuracy is not measured.** The reader is tested only on synthetic scans (tilt, shift, noise, shadow, rotated sheets, faint and double marks, both layouts; `src/omr/omr.test.ts`) and on pictures drawn by the app itself. No accuracy figure exists for real paper, pens, phones or webcams. Follow `docs/OMR_FIELD_TEST.md`, and keep reviewing every sheet. Uncertain, multiple and unreadable answers always go to review; nothing is approved automatically.
- **Only sheets printed by this system** can be read automatically. Other paper forms need the corner squares and code strip.
- **Handwriting is not recognised.** Reliable offline handwriting OCR is not possible in a browser; the app shows a crop for typing instead. Tesseract.js was not added because it would give unreliable text and a large download.
- **TIFF** cannot be opened by browsers: export as PDF/JPG/PNG.
- **OpenCV.js** is not used; the mark reader is plain TypeScript (smaller, works in a worker and in tests).
- **Offline sign-in is not supported**: the admin must already be signed in on the device (and the form list loaded) before going offline.
- Original scan files stay with the staff; the system stores the file name and page count, not the images. (Storing the images in a private bucket is not built: it needs a storage bucket and was left until it is approved.)
- The sheet serial stops the same *printed sheet* being saved twice. It cannot tell that two different papers were filled in by the same person.
- Very large batches (hundreds of pages) are processed one page at a time; keep batches to about 50–100 pages for memory reasons.

## SLSU QF-EX13 Paper Scanner (original forms, no corner marks)

A separate reader for the ORIGINAL SLSU "Extension Activity Evaluation Form" (Doc. Code SLSU-QF-EX13, Revision 02), English and Bisaya. The system-printed sheet scanner above is unchanged. Code: `src/omr/qf13/`, screen: `src/components/scanner/QfScanner.tsx` (section "SLSU QF-EX13 Paper Scanner" on the Scanner page).

**How it reads (no corner squares, no OpenCV, no OCR library; plain TypeScript):**
1. `paper.ts` finds the sheet (largest bright area) and straightens it by perspective transform; if no sheet stands out, the whole picture is the page. Sideways or upside-down pages are tried in every quarter turn.
2. `grid.ts` removes lighting differences and small skew, finds the ruled rating table from its horizontal rules and the five equal narrow columns (1-5), and measures each row's own column positions (so crooked photos still work). Heading rows with merged cells are kept as rows.
3. `read.ts` measures ink in every cell: BLANK (no ink, never 0), MARKED (one clear mark), MULTIPLE (two marks), UNCERTAIN (faint, light-pencil only, or rival ink). Only a clear single mark is taken, and only when its confidence is at least 0.8 and the rows are matched with certainty.
4. `sheet.ts` joins all pages of one respondent: the page whose first row is the CRITERIA heading goes first, rows of all pages are counted and matched to the 30 printed rows (22 ratings + 8 headings). A wrong row count, a missing or repeated page, or ink in a heading row is reported, and the admin must tick that the rows were checked before saving.
5. `formMap.ts` pairs the 22 criteria with the 22 rating questions of the form imported from the QF-EX13 Word file (in order, wording shown), and builds the answers for the existing API. Blank rows are left out (no answer), never saved as 0.

**Not done automatically:** participant details (name, venue, age ...) and the six written answers are NOT read; the admin types them from the paper (no handwriting OCR is included). Speaker names are not captured.

**Consent:** the original form has no consent box. The admin ticks a separate verification; the server (`legacyConsent.verified`) requires it for `scan.source = "qf_ex13"`, writes a `LEGACY_CONSENT_VERIFIED` audit-log entry (admin, time) and a note in the record's `deviceInfo`. It is not stored among the answers. System-printed sheets still require their own consent tick and cannot use this path.

**Duplicates:** there is no printed sheet number, so the control number is `SCAN-Q-<form>-<fingerprint>` (fingerprint of the uploaded files); the existing UNIQUE index on `controlNumber` refuses the very same files twice (HTTP 409). A second photograph of the same paper cannot be recognised. No database migration.

**Tested vs not tested:** see `docs/TEST_REPORT.md`. Thresholds (`T_MARK` 0.02, `T_BLANK` 0.008, firm/light ink levels) were chosen on rendered copies of the real form and SIMULATED photographs. They are NOT calibrated on real photographed papers; run a field test (docs/OMR_FIELD_TEST.md) before relying on it.

## QF-EX13 on real phone photos: straightening by the table's own rules

A real phone photo (paper cut off at the top and bottom, strong tilt and keystone) was not found by the paper-edge method. `src/omr/qf13/mesh.ts` is now the last resort of `readQfPage`: it finds the table's rules as straight lines (Hough, up to about 17 degrees of tilt), takes the six equally spaced rating-column rules, places every row rule, and redraws the page so each cell is a rectangle. It runs only when the earlier methods find no table, so earlier behaviour is unchanged.

Real result (one photo, `fixtures/real-photo-p1.png`, see the test): the table is found and the ticks of rows II.a to IV.c fall in the right columns. Limits seen in that same photo: thin hand-drawn ticks are all shown as "uncertain" (never accepted as clear), and one or two faint row rules were missed, so two rows were joined (the sheet is then not "aligned" and needs the row check). This is one photo, not a field test: no accuracy figure is claimed.
