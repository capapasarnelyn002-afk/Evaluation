# SLSU Evaluation System — QA test report

## Scope and evidence rules

This report records tests executed in `/workspaces/Evaluation` on 2026-11-28 UTC. `PASS` applies only to the stated procedure. The automated public API test substitutes Supabase HTTP responses and invokes the Express app directly, bypassing the Vercel wrapper; it checks local route behavior, **not** live Supabase persistence or Vercel routing. `BLOCKED` means the stated procedure was not executed. No production evaluation, respondent record, credential, or deployment was changed.

The repository exposes `npm run build`, `npm run lint` (`tsc --noEmit`), `npm test`, and `npm start`. It has no `typecheck` script; `npm run lint` supplies the TypeScript check. Local `SUPABASE_URL`, `SUPABASE_SECRET_KEY`, publishable aliases, and `DATABASE_URL` are absent. The connected Vercel account has no project for this Git repository. Its visible Supabase projects, `maoni` and `Capstone`, are both inactive and cannot be established as the production target. The production Vercel project and Supabase project have not been identified.

## Executed checks

| ID | Feature | Procedure | Expected result | Actual result | Status | Evidence | Responsible agent |
| --- | --- | --- | --- | --- | --- | --- | --- |
| QA-001 | Production build | Run `npm run build`. | Vite exits 0 and emits `dist`. | Exit 0; 1,730 modules transformed. Vite reported an existing `__dirname` native-loader warning and large-chunk warnings. | PASS | Terminal run 2026-11-28; `dist/index.html` emitted. | 09 QA / 05 Software |
| QA-002 | TypeScript | Run `npm run lint`. | `tsc --noEmit` exits 0. | Exit 0, no type errors. | PASS | Terminal run 2026-11-28. | 09 QA / 05 Software |
| QA-003 | Existing automated suite | Run `npm test`. | Every included test passes. | 14 passed, 0 failed. Includes input-validation tests and one public-route test with stubbed Supabase responses. | PASS | `npm test` output 2026-11-28; `src/utils/*.test.ts`. Does not prove live database behavior. | 09 QA |
| QA-004 | Local startup | Run `npm start` using the workspace environment. | Server starts only with valid Supabase configuration. | Exit 1 before binding: `Supabase server configuration is missing SUPABASE_URL or a supported service key` at `server.ts:2761`. | FAIL | Terminal run 2026-11-28; no local `.env` or injected Supabase variables. Configuration blocker, not a verified production error. | 07 DevOps / 03 Backend |

## Live acceptance matrix

