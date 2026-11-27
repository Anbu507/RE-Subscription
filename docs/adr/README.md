# Architecture Decision Records

Every decision that would be expensive to reverse gets a short record here: what we chose, what we rejected,
and what it costs us. Design documents ([`../ARCHITECTURE.md`](<../ARCHITECTURE.md>), [`../DATA-MODEL.md`](<../DATA-MODEL.md>))
describe the *current* design; an ADR explains *why*, and supersedes a design document when they disagree.

Format follows Michael Nygard's template. Statuses: `Accepted` · `Superseded by ADR-NNNN` · `Rejected`.

| ADR | Title | Status |
|---|---|---|
| [0001](<0001-record-architecture-decisions.md>) | Record architecture decisions | Accepted |
| [0002](<0002-one-process-express-serves-api-and-spa.md>) | One process: Express serves the API and the built SPA | Accepted |
| [0003](<0003-sqlite-as-system-of-record.md>) | SQLite as the system of record, on persistent disk | Accepted |
| [0004](<0004-append-only-subscription-history.md>) | Subscriptions are append-only; the current period is derived | Accepted |
| [0005](<0005-money-as-integer-paise.md>) | Money is stored and transported as integer paise | Accepted |
| [0006](<0006-civil-dates-and-app-computed-today.md>) | Civil dates + an app-computed Asia/Kolkata "today" | Accepted |
| [0007](<0007-server-side-sessions-and-backend-authorisation.md>) | Server-side sessions and backend-enforced capabilities | Accepted |
| [0008](<0008-archive-never-delete-append-only-audit.md>) | Archive, never delete; append-only audit trail | Accepted |
| [0009](<0009-minimal-dependency-posture.md>) | Minimal dependency posture (Node built-ins over npm packages) | Accepted |

## Conventions

* A decision is only "made" when it lands in an ADR **and** the code or a test enforces it.
* Dates are ISO. Numbers are never re-used; a reversal gets a new ADR that supersedes the old one.
* If an ADR conflicts with `docs/ARCHITECTURE.md`, the ADR wins and the design doc gets a pointer.
