# SLSU-Hinunangan Extension Services Evaluation System

A web system where administrators build evaluation forms and surveys for extension activities, and participants submit evaluations from any device. Built with React, Vite, Tailwind, Express and Supabase, and deployed on Vercel.

Before changing anything, run `npm run lint`, `npm test` and `npm run build`. They also run automatically on every push through GitHub Actions. See [`docs/RECOMMENDATIONS.md`](./docs/RECOMMENDATIONS.md) for the prioritized improvement plan.

## Run Locally

**Prerequisites:**  Node.js


1. Install dependencies:
   `npm install`
2. Copy `.env.example` to `.env.local` and set `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, and `SUPABASE_SECRET_KEY`. Set `GEMINI_API_KEY` if AI reporting is needed. Vite uses the public `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` (or `SUPABASE_ANON_KEY`) for browser OAuth; explicit `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` values can also be supplied.
3. In the Supabase SQL Editor, run all of [`supabase/schema.sql`](./supabase/schema.sql). Re-run it after pulling schema updates.
4. Run the app:
   `npm run dev`

The server requires Supabase configuration and stores users, activities, forms, evaluations, surveys, responses, audit logs, settings, and themes in separate tables. Successful data-changing requests are committed through a database transaction before the API reports success. It does not create default users or demo records. The SQL creates an Auth trigger that adds application profiles for email/password and invited users. Only active administrator accounts can sign in to the dashboard or call protected application APIs. Google sign-ins are limited to users with an existing application profile. To grant administrator access, run `update public.users set role = 'admin' where email = 'your-user@example.com';` with the appropriate email in the SQL Editor.

## Customizing the look
Administrators open **Appearance & Typography** in the sidebar to change colors, fonts and the sidebar. **Login Page** in the sidebar changes the sign-in page: the logo (upload your own, size, shape, left/center/right position, inside the panel or above the form), the split or centered layout, wording, colors and which buttons are shown. A live preview shows computer and phone views before saving. Settings are validated on the server before they are stored.

## Public activity evaluations

Administrators can publish a form assigned to an active or upcoming extension activity from **Evaluation Form Builder**. The builder provides a public URL. Participants can open `/evaluate/{form-id}` without signing in; `/evaluate` lists currently available public forms. Only published forms with public submissions enabled and an active activity are served. An optional form expiration date and the activity deadline close the link automatically. Public submissions are validated server-side, rate-limited by a database-backed per-form/network window, idempotent on retry, and stored as anonymous evaluation records in the existing evaluation table. To accept the related schema additions, re-run [`supabase/schema.sql`](./supabase/schema.sql).

Administrator profile name, department, and title changes are saved to the application user record; email remains managed by Supabase Auth. Password changes verify the current password and update the signed-in Supabase Auth account. User removal deactivates the account rather than deleting it, preserving its record and evaluation history. Survey definitions and responses are validated by the API before persistence. Removing a survey offers two choices: **Archive** closes it and keeps its responses, while **Delete permanently** removes the survey and all of its responses from the database and cannot be undone.

Each published survey has a public link, `/survey/{survey-id}`, shown on its card in **Surveys** with Copy and Open buttons. Participants fill it in without signing in; open surveys are also listed on `/evaluate`. Public survey submissions use the same protections as public forms: server-side validation, a consent checkbox, a rate limit per survey and network, and safe retries. Surveys marked anonymous never store a name or email. A survey closes when it is archived, before its start date and after its end date. Multi-factor authentication is not configured by this application and must be enabled in the institutional Supabase Auth setup.

Website appearance and institutional settings are read directly from their authoritative Supabase rows. The app waits for authentication and the saved appearance configuration before rendering any page. Configuration API responses are sent with no-store headers, and administrators refresh saved configuration on focus and every 30 seconds while visible. Each configuration row has a database-managed version; saves use optimistic concurrency and return a conflict instead of overwriting edits made on another device. General application snapshot saves do not write configuration rows.

`SUPABASE_SECRET_KEY` is server-only; never prefix it with `VITE_` or expose it in the browser. The app uses Supabase's REST and Auth APIs, so it does not need the PostgreSQL connection string or its database password.

### Enable Google sign-in

Google sign-in uses Supabase OAuth and is limited to users who already have a matching row in `public.users`. New Google accounts are not automatically granted an application profile.

1. In Google Cloud Console, create a **Web application** OAuth client. Add your deployed app origin and `http://localhost:3000` as authorized JavaScript origins. Set the authorized redirect URI to `https://<project-ref>.supabase.co/auth/v1/callback`. If the Google consent screen is in testing mode, add allowed Google accounts as test users.
2. In Supabase, open **Authentication → Sign In / Providers → Google**, enable the provider, and enter the Google client ID and client secret.
3. In Supabase **Authentication → URL Configuration**, add the deployed app URL (for example `https://your-project.vercel.app/**`) and local URL (`http://localhost:3000/**`) to the redirect URL allow list.
4. Ensure Vercel has `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` configured for the deployment, or set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` to those same public values. Redeploy after changing them because Vite embeds public configuration during the build. Never put the Supabase secret key in a `VITE_` variable.
5. Apply the updated [`supabase/schema.sql`](./supabase/schema.sql) in the Supabase SQL Editor. Ensure the Google account has an existing app profile with the correct Auth user ID and `active` status. Google sign-in does not promote users; adjust `role` separately if administrator access is required.

## Database readiness and recovery

Run [`supabase/schema_audit.sql`](./supabase/schema_audit.sql) in the intended Supabase project's SQL Editor. It is read-only and reports missing tables, columns, functions, the submission uniqueness index, RLS, and service-role table access. Back up production data before applying any repair. The version-controlled [`supabase/schema.sql`](./supabase/schema.sql) defines the application schema and is the SQL Editor script for a project that has not yet been initialized; review audit findings before rerunning it on a populated project.

The server uses Supabase's HTTPS Data API, so `DATABASE_URL`, a direct PostgreSQL password, and a connection pool are not required. Keep `SUPABASE_SECRET_KEY` server-side and use the same project for the URL and both keys. An empty public evaluation list is valid and returns `[]`; `/api/health` returns HTTP 503 if the database or required schema checks fail.

## Deploy to Vercel

Import the repository into Vercel and set `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, `VITE_SUPABASE_URL`, and `VITE_SUPABASE_PUBLISHABLE_KEY` in the project environment variables. Set `GEMINI_API_KEY` if AI features are needed. The Vercel API function in [`api/[...path].ts`](./api/[...path].ts) serves the Express API, while Vite's production build is served from `dist`. Run or re-run [`supabase/schema.sql`](./supabase/schema.sql) in the Supabase SQL Editor before deploying schema changes. The latest schema includes versioned appearance/settings save functions and a direct configuration read function. `GET /api/health` checks Supabase connectivity, the required tables and columns, and the application snapshot. It returns HTTP 503 until all checks pass. `GET /api/database/status` uses the same readiness check. Public form reads use the database tables directly, and public submissions are inserted into `evaluations` with an idempotency key. Loading the server snapshot does not write or reseed database data.

## Administrator sign-in on more than one device
An administrator account can be signed in on **one laptop and one cellphone at the same time, and no other devices**. Signing in on a second laptop replaces the first laptop (which is told "signed in on another laptop" and must sign in again); the cellphone is not affected, and the other way round. Phones and tablets count as the cellphone slot. The two places are stored in the account's Supabase `app_metadata.device_sessions` (no database migration) and checked on every API request and token refresh (`src/utils/deviceSessions.ts`, `server.ts`). The device kind comes from the browser's User-Agent, so this is a convenience limit, not a defence against someone who disguises their browser.