| ID | Feature | Procedure | Expected result | Actual result | Status | Evidence | Responsible agent |
| --- | --- | --- | --- | --- | --- | --- | --- |
| QA-005 | Supabase connectivity | Use the production application's configured Supabase URL and server key to perform an authenticated table query; run `SELECT 1` in the matching project. | Both requests succeed against the same project. | Not executed against an identified production project. | BLOCKED | Production project and credentials unavailable; connected candidate projects are inactive. | 04 DBA / 07 DevOps |
| QA-006 | Complete schema and RLS | Run `supabase/schema_audit.sql` in the production SQL Editor, review all result sets, and inspect RLS with test roles. | No missing required objects; public roles cannot read private rows. | Audit not run against production. | BLOCKED | Production project unconfirmed. | 04 DBA / 06 Security |
| QA-007 | Valid admin login | Sign in with an authorized active admin account. | Session established; admin dashboard loads real records. | Not executed. | BLOCKED | No authorized production account or site URL. | 03 Backend / 09 QA |
| QA-008 | Invalid login | Submit an incorrect password for a test account. | 401 or safe auth error; no session. | Not executed. | BLOCKED | Production auth unavailable. | 06 Security / 09 QA |
| QA-009 | Logout and persistence | Sign in, refresh, then log out and revisit a protected API. | Session persists across refresh; logout revokes local access; protected API rejects unauthenticated request. | Not executed. | BLOCKED | Production auth unavailable. | 03 Backend / 06 Security |
| QA-010 | Role access | Call admin API with no token and with a participant token. | 401 without session and 403 for non-admin. | Not executed against production. | BLOCKED | No production URL or test roles. | 06 Security / 09 QA |
| QA-011 | Evaluation CRUD | Create, edit, save, publish, close/archive a test form and refresh. | Changes persist in Supabase and retain existing records. | Not executed. | BLOCKED | Production admin and database access unavailable. | 03 Backend / 05 Software |
| QA-012 | Questions and options | Add and edit required questions and answer options, publish, then retrieve the form. | Published JSON contains all configured questions and choices. | Not executed against production. | BLOCKED | Production admin and database access unavailable. | 02 Frontend / 03 Backend |
| QA-013 | Public listing and empty state | Open `/evaluate` when forms exist and when none are available. | Real published forms appear; an empty database returns `[]`, not a database error. | Not executed against production. Local stubbed route test covers the response contract only. | BLOCKED | `src/utils/publicEvaluationApi.test.ts` is not a live DB test. | 03 Backend / 09 QA |
| QA-014 | Valid public link and QR | Open a published `/evaluate/{id}` URL directly and through its QR code on a second device. | Same form loads without login, including activity, sections and options. | Not executed. | BLOCKED | No production URL or published test form. | 02 Frontend / 07 DevOps |
| QA-015 | Invalid, draft, and closed links | Request unknown, malformed, draft, archived, and expired IDs. | Distinct safe 400/404/409/410 responses; valid JSON; no private data. | Not executed against production. Local stubbed route test covers unknown and draft only. | BLOCKED | Production API unavailable. | 03 Backend / 06 Security |
| QA-016 | Required-field validation | Submit a public test form with a missing required answer and with an invalid option. | Server rejects with 400 and saves no response. | Not executed against production. Unit validation tests pass. | BLOCKED | No live test form or DB. | 03 Backend / 09 QA |
| QA-017 | Valid public submission | Submit authorized test answers and consent through the public form. | 201 JSON with submission ID; no login required. | Not executed against production. | BLOCKED | No live test form or DB. | 03 Backend / 09 QA |
| QA-018 | Response persistence | After QA-017, query `evaluations` by returned ID, refresh page, and view from another device. | Exactly one durable Supabase row with expected answers. | Not executed. | BLOCKED | Depends on QA-017 and production access. | 04 DBA / 09 QA |
| QA-019 | Duplicate protection | Retry QA-017 with the same idempotency token and then attempt a second unintended submission. | Retry returns original ID; no unintended duplicate row. | Not executed against production. Local stubbed route test covers token retry only. | BLOCKED | Depends on QA-017 and production access. | 03 Backend / 09 QA |
| QA-020 | Dashboard counts and ratings | Compare dashboard totals, per-activity counts and means to SQL counts/averages before and after QA-017. | UI/API equals actual persisted records; zero responses show zero or empty state. | Not executed. | BLOCKED | Production records and admin access unavailable. | 11 Analytics / 09 QA |
| QA-021 | Reports and exports | Generate report and export from test data; compare totals and scores with SQL. | Report/export reflects persisted responses with no fabricated statistics. | Not executed. | BLOCKED | Production data and admin access unavailable. | 11 Analytics / 09 QA |
| QA-022 | Decision support | Recompute each displayed recommendation from its documented inputs and thresholds. | Values and recommendations match approved methodology. | Not executed. | BLOCKED | Production data unavailable; methodology still needs review. | 11 Analytics / 09 QA |
| QA-023 | Browser and mobile | Test public form and admin flow on mobile viewport, keyboard-only flow, and a second browser. | Controls remain usable and form submission persists. | Not executed. | BLOCKED | No working production/staging URL with live data. | 02 Frontend / 08 Accessibility |
| QA-024 | API routing and JSON | Call `/api/health`, `/api/public/forms`, detail, and submission paths on production; inspect status, content type, and body. | APIs return JSON, never SPA HTML. | Not executed. | BLOCKED | No matching Vercel project or deployed URL. | 07 DevOps / 03 Backend |
| QA-025 | Production logs and environment | Inspect Production runtime logs for failing requests and confirm required variable names/scopes. | Exact failing resource, HTTP/Postgres code, and correct project identified. | Not executed. | BLOCKED | Connected Vercel account has no project for this Git repository. | 07 DevOps |
| QA-026 | Production release smoke | After a reviewed deployment, repeat QA-013 through QA-021 on the deployment URL. | Public evaluation loads, saves, and updates admin analytics. | Not executed; no deployment attempted. | BLOCKED | Depends on P0 diagnosis, migration decision, target verification and QA-005–025. | 07 DevOps / 09 QA / 13 Reviewer |

