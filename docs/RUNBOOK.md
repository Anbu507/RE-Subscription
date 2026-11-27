# Runbook — Backup, Restore and Disaster Recovery

Applies to the v1 application (SQLite in `var/data/regym.db`). Written for the person on call, who may not be the
person who wrote the code.

**Targets:** RPO ≤ 24 h (≤ seconds if Litestream is enabled) · RTO ≈ 30 min.
**Golden rule:** a backup you have never restored is not a backup. The drill in §7 is mandatory every quarter.

> Status: Phase 0 wrote this runbook. The helper scripts it references (`scripts/backup.mjs`,
> `scripts/restore-check.mjs`) are delivered and tested in Phase 1. Until then, use the raw SQL commands in §3 — they
> are the same operations the scripts perform.

---

## 1. What is backed up (and what is not)

| Item | Path | Backed up? | Notes |
|---|---|---|---|
| Database | `var/data/regym.db` | **Yes, every night** | contains every member, subscription, payment, audit row |
| SQLite sidecars | `regym.db-wal`, `regym.db-shm` | No | they are part of the database; a `.backup`/`VACUUM INTO` folds them in |
| Uploaded photos | `var/uploads/` | **Yes, weekly** | member photos; losing them is annoying, not fatal |
| Secrets | `.env` | **No** | stored in a password manager; never in a backup archive or the repo |
| Exported spreadsheets | `var/exports/` | No | regenerable from the database |
| Application code | git | Yes | a tag/commit is the deployment artefact |

---

## 2. Backup policy

| When | What | Where | Kept |
|---|---|---|---|
| Nightly 01:30 IST | database snapshot | `var/backups/` (same host) | 14 daily |
| Nightly, after the above | the same file, compressed + encrypted | offsite object storage (S3/B2), private bucket, versioning on | 30 daily |
| Monthly (1st) | database snapshot | offsite | 12 monthly |
| Before every migration/import | database snapshot | `var/backups/pre-migration-<utc>.db` | 90 days |
| Weekly | `var/uploads/` | offsite | 8 weeks |
| Continuous (optional, recommended) | WAL stream | offsite (Litestream) | 7 days point-in-time |

**Never copy a live database file** with `cp`/`Copy-Item` while the service is running: a copy taken mid-write can be
torn and will fail `integrity_check`. Always use `VACUUM INTO` or `.backup`, which produce a consistent snapshot even
while readers/writers are active.

---

## 3. Taking a backup (manual or scripted)

### 3.1 Canonical (what the script does)

```bash
# from the repository root, with the service running — safe, consistent snapshot
node scripts/backup.mjs --out var/backups            # Phase 1+
```

Equivalent raw SQL, if the script is unavailable:

```bash
# 1. consistent snapshot (no service stop needed)
sqlite3 var/data/regym.db "VACUUM INTO 'var/backups/regym-$(date +%Y%m%d).db'"

# 2. verify before trusting it
sqlite3 var/backups/regym-$(date +%Y%m%d).db "PRAGMA integrity_check;"   # must print: ok
sqlite3 var/backups/regym-$(date +%Y%m%d).db "SELECT COUNT(*) FROM members;"

# 3. compress + encrypt for offsite
gzip -9 var/backups/regym-$(date +%Y%m%d).db
age -r "$BACKUP_PUBKEY" -o var/backups/regym-$(date +%Y%m%d).db.gz.age \
    var/backups/regym-$(date +%Y%m%d).db.gz

# 4. ship offsite (any S3-compatible tool)
aws s3 cp var/backups/regym-$(date +%Y%m%d).db.gz.age s3://regym-backups/db/ --sse AES256
```

### 3.2 Windows development machine

```powershell
node scripts/backup.mjs --out var\backups
# or
& sqlite3 var\data\regym.db "VACUUM INTO 'var/backups/regym-20261127.db'"
& sqlite3 var\backups\regym-20261127.db "PRAGMA integrity_check;"
```

### 3.3 Nightly schedule (Linux host)

`/etc/systemd/system/regym-backup.service`

```ini
[Unit]
Description=RE GYM nightly backup
After=network-online.target

[Service]
Type=oneshot
User=regym
WorkingDirectory=/srv/regym
ExecStart=/usr/bin/node scripts/backup.mjs --out /srv/regym/var/backups --offsite
```

`/etc/systemd/system/regym-backup.timer`

```ini
[Unit]
Description=RE GYM nightly backup at 01:30 IST

[Timer]
OnCalendar=*-*-* 01:30:00 Asia/Kolkata
Persistent=true

[Install]
WantedBy=timers.target
```

```bash
systemctl enable --now regym-backup.timer
systemctl list-timers regym-backup.timer      # confirm next run
journalctl -u regym-backup -n 50             # confirm last run
```

---

## 4. Backup verification (automatic, every night)

A backup is only "good" when all five checks pass; the script exits non-zero (and monitors alert) otherwise:

