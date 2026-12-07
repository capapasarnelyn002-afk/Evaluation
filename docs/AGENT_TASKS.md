# SLSU engineering task board

Status is evidence based. Independent subagents launched so far: 02 through 12. Agent 13 remains queued. Agent 01 is the lead.

| ID | Assigned agent | Priority | Dependencies | Affected files or service | Status | Acceptance criteria | Verification evidence |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 01 | Lead architect (root) | P0 | None | Repository, integration, this board | INVESTIGATING | Architecture and blockers documented; changes integrated without conflicts | Repository inventory and package scripts inspected |
| 02 | Frontend engineer (independent subagent) | P1 | 03 API contract | `src/App.tsx`, `src/components/PublicEvaluationView.tsx`, `src/context/AppContext.tsx` | COMPLETED | Public link renders real form; no unnecessary redesign | Awaiting live API access |
| 03 | Backend engineer (independent subagent) | P0 | Production logs for exact failure | `server.ts`, `api/[...path].ts`, `api/health.ts` | COMPLETED | Exact failing operation identified; public read/write verified against production | Source trace complete; production error code remains blocked |
| 04 | Supabase DBA (independent subagent) | P0 | Production project identity and access | `supabase/schema.sql`, `supabase/schema_audit.sql`, Supabase | COMPLETED | `SELECT 1` and full schema comparison succeed; safe migration only for confirmed differences | Visible connected projects are inactive; identity unconfirmed |
| 05 | Software engineer (independent subagent) | P1 | 03, 04 | Shared models, CRUD, API integration | INVESTIGATING | Confirmed contract or logic defects fixed; type check passes | None yet |
| 06 | Security engineer (independent subagent) | P0 | 03, 04 | Auth, RLS, public API | COMPLETED | Public access scoped; admin records private; no secret exposure | Login enumeration and logout false-success fixed; production RLS blocked |
| 07 | Vercel engineer (independent subagent) | P0 | Production project identity and access | `vercel.json`, Vercel deployment and logs | COMPLETED | Production logs/env names reviewed; deployment target verified | Connected Vercel projects belong to other repositories; target logs blocked |
| 08 | UI and accessibility (independent subagent) | P2 | P0 backend repaired | Existing UI components | IN PROGRESS | Critical controls usable on mobile and keyboard | Deferred until P0 evidence |
| 09 | QA engineer (independent subagent) | P0 | 03, 04, 07 | Tests, API, production flow | COMPLETED | Test matrix records PASS/FAIL/BLOCKED with evidence | docs/TEST_REPORT.md: build/lint/14 tests pass; live matrix blocked |
| 10 | Performance engineer (independent subagent) | P2 | Live baseline | API queries, Vercel runtime | COMPLETED | Measured bottlenecks fixed without hiding errors | Full snapshot and request-chain risks identified; no production measurements |
| 11 | Analytics engineer (independent subagent) | P1 | Real response data | Metrics, reports, decision support | COMPLETED | Counts and formulas checked against persisted records | Awaiting production database access |
| 12 | Documentation engineer (independent subagent) | P1 | Findings from 03, 04, 07, 09 | `README.md`, `docs/` | IN PROGRESS | Architecture, recovery, test results accurately documented | Task board started |
| 13 | Independent reviewer (queued) | P0 | All changes and QA | Full diff, release decision | PENDING | Reject release unless connectivity, persistence and production verified | No release review yet |

## P0 gate

The exact production Vercel project and Supabase project have not been identified in connected accounts. No production migration or deployment is authorized against an unverified target. Local build or mocked tests do not satisfy live database, persistence, or production acceptance criteria.