## Release gate

**BLOCKED — REQUIRES PRODUCTION ACCESS AND P0 VERIFICATION.** Build and local tests pass, but no test has established that the deployed application reaches the intended Supabase project, loads a real published evaluation, persists a real response, or updates analytics. A release reviewer must not approve production on the present evidence.

## OMR scanner changes (December 2026)

Executed in the development workspace with `npm test`, `npm run lint` and `npm run build` after each step. These are **synthetic** tests: pictures drawn by the app's own code, not real paper, pens, phones or webcams. They show that the code does what it says; they say nothing about accuracy on real scans (see `docs/OMR_FIELD_TEST.md`).

| Area | What the automated tests check | Where |
| --- | --- | --- |
| Layout 1 (old) | The geometry of the 2.5 mm layout is byte-for-byte unchanged (SHA-256 of items and drawing), so printed sheets keep matching. | `src/omr/omr.test.ts` |
| Layout 2 (new) | 7.5 mm bubbles, at least 1 mm gap between neighbours, inside the printable area, no overlap between questions, on every page. | `omr.test.ts` |
| Both layouts | Clean read, tilt/shift, sideways and upside-down, noise, multi-page, double mark, faint mark, missing corners, unknown form, shadow. | `omr.test.ts` |
| Layout choice | Old and new sheets of the same form are each read with their own positions; a damaged version strip goes to review (`layout_unreadable`). | `omr.test.ts` |
| Sheet serial | Strip round trip, damage and cross-form rejection, serial survives tilt/noise/rotation, same paper twice reads the same serial. | `omr.test.ts`, `sheetInfo.test.ts` |
| Grouping | Pages with different serials never join; mixed-paper scans are detected. | `group.test.ts`, `sheetInfo.test.ts` |
| Duplicate rule | New / retry / duplicate decision, control number per form, who-saved mark that a file name cannot forge. | `src/utils/sheetSerial.test.ts` |
| Review flags | Flags for multiple, uncertain, low confidence, required blank and unreadable pages on both layouts. | `answers.test.ts` |

A browser run with a mocked API (Playwright, not part of the repository) uploaded printed-sheet PDFs and checked the review banners: new sheet, already saved (Confirm disabled), old sheet without a number, same paper twice in the list. **Not tested**: the live server route against the real database (the duplicate rule rests on the existing unique index on `controlNumber`, which was confirmed in the live schema with a read-only query), real paper, real cameras.

## QF-EX13 scanner (branch feature/qf-ex13-scanner)

Command: `npm test` (new files `src/omr/qf13/qf13.test.ts`, `qf13Api.test.ts`), `npm run lint`, and a browser test on a 390 px phone viewport (Playwright, mock API).

Tested on: rendered copies (150 dpi) of the real QF-EX13 files supplied (blank English, answered English, answered Bisaya, two pages each), plus SIMULATED photographs made from them (tilt 8 and -12 degrees, keystone perspective, dark, shadow, blur + noise, sideways/upside-down) and simulated pen marks (tick, slash, cross, double mark, light pencil, speck). In these, ratings were read in the right column, blanks stayed blank, and doubtful or double marks were sent to review; in the simulated runs no rating was silently wrong. Two pages joined as one respondent (also when given in the wrong order); a missing or repeated page was reported. Server: consent verification required separately, same files refused twice, system-sheet consent rule unchanged.

NOT tested: real photographs of real filled papers (none were available), real pen/pencil variety, real phone cameras. No accuracy figure is claimed.
