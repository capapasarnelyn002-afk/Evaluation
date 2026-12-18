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

## Scan mode (live camera): automatic save

Papers taken in Scan mode no longer open the Review panel. All photos taken in one run are grouped into papers by sheet number and page number, then each paper is checked:

- Saved automatically (status VERIFIED, then sent by the normal sync) only when **every** answer is clear, the consent box is ticked on the paper, no required written answer is missing, the sheet number was not already scanned, and the activity is known (the activity linked to the form).
- Anything doubtful is **not** guessed and **not** saved. It is listed as Failed with the reason and "Scan the paper again".
- Handwritten comments are not read by the camera (no OCR). Papers whose required written answers cannot be read are therefore not auto-saved.
- The Review panel was removed everywhere: PDF and photo uploads use the same automatic check and save. Papers that fail are listed as Failed with the reason and must be scanned again.
- The separate "Camera (take photo)" button was removed; photos are taken only with Scan mode (live camera).

## Scan mode (live camera): how a page is taken

Scan mode works like a phone scanner app, but it looks for the four printed corner squares instead of guessing the paper's edges (`src/omr/liveScan.ts`, `src/components/scanner/CameraScanMode.tsx`):

1. **Aiming.** About four times a second a small copy of the camera picture (480 px wide) is checked with the same corner finder the reader uses. When all four squares are found and the shape looks like an A4 sheet (right proportions, not at a steep angle, big enough in the frame), the sheet is outlined in green. Otherwise white corner guides and "Fit the whole sheet in view" are shown.
2. **Auto-capture.** The page is taken by itself once all four corners are found and the sheet has stayed still for about 1.2 seconds. After a page is taken, the next one is taken only when the sheet leaves the view or a different/moved sheet appears, so holding one page does not take it twice. The round button still takes a page by hand at any time.
3. **Straighten and crop.** The corners are found again on the full-size picture and the page is warped (perspective correction) into a flat A4 picture, 1240 × 1754 px (about 150 dpi). If the corners cannot be found (a page taken by hand), the plain photo is kept and marked as possibly unreadable.
4. **Quick check.** Each page is read right away and its thumbnail shows ✓ (all marks clear, with the page number), ⚠ (unclear or double marks) or ✗ (not readable, with the reason). Tap a thumbnail to see the page large and **Retake** it.
5. **Done** sends the pages to the normal automatic check and save described above.

Tested with synthetic camera frames (tilted and sideways sheets on a table, sheet too far, sheet partly out of view; `src/omr/liveScan.test.ts`) and in Chrome with a fake camera stream. It has **not** yet been measured on real phones and real paper: test it with your own phones, light and pens.
- Camera access: the Permissions-Policy header now allows the camera for this site (it was blocked by camera=()). Scan mode tries three camera settings (best to basic), gives a specific message and a Try again button, and has a Phone camera button (the phone's own camera app) as a fallback for any device or browser.
- Scan mode asks for a portrait picture (3:4) and locks the screen to portrait where the browser allows it (full screen on Android Chrome); iPhone cannot lock, but the camera still asks for a portrait picture.
- Corner-square finder: square size is now judged against the short side of the picture (so wide/sideways frames and a paper held farther away are found); added stress tests (blur, noise, dim light, shadow, far away, sideways).
- The "PDF file" button is now "Printer scanner (PDF)": scan answered forms with the printer/flatbed scanner software (300 dpi), save one PDF per batch, upload it; each paper is checked and saved automatically.

## Several files at once, saved to the matching activity

- "PDF file" and "Word file (.docx)" accept many files in one go.
- Filled Word/PDF questionnaires: the title in each file picks the form or survey (and, failing that, an activity whose title matches). With "Save automatically…" ticked (remembered on this device; off by default because it confirms consent), every clear file is saved to the form's activity; a file with an unknown title, unclear marks, a missing required answer, no readable ratings or no matching activity is **not** saved and stays listed with the reason.
- Scanned (printed-sheet) PDFs: each paper is checked and saved to the activity of its form, as described under Scan mode.

## Original scan images (private storage)

- Migration `supabase/migrations/20261218_scan_originals.sql`: private bucket `scan-originals` (JPEG, max 5 MB) and table `scan_images` (evaluation, page, path, sha256; RLS on, no policies, so only the server can use it). Existing tables and records are untouched.
- After a scanned paper is saved, the browser sends each page as a JPEG (max side 1800 px) to `POST /api/admin/scanned-evaluations/:id/images` (admin only, JPEG signature and 3 MB limit checked, one image per page, audit entry `SCAN_IMAGE_STORED`). If this step fails the answers stay saved.
- Admins open the images from the "Original" link next to a Scanned record in the Submissions Feed (`GET …/images`, 10-minute signed links). Records saved before this change, and Word imports, have no image.
