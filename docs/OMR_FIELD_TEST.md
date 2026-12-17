# OMR field test: real paper, real cameras

**Purpose.** Find out how well the OMR Scanner reads real printed sheets. Today the reader has only been tested on pictures drawn by the program, so **there is no accuracy figure**. This protocol produces one. Fill in the tables below with what actually happens; do not copy or estimate numbers.

**Rule.** Only results written in the results tables may be reported. Do not publish an accuracy percentage that did not come from this test.

## 1. What you need
- One evaluation form with: a rating row (1 to 5), a single-choice question, a multiple-choice question, a yes/no question, a rubric table, and the consent box. A form with two or three pages is fine.
- 20 printed sheets of that form: OMR Scanner → *Print a blank scannable questionnaire* → choose the form → **Copies: 20** → print at 100 % (actual size, no "fit to page"), A4, plain white paper. Every copy has its own sheet number. Write the sheet number of each paper (top right, "Sheet no. XXXX-XXXX") in the results table.
- 1 or 2 old sheets printed before this update (small bubbles, no sheet number), if you still have them, for test 10.
- A dark pen (the pen your respondents will really use) and a pencil for the "light shading" sheets.
- A phone (rear camera, Scan mode and Camera button) and a laptop webcam (Camera button or Scan mode on the laptop). Record the model of each.
- A table or desk, a window or lamp for the shadow test, and a printed copy of the results table.

## 2. Before you scan: write the answer key
For each sheet, shade the answers by hand **and write down what you meant** in the results table (the "Expected" column). Do this before scanning, so the expected answer is never influenced by what the reader says. Use a different answer pattern on different sheets, and use all five rating values across the test.

## 3. The 20 sheets
Each sheet is photographed **twice**: once with the phone, once with the laptop webcam (40 captures in total). Use the *Camera* or *Scan mode* of the OMR Scanner for every capture; the same sheet may be photographed again for the next device. The conditions:

| Sheets | Condition | What to do | What a correct system does |
| --- | --- | --- | --- |
| S01–S04 | Clean shading | Fill each chosen circle/box fully with the dark pen. Flat paper, even light, whole page in view. | Reads every answer; little or nothing flagged. |
| S05–S07 | Light shading | Fill lightly with a pencil, or only tick/half-fill. | Reads it or **flags** it for review. Never a silently wrong answer. |
| S08–S09 | Two marks on one question | On three single-choice rows, shade two bubbles. | Flagged as "More than one mark". |
| S10 | Old sheet (no sheet number) | Use a sheet printed before this update, if you have one. Mark it like S01. | Read with the old layout; review shows "No sheet number". If you have none, record "not tested". |
| S11–S12 | Blank questions | Leave several required and optional questions empty. | Required blanks flagged; optional blanks stay blank. |
| S13–S14 | Tilted photo | Photograph with the sheet turned about 10° and then about 20°. | Read correctly, or flagged / rescan requested. |
| S15–S16 | Shadow | Put your hand, the phone or a window frame so a shadow crosses the answers. | Read correctly or flagged. |
| S17 | Blurry photo | Move the camera slightly while shooting, or take it out of focus. | Flagged or "could not be read"; never confidently wrong. |
| S18 | Cropped corner | Cut off one black corner square in the photo (the corner is outside the picture). | "Could not be read" and sent to review/rescan. |
| S19–S20 | Same sheet scanned twice | Scan S19 and confirm it. Then scan S19 **again** (new photo, same paper). Repeat with S20 using the other device. | The second save is refused: "This sheet was already saved on … by …". |

Test S19–S20 against the real system with a test form, so the server rule is exercised. Delete the test records afterwards only through the normal admin screens.

## 4. How to scan and record
1. Scan the sheet (Scan mode or Camera). Open its review.
2. **Before changing anything**, copy what the reader read for each answer into the "Read" column, and note whether the item was flagged (amber).
3. Then correct the sheet as you normally would. Do not edit the "Read" column afterwards.
4. For each item, mark "Correct" yes if *Read* equals *Expected* (a flagged item counts as read-as-shown; the reviewer's correction is not the reader's result).
5. Note the time it took per sheet if you want a speed figure.

## 5. Results table (one row per question per capture)
Copy this table (or `docs/omr_field_test_results_template.csv`) into a spreadsheet. One row per answered or intentionally blank question.

| Sheet no. | Sheet ID (S01…) | Device | Condition | Page | Question | Expected answer | Read answer | Flagged (yes/no) | Correct (yes/no) | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| | | | | | | | | | | |

Per-sheet summary:

| Sheet ID | Device | Page readable (yes/no) | Items | Items correct | Items flagged | Wrong and **not** flagged | Duplicate refused (S19–S20 only) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| | | | | | | | |

## 6. Formulas
Let, over all captures (or any subset, such as one device or one condition):
- **N** = items in the results table (rows).
- **C** = rows with Correct = yes.
- **F** = rows with Flagged = yes.
- **W** = rows with Correct = no.
- **WU** = rows with Correct = no **and** Flagged = no (wrong, and nobody was warned).
- **FC** = rows with Flagged = yes **and** Correct = yes (flagged but actually right: extra work, not an error).

| Measure | Formula | Meaning |
| --- | --- | --- |
| Overall accuracy | C / N × 100 | Share of answers read right, ignoring flags. |
| Silent error rate | WU / (N − F) × 100 | Of the answers that were **not** flagged, how many were wrong. This is the number that matters for trust: it should be near zero. |
| Flag rate | F / N × 100 | How much review work the reader creates. |
| Flag usefulness | (F − FC) / F × 100 | Of the flagged items, how many really needed attention. |
| Wrong answers caught | (W − WU) / W × 100 | Of the wrong answers, how many were flagged. |
| Page read rate | readable pages / pages scanned × 100 | Pages that were identified (form, page, corners). |
| Duplicate catch rate | refused second saves / second saves tried × 100 | Should be 100 % with serials. |

Report each measure **per condition and per device** (a table with the same rows as section 3). A good overall figure can hide a condition that fails.

## 7. Deciding if it is good enough
Decide your targets **before** the test (for example: what silent error rate is acceptable for your data), write them here, and compare after:

| Measure | Target decided before the test | Result | Met (yes/no) |
| --- | --- | --- | --- |
| Silent error rate | | | |
| Overall accuracy | | | |
| Page read rate | | | |
| Duplicate catch rate | | | |

If a condition has a silent error, note the sheet, the device and the question, keep the picture, and report it so the reader or the printing advice can be improved. Do not tune thresholds until the failing captures are saved, because tuning changes the next result.

## 8. Notes for the report
- Say how many sheets, captures and items were actually tested, the devices, the pen and the paper.
- Report failed or skipped conditions as such ("not tested"); do not leave them out.
- This test measures the reader. The admin review (every flagged item, every sheet confirmed by a person) is a separate safeguard; the numbers above do not include corrections made during review.
