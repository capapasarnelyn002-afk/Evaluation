# Offline use: assessment, design and limits

Written for the capstone "Extension Services Evaluation System with Data Analytics". It answers the offline-first task
point by point and states what is built, what differs from the task text, and what is not built.

## 1. Existing architecture (assessment)
- React 19 + Vite + Tailwind front end, Express API (`server.ts`, also run as a Vercel function), Supabase for data and sign-in.
- Participants need no account. Public pages: `/evaluate`, `/evaluate/{form-id}`, `/survey/{survey-id}`; the API is `/api/public/*`.
- Server rules on every public submission: consent required, required fields checked, rate limit (8 per 15 minutes),
  `Idempotency-Key` header turned into a control number `PUB-<key>` with a unique index, so a retry never makes a second row.
- Before the offline work the pages needed the network to load the form (`GET /api/public/forms/{id}`) and to submit.

## 2. What is built
| Requirement | Implementation |
|---|---|
| Cache forms and assets after one online visit | Service worker `public/sw.js`: app shell, public API answers; on every start it also saves **every** open form and survey (`WARM_PUBLIC`) |
| Open forms without internet | Navigation is served from the saved shell; form JSON from the saved data cache; no error page |
| Answer, validate, move between sections offline | Same React form code; validation runs in the browser |
| Auto-save unfinished answers (refresh, closed browser) | **IndexedDB** draft store (`src/utils/draftStore.ts`), restored with a notice and a "Start over" button; removed on submit, on start over, and after 7 days |
| Submit offline | Response saved in the send queue with its own UUID (the idempotency key), confirmation "Saved on this device" (not "submitted") |
| Automatic sync | On app start, when the connection returns, every 30 s, and a "Send now" button; same server validation; retried with the same key; an entry is removed only after the server accepts it |
| Failed uploads stay queued | Network errors and server errors keep the entry; only a definite rejection (for example a closed form) moves it to "could not be sent" |
| Status messages | Offline notice, "saved on this device", "sending", "last attempt did not reach the server", "your saved response was sent" |
| Server time is the official time | `submittedAt` is the server's clock; the device's saved time travels in `X-Queued-At` and is kept in `deviceInfo`; offline responses get `submissionSource = offline_synced` and `syncedAt` |
| Admin view | A response appears in the dashboard only after the server accepted it; offline-synced ones are marked in the submission source |
| Privacy on shared phones | Drafts and the queue are cleared after submit/sync; the name, email and consent of a survey are never kept in a draft |

## 3. Where this differs from the task text, and why
1. **Send queue uses localStorage, not IndexedDB.** The queue holds small text-only responses (at most 100), the code is
   synchronous and unit tested, and the draft store (which can grow) uses IndexedDB. Moving the queue to IndexedDB is possible
   later; it would not change what a participant sees.
2. **No "SYNCED" history on the device.** After the server accepts a response its local copy is deleted on purpose (shared-phone
   privacy). The participant sees "Your saved response was sent." once.
3. **Admin "pending" count is not possible.** Pending responses exist only on the participant's phone; the server cannot count
   what it has not received. The dashboard therefore shows only received responses, and marks the offline-synced ones.
4. **Consent is asked again.** A restored draft never restores the consent box.

## 4. Optional local Wi-Fi event mode (feasibility only, not built)
For an event where nobody opened the form before and there is no internet, a laptop could run a small server on a hotspot,
show a QR code with its address, store responses in a local file or SQLite, and upload them later.
- Feasible with Node on the existing code base.
- Problems: phones treat `http://192.168.x.x` as an insecure address, so service workers and installing do **not** work there;
  some phones refuse to use a Wi-Fi network without internet; the laptop becomes the only copy of the data until it syncs;
  it needs someone to set it up. Printed QR codes of the normal public link, opened once while online, are simpler.
- Recommendation: do not build it for the capstone; list it as future work.

## 5. Limits
- A device must open the site online at least once.
- iPhone Safari can clear site data after about a week of non-use; the app asks the browser to keep it (`storage.persist`), which helps but is not a promise.
- Clearing browser data on the phone deletes responses that were not sent yet.
- Tested with Chromium (desktop and a phone-sized window) on sample data; not yet on real phones or Safari.

## 6. Tests
Unit tests (`npm test`): queue storage, duplicate prevention, retry, rejected entries, draft store (save, restore, replace, clear,
7-day expiry, storage failure), offline-synced recording and server time. Browser tests (outside the repo, sample data):
open offline, submit offline, refresh offline, reconnect and auto-send, draft restored after refresh online and offline.
