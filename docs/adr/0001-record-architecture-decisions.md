# ADR-0001 — Record architecture decisions

**Status:** Accepted · **Date:** 2026-11-27

## Context

The project starts as a 1,095-line single file whose every design choice is implicit. We are replacing it with a
system this gym will depend on daily, built by more than one person over time. Verbal agreements and chat history
do not survive; the next maintainer needs to know why the money is an integer, why members cannot be deleted, and
what was rejected.

## Decision

Every decision that is expensive to reverse is recorded as a short ADR in `docs/adr/`, numbered sequentially, with
context, decision, consequences and rejected alternatives. ADRs supersede design documents where they disagree.
An implementation choice is only "done" when an ADR exists **and** code or a test enforces it.

## Consequences

* Positive: a reviewer can audit the reasoning without reconstructing it from diffs; reversals are visible.
* Positive: the "why" survives staff/contractor turnover.
* Negative: a small ongoing writing cost per significant change.
* Cost of skipping it: the legacy app's behaviour is exactly what happens when nothing is written down.

## Alternatives rejected

* **A wiki / Notion page** — drifts from the code, no review trail, invisible in an editor.
* **Commit messages only** — too granular to read as design; nobody searches them years later.
