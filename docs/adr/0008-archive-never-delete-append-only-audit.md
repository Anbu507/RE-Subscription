# ADR-0008 — Archive, never delete; append-only audit trail

**Status:** Accepted · **Date:** 2026-11-27

## Context

The legacy app deletes members (`members.filter(m => m.memberId !== id)`) and keeps their renewal rows, leaving
orphans that still counted in "today's renewals". The brief requires that archived members never disappear from
historical reports, that previous payment/subscription history is never lost, and that important operations are
auditable.

## Decision

**Nothing is deleted.** `members.status` moves between `active` and `archived` (with `archived_at` and a free-text
`archive_reason`); deletion is refused by a database trigger. Payments are **voided** (`voided_at`, `void_reason`),
never removed, so a receipt number is permanent. Audit rows are append-only (update and delete triggers abort).

Every important write records an `audit_log` row **in the same transaction** as the change: `member.create`,
`member.update`, `member.archive`, `member.restore`, `auth.login_failed`, `user.create`, `user.update`,
`settings.update` (and, from Phase 4: `subscription.create`, `subscription.cancel`, `payment.create`, `payment.void`,
`import.commit`). Each row stores the actor snapshot (`actor_label`), action, entity, entity id, and compact
before/after JSON — never passwords or tokens.

## Consequences

* Positive: "archived members must not disappear from historical reports" is a database guarantee, not a query
  someone must remember to write.
* Positive: a wrong payment is explainable forever (who voided it, when, why), which is what makes a cash-up
  defensible.
* Positive: staff churn does not erase accountability — `actor_label` survives the user row.
* Negative: the database only grows; the members list must filter `status='active'` explicitly (done in one place).
* Negative: `deleted by mistake` becomes `archived by mistake` — correct for a register, and cheaper than losing data.
* Constraint: the audit table must never be exposed to staff, only owner (`audit.read`).

## Alternatives rejected

* **Hard delete with a confirm dialog** — the legacy behaviour; destroys history and invites disputes.
* **Soft-delete flag plus filtered queries everywhere** — equivalent to archive but easier to forget in a report.
* **Audit via application logs only** — logs rotate, are not transactional, and cannot be queried per entity.
