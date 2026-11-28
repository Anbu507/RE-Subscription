# Phase 2 — Frontend Application and Dashboard: what shipped

Status: **complete and verified** · Reviewed before Phase 3 begins.
Companion: [`PHASE-1.md`](<PHASE-1.md>) (backend foundation).

---

## 1. Summary

The gym now has a usable application: sign in, see the register, check a member at the gate, add/edit/archive
members, and read a dashboard built from real database rows. The legacy single-file app is untouched; the new
interface is React + Vite + Tailwind, served by the same Express process as the API (one origin, first-party
cookies, no CORS).

Nothing in this phase invents data. Anything the backend cannot produce yet (subscriptions, payments, revenue)
is labelled unavailable rather than shown as a confident zero.

---

## 2. Screenshots

All captured from the running application against a demo database, at 1440×900 (desktop) and 390×844 (phone).

| File | Screen |
|---|---|
| [`01-login.png`](<screenshots/01-login.png>) | Sign-in with the brand panel |
| [`02-dashboard.png`](<screenshots/02-dashboard.png>) | Dashboard: KPIs, 6-month registration chart, quick actions, "coming next" |
| [`03-members.png`](<screenshots/03-members.png>) | Member register with status colours, plans, dues, row actions |
| [`04-member-profile.png`](<screenshots/04-member-profile.png>) | Member profile: membership card, contact, record metadata |
| [`05-gate-active.png`](<screenshots/05-gate-active.png>) | Gate lookup — green ACTIVE verdict |
| [`06-gate-expiring.png`](<screenshots/06-gate-expiring.png>) | Gate lookup — orange EXPIRING SOON verdict |
| [`07-gate-expired.png`](<screenshots/07-gate-expired.png>) | Gate lookup — red EXPIRED verdict |
| [`08-add-member.png`](<screenshots/08-add-member.png>) | Register-new-member dialog (the counter's most frequent action) |
| [`09-mobile-dashboard.png`](<screenshots/09-mobile-dashboard.png>) | Phone layout: drawer navigation, stacked KPIs |
| [`10-mobile-gate.png`](<screenshots/10-mobile-gate.png>) | Phone layout: gate lookup verdict |

Regenerate with `node web/e2e/screenshots.mjs` (starts its own server and demo database).

---

## 3. Frontend structure

```
web/
├─ index.html                 document shell (no CDN, no inline script)
├─ vite.config.js             dev proxy /api → :3000 · build → web/dist
├─ public/favicon.svg
├─ e2e/
│  ├─ harness.mjs             starts a real server + throwaway DB, launches local Chrome
│  ├─ acceptance.mjs          20 browser checks (login → register → archive → gate → responsive)
│  └─ screenshots.mjs         captures docs/screenshots/*.png against demo data
└─ src/
   ├─ main.jsx                Router + Toast + Auth providers
   ├─ styles.css              Tailwind v4, design tokens, focus/reduced-motion rules
   ├─ app/App.jsx             route table + document titles
   ├─ components/
   │  ├─ layout/AppShell.jsx  sidebar, mobile drawer, top bar, user menu, skip link
   │  └─ ui/                  Button, Form (Field/Input/Select/Textarea/Search/Password),
   │                          Surface (Card/StatTile/SectionTitle), Feedback (Alert/Empty/
   │                          Skeleton/ErrorState/PageLoader), Badges, Modal + ConfirmDialog,
   │                          Toast, Pagination, Icons (inline SVG set)
   ├─ features/
   │  ├─ auth/                AuthProvider, RouteGuards, LoginPage
   │  ├─ dashboard/           DashboardPage (KPIs, chart, recent members)
   │  ├─ gate/                GatePage (instant lookup + verdict card)
   │  ├─ members/             MembersPage, MemberProfilePage, MemberFormModal,
   │  │                       ArchiveMemberDialog, api.js
   │  ├─ placeholders/        Renewals / Payments / Reports phase pages
   │  └─ NotFoundPage.jsx
   ├─ hooks/useAsync.js       useAsync / useDebounced / useNow
   └─ lib/                    api.js (the only HTTP layer), format.js, navigation.js
```

**Layering rule:** components never call `fetch`. Feature `api.js` modules call `lib/api.js`, which is the only
place that knows about URLs, the CSRF header, credentials and the error envelope.

---

## 4. Pages and behaviour

| Route | Page | What works |
|---|---|---|
| `/login` | Sign in | validation, disabled-until-valid submit, distinct messages for bad credentials / lockout / rate limit / disabled account, password reveal |
| `/` | Dashboard | 4 primary KPIs, 4 secondary stats, 6-month registration chart (also a screen-reader table), quick actions, recent members, "coming next" |
| `/gate` | Gate lookup | one big search field, debounced exact-then-fuzzy lookup, verdict card with days remaining, dues badge, archived notice, unknown-ID state, `Enter`→profile, `Esc`→clear |
| `/members` | Register | search (ID/name/mobile), status/expiry/sort filters, pagination, add (modal), edit, archive (reason required), restore, duplicate-ID error, duplicate-mobile warning |
| `/members/:id` | Profile | identity band, membership card (or "no active subscription"), contact, record metadata, remarks, edit/archive/restore, 404 state |
| `/renewals` | Phase 4 | explains what is coming, what works today |
| `/payments` | Phase 4 | same |
| `/reports` | Phase 5 | same |
| `*` | Not found | inside the shell, with a route back |

**Registration speed** (the counter's hot path): the dialog opens with focus in Member ID, offers the next free
number ("Use suggested ID #7017"), requires only ID + name + mobile, and has **Save & add another** which clears
the form but keeps the join date — so a queue of new joiners takes seconds each.

---

## 5. API integration

| Screen | Endpoint | Notes |
|---|---|---|
| Login / session | `POST /auth/login`, `POST /auth/logout`, `GET /auth/me` | cookie session; capabilities drive which controls render |
| Dashboard | `GET /dashboard/summary` | **new in Phase 2**; one call returns members, registrations, recent members and explicit availability flags |
| Gate | `GET /gate/lookup?q=` | exact ID first, then name/mobile substring |
| Register | `GET /members` (+ `q`, `status`, `expiry`, `sort`, `page`, `page_size`) | filters and pagination are server-side |
| Add | `POST /members` | 409 duplicate code, `meta.warnings` for duplicate mobile |
| Edit | `PATCH /members/:id` | only editable fields are sent (identity is immutable server-side) |
| Archive / restore | `POST /members/:id/archive` (`reason`), `/restore` | confirm dialog requires a reason |
| Profile | `GET /members/:id` | derived status, days remaining, dues |
| Suggestions | `GET /members/next-code`, `GET /members/check-code` | on dialog open and on blur |

Session handling: a `401` from **any** endpoint fires one handler that clears auth state; every guarded route then
redirects to `/login` and remembers where the user was going, so signing in returns them there.

The dashboard endpoint reports `subscriptions`, `payments` and `reports` as
`{ available: false, reason: "…Phase 4/5" }`. The UI renders those as "—" with an explanation, never as ₹0 or 0
members. When Phase 4 lands, the same fields become numbers and the UI needs no reshaping.

---

## 6. Tests

### Browser acceptance — 20/20 (`node web/e2e/acceptance.mjs`)

Real Chrome, real server, throwaway database, ~25 seconds total:

| # | Check |
|---|---|
| 1 | anonymous visitor is redirected from `/members` to `/login` |
| 2 | sign-in button disabled until both fields are filled |
| 3 | wrong password shows a readable error and stays on `/login` |
| 4 | owner signs in and the dashboard renders with their name |
| 5 | dashboard reports **0** members and **—** (not 0) for active memberships on a fresh DB |
| 6 | a member can be registered through the UI (toast + row appears) |
| 7 | dashboard total matches the database after registering |
| 8 | duplicate Member ID is refused with a field-level message and creates nothing |
| 9 | search finds members by ID, by name and by mobile; empty state for no match |
| 10 | editing a member updates the register |
| 11 | archiving removes the member from the register but keeps the record (visible under Archived) |
| 12 | restoring brings the member back |
| 13 | profile shows identity, code and the "no active subscription" state |
| 14 | gate lookup shows the correct verdict card for a member without a plan |
| 15 | gate lookup invents nothing for an unknown ID |
| 16 | a failed API call shows an error state whose retry recovers |
| 17 | an expired session redirects to login instead of showing an empty page |
| 18 | staff can register but never sees archive controls (server-enforced, UI-hidden) |
| 19 | phone viewport: sidebar hidden, drawer works, table becomes cards |
| 20 | signing out returns to login and the session no longer works |

### Backend — 113/113 (`pnpm test`)

Phase 1's 105 tests still pass, plus 7 dashboard contract tests and 1 SPA-serving test. The dashboard tests prove
the numbers move correctly when a real subscription row is present: inactive → active → expiring → expired.

### Production build

```
dist/index.html                  0.72 kB │ gzip:   0.40 kB
dist/assets/index-*.css         45.39 kB │ gzip:   8.23 kB
dist/assets/index-*.js         359.80 kB │ gzip: 108.33 kB
```

One CSS file, one JS file, no CDN requests, no in-browser JSX compilation (the legacy approach is gone).

---

## 7. Design system

* **Surfaces:** `zinc-950` page, `zinc-900/60` cards, `zinc-800` hairlines — the original dark identity.
* **Accent:** `lime-400` only for the primary action, active navigation and positive status. Everything else is
  zinc, so attention goes where the owner needs it.
* **Status vocabulary:** one source (`lib/format.js` `STATUS_META`) drives badges, gate verdicts and colours:
  green = active, orange = expiring, red = expired / no plan / cancelled.
* **Type scale:** 10–11 px uppercase labels, 12–14 px body, 20–30 px numerals with `tabular-nums` so figures do not
  jiggle.
* **Motion:** 180 ms rise-in on toasts/modals only, and disabled entirely under `prefers-reduced-motion`.
* **Accessibility:** labelled controls, `aria-invalid` + `aria-describedby` on errors, focus trap and Escape in
  modals, visible focus rings, skip link, keyboard-reachable menus, screen-reader table behind the chart,
  `role="alert"` for errors, status text alongside colour (never colour alone).
* **Responsive:** sidebar → drawer below `lg`; tables → cards below `md`; KPI grid 2-up on phones.

---

## 8. Deliberate deviations and notes

| Item | Decision | Why |
|---|---|---|
| Icons | ~25 inline SVG paths in one component | "professional icons" without adding an icon package (same reasoning as ADR-0009) |
| Static serving | Express serves `web/dist` with SPA fallback; asset hash → immutable cache, `index.html` → no-cache | one origin, first-party cookies, one deploy |
| API tests | opt out of static serving (`meta.serveWeb: false`) | test expectations must not depend on whether a build ran |
| Demo data | `server/scripts/demo-data.mjs`, refuses `NODE_ENV=production` | screenshots and UAT need believable rows; production must never receive them |
| E2E browser | Playwright driving the **installed** Chrome (`channel: 'chrome'`) | no 100 MB browser download; the tests exercise the real engine |
| Test hooks | a few `data-testid` attributes | stable selectors without testing implementation details |
| Build sandbox | Vite/esbuild and Chrome need child processes, so build and E2E run outside the restricted sandbox | documented environment limitation, not an app requirement |

---

## 9. Known limitations (deliberate)

1. **Renewals, Payments, Reports are explanatory placeholders.** They state what is coming and link to what works
   today. No dead forms, no fake tables.
2. **No subscription or payment UI**, by instruction: those are Phase 4. The dashboard says so, and the profile
   shows "History arrives with subscriptions".
3. **Member photos are not uploadable** (the schema has `photo_path`, the UI shows initials). No upload pipeline
   yet.
4. **No settings/plans/users screens.** The API exists; the owner-facing screens come after the core money flows.
5. **English only.** Copy is centralised enough to translate later; no i18n framework was added.
6. **No offline/PWA support.** A failed request shows a retry, it does not queue work.
7. **No dark/light toggle** — the gym's identity is dark, and one theme is one less thing to break.
8. **Playwright is a dev dependency** and the suite is not in CI yet (Phase 6).

---

## 10. Phase 2 acceptance checklist

- [x] React + Vite + Tailwind; browser Babel and CDN scripts are gone
- [x] Legacy application untouched
- [x] Responsive sidebar + top bar + owner profile menu + logout
- [x] Consistent design system with reusable components
- [x] Loading, empty, error and success states on every data screen
- [x] Dashboard connected to real data; unavailable features marked, not faked
- [x] Gate lookup preserves the original greens/oranges/reds and days remaining
- [x] Member listing, search, filtering, pagination, add, edit, profile, archive, restore
- [x] Duplicate detection surfaced from the API (code blocks, mobile warns)
- [x] Session expiry handled; protected routes guarded
- [x] No bypass of authentication or authorisation; staff restrictions verified in the browser
- [x] No mock API responses in production code paths
- [x] 20 browser checks and 113 backend tests pass
- [x] Screenshots captured from the running app