1. `PRAGMA integrity_check` → `ok`.
2. `PRAGMA foreign_key_check` → no rows.
3. Row counts match the live database: `members`, `subscriptions`, `payments`, `audit_log`.
4. Money totals match: `SELECT SUM(amount_paise) FROM payments` on both.
5. Uploaded archive is non-trivially sized and decrypts (a decrypt test on the newest offsite object, weekly).

If verification fails: **do not delete older backups**, alert, and re-run with `--verbose`. Investigate disk
space/corruption before the next write surge.

---

## 5. Restore — full recovery from the nightly backup

Scenario: host lost, or database corrupted. Expected time ~30 minutes.

```bash
# 1. stop the application (never restore under a running writer)
sudo systemctl stop regym

# 2. keep the broken database — evidence, and possibly recoverable rows
sudo mv /srv/regym/var/data/regym.db /srv/regym/var/data/regym.db.broken-$(date +%Y%m%dT%H%M%S)
sudo rm -f /srv/regym/var/data/regym.db-wal /srv/regym/var/data/regym.db-shm

# 3. fetch the newest offsite backup and decrypt
aws s3 cp s3://regym-backups/db/regym-20261127.db.gz.age .
age -d -i ~/keys/backup.key -o regym.db.gz regym-20261127.db.gz.age
gunzip regym.db.gz

# 4. put it in place and fix ownership
sudo install -o regym -g regym -m 600 regym.db /srv/regym/var/data/regym.db

# 5. prove the file before starting the app
sqlite3 /srv/regym/var/data/regym.db "PRAGMA integrity_check;"     # must print ok
sqlite3 /srv/regym/var/data/regym.db "SELECT COUNT(*) FROM members;"

# 6. apply any migrations newer than the backup (idempotent, version-tracked)
cd /srv/regym && npm run migrate --workspace server

# 7. start and smoke-test
sudo systemctl start regym
curl -fsS https://gym.example.com/api/v1/health
```

**Smoke test after every restore** (5 minutes, do not skip):

- [ ] `GET /api/v1/health` → `{"status":"ok","db":"ok"}`
- [ ] log in as owner
- [ ] member count on the dashboard equals the count printed in step 5
- [ ] open 3 random members: names, mobiles and expiry dates match the paper register
- [ ] `GET /api/v1/reports/daily-collection?date=<yesterday>` equals the cash-up noted yesterday
- [ ] highest `receipt_no` is not ahead of the last receipt issued on paper
- [ ] audit log shows rows with today's backup date as the newest relevant activity

Record the drill in §7's table, including what surprised you.

---

## 6. Partial recovery scenarios

| Scenario | Action |
|---|---|
| A member was archived by mistake | **Restore from the UI** (`POST /members/:id/restore`). No backup needed — nothing was deleted |
| A payment was recorded wrongly | **Void it** (`POST /payments/:id/void`), then record the correct one. Never restore a backup for this |
| A subscription period is wrong | Cancel + re-create (audited). History is preserved by design (ADR-0004) |
| Bad migration just ran | stop service, restore `var/backups/pre-migration-*.db`, redeploy the previous commit |
| Database file corrupted (disk/OS) | restore from nearest backup (§5); data since then is lost — that is the RPO |
| Host lost entirely | provision new host per `ARCHITECTURE.md` §10, restore DB + `uploads/`, redeploy tag, rotate secrets |
| Ransomware / host compromise | take the host offline; restore **offsite** backups only; rotate every secret and every password; investigate the access path before reopening |
| Backup missing/corrupt | immediately take a fresh snapshot, freeze writes (stop the service), and escalate — do not continue operating without a verified backup |

---

## 7. Restore drill (quarterly — mandatory)

Purpose: prove the offsite copy is usable and that this runbook is correct, **before** you need it.

1. Pick a scratch host or a local directory (never the production host).
2. Restore from the **offsite** object, not the local copy, and not the newest one — use a 3-day-old object to prove
   rotation works.
3. Run §5 steps 3–7 and the §5 smoke test.
4. Time it end to end.
5. Delete the scratch copy and note the result below.

| Date | Restored from | Time to service | Smoke test | Surprises / follow-ups |
|---|---|---|---|---|
| _(pending — first drill after Phase 1)_ | | | | |

A failed drill is a production incident, not a chore: fix the backup path before the next release.

---

## 8. Escalation

| Situation | Who |
|---|---|
| Nightly backup failed twice in a row | on-call developer; verify disk space before anything else |
| Restore needed in production | owner is informed **before** writes resume — receipts issued after the restore point may not exist in the app |
| Suspected data tampering | preserve the DB and audit log, do not "fix" rows; the audit trail is the evidence |

**Owner communication rule:** when a restore loses data, say exactly which time window is affected, in business
terms ("payments recorded after 01:30 last night need to be re-entered"), and re-enter them together from the
receipt book. Never silently reconcile.
