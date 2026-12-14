# Recommendations for the Evaluation System

Findings from a code review, browser testing at phone, tablet and laptop sizes, and a dependency audit. Items are ordered by value. "Done" items were already fixed in the repo.

## Done in this review
- Removed code nothing used: `AdminDashboard.tsx`, `Header.tsx`, `ManagedContent.tsx`, `ParticipantEvaluationView.tsx`, `TrainerDashboardView.tsx`, `ParticipantDashboardView.tsx`, `src/index.ts` (an editor scaffold) and the `.xgrok` folder, plus about 60 unused imports, a dead "new activity" form state, and unused packages (`motion`, `autoprefixer`, `esbuild`).
- `tsconfig.json` now has `noUnusedLocals`, so unused code fails `npm run lint` instead of piling up again.
- The admin screens now load on demand. The first download dropped from 650 kB to 341 kB, which matters most for participants on mobile data opening a public form.
- Added security headers (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`) in `server.ts` and `vercel.json`, and long-term caching for built assets.
- Added a "Skip to main content" link, a focusable main area, a favicon, a theme color and a no-JavaScript message.
- Added a GitHub Actions check that runs lint, tests and build on every push and pull request.
- Fixed `ws` (denial-of-service advisory) with a safe `npm audit fix`.

## High priority
1. **Admin multi-factor authentication.** The app has no code for it. Enabling TOTP in Supabase only allows it. Build: an enrollment screen (QR code), a code prompt after sign-in, and a server check that rejects admin API calls unless the session is `aal2`. Until then, turn off public sign-ups in Supabase and use Google sign-in with 2-Step Verification for admins.
2. **Spreadsheet import library.** `exceljs` brings 7 advisories (mostly through `unzipper`, `archiver` and `glob`). Practical risk is low here because import is admin-only and files are read in memory, but add a file size and type limit on import and plan a move to a maintained alternative. The automatic fix suggests a downgrade, so do not run `npm audit fix --force`.
3. **Backups.** Turn on Supabase daily backups (point-in-time recovery if the plan allows) and test one restore. Evaluation data cannot be collected again.
4. **Data privacy notice.** Show a short notice on the public form saying what is collected, why, who sees it and how long it is kept (RA 10173). The consent checkbox exists; the notice text and retention period do not.

## Medium priority
5. **Real page addresses for admin screens.** The admin area switches views in memory, so there is no link to a page, the browser Back button leaves the app, and refresh returns to the dashboard. Adding routes (for example `/admin/surveys`) fixes all three.
6. **End-to-end tests.** Only helper functions are tested (14 tests). Add browser tests for sign-in, creating an activity, publishing a form and submitting a public evaluation, and run them in CI.
7. **Split the very large files.** `WebsiteAppearanceManager.tsx` (about 3,500 lines), `server.ts` (about 3,000) and `AppContext.tsx` (about 1,700) are hard to change safely. Split by feature.
8. **Reuse one set of UI parts.** Buttons, inputs, cards and tables are styled separately in each screen. A small shared set (`Button`, `Input`, `Card`, `Table`, `EmptyState`) keeps the look consistent and cuts code.
9. **Contrast check for custom colors.** Admins can pick any theme colors. Warn in the Appearance screen when text and background fall below WCAG AA contrast.
10. **Monitoring.** Add an uptime check on `/api/health` and error reporting (Sentry or similar) so problems are seen before users report them.

## Nice to have
11. **Spam protection on the public form.** Submissions are already rate-limited. A CAPTCHA (for example Cloudflare Turnstile) can be added only if abuse appears.
12. **Export reports as PDF** in addition to CSV and Excel, for accreditation files.
13. **Email or in-app reminder** to coordinators when an activity form is about to close and responses are below target.
14. **Screen reader pass.** Test the public form and the admin menu with NVDA or VoiceOver. Automated checks pass, but they cannot judge reading order.
