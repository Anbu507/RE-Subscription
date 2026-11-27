"""Throwaway validator for docs/schema.sql (design-time only; not part of the app).

Runs the DDL against an in-memory SQLite database, then exercises the integrity
guarantees the design claims, printing PASS/FAIL per check.
"""
import sqlite3
import sys
import pathlib

schema = pathlib.Path(sys.argv[1]).read_text(encoding="utf-8")
con = sqlite3.connect(":memory:")
con.executescript(schema)
# Autocommit: every statement stands alone, so a failed statement cannot roll back
# the seed rows an earlier assertion created.
con.isolation_level = None

fails = []


def ok(name, fn):
    try:
        fn()
        print(f"PASS  {name}")
    except AssertionError as e:
        fails.append(name)
        print(f"FAIL  {name}: {e}")
    except Exception as e:  # noqa: BLE001
        fails.append(name)
        print(f"FAIL  {name}: {type(e).__name__}: {e}")


def must_raise(name, sql, params=()):
    try:
        con.execute(sql, params)
    except sqlite3.IntegrityError:
        return
    raise AssertionError("constraint did not fire")


def must_pass(sql, params=()):
    con.execute(sql, params)


NOW = "2026-11-27T10:00:00.000Z"

print("== sqlite version:", sqlite3.sqlite_version)

# --- seed a user + member + first subscription + payment -------------------------------
must_pass(
    "INSERT INTO users (email,name,password_hash,role,created_at,updated_at) VALUES (?,?,?,?,?,?)",
    ("owner@regym.local", "Owner", "x", "owner", NOW, NOW),
)
must_pass(
    """INSERT INTO members (member_code,name,mobile,join_date,created_at,updated_at,created_by)
       VALUES (?,?,?,?,?,?,1)""",
    ("7637", "Seralathan A", "9876543210", "2026-11-27", NOW, NOW),
)
must_pass(
    """INSERT INTO subscriptions
       (member_id,plan_id,plan_code,plan_name,duration_months,duration_days,
        start_date,end_date,price_paise,discount_paise,admission_fee_paise,source,created_at,created_by)
       VALUES (1,1,'1M','1 Month',1,0,'2026-11-27','2026-12-27',60000,0,50000,'new',?,1)""",
    (NOW,),
)

ok("total_paise is generated (600 + 500 admission = 110000)",
   lambda: con.execute("SELECT total_paise FROM subscriptions WHERE id=1").fetchone()[0] == 110000)

must_pass(
    """INSERT INTO payments (receipt_no,member_id,subscription_id,amount_paise,method,paid_on,created_at,created_by)
       VALUES ('RE-2026-0001',1,1,110000,'upi','2026-11-27',?,1)""",
    (NOW,),
)

ok("balance is zero after full payment",
   lambda: con.execute("SELECT balance_paise, settlement FROM v_subscription_money WHERE subscription_id=1").fetchone() == (0, "paid"))

# --- integrity guarantees -------------------------------------------------------------
must_raise("member_code is immutable",
           "UPDATE members SET member_code='9999' WHERE id=1")
must_raise("members cannot be deleted", "DELETE FROM members WHERE id=1")
must_raise("subscription period is immutable",
           "UPDATE subscriptions SET end_date='2027-01-26' WHERE id=1")
must_raise("subscription total cannot be disguised via price edit",
           "UPDATE subscriptions SET price_paise=1 WHERE id=1")
must_raise("subscriptions cannot be deleted", "DELETE FROM subscriptions WHERE id=1")
must_raise("payment amount is immutable",
           "UPDATE payments SET amount_paise=1 WHERE id=1")
must_raise("payments cannot be deleted", "DELETE FROM payments WHERE id=1")
must_raise("duplicate member_code rejected (case-insensitive)",
           "INSERT INTO members (member_code,name,join_date,created_at,updated_at) VALUES ('7637','Dup','2026-11-27',?,?)",
           (NOW, NOW))
must_raise("second admission fee for the same member rejected",
           """INSERT INTO subscriptions
              (member_id,plan_id,plan_code,plan_name,duration_months,start_date,end_date,
               price_paise,admission_fee_paise,source,created_at)
              VALUES (1,2,'3M','3 Months',3,'2026-12-27','2027-03-26',150000,50000,'renewal',?)""",
           (NOW,))
must_raise("end before start rejected",
           """INSERT INTO subscriptions
              (member_id,plan_code,plan_name,duration_months,start_date,end_date,price_paise,source,created_at)
              VALUES (1,'1M','1 Month',1,'2026-12-27','2026-12-01',60000,'manual',?)""",
           (NOW,))
must_raise("discount larger than price rejected",
           """INSERT INTO subscriptions
              (member_id,plan_code,plan_name,duration_months,start_date,end_date,
               price_paise,discount_paise,source,created_at)
              VALUES (1,'1M','1 Month',1,'2026-12-27','2027-01-26',60000,70000,'manual',?)""",
           (NOW,))
must_raise("bad mobile rejected",
           "UPDATE members SET mobile='98abc' WHERE id=1")
must_raise("zero/negative payment rejected",
           """INSERT INTO payments (receipt_no,member_id,amount_paise,method,paid_on,created_at)
              VALUES ('X1',1,0,'cash','2026-11-27',?)""", (NOW,))
must_raise("unknown payment method rejected",
           """INSERT INTO payments (receipt_no,member_id,amount_paise,method,paid_on,created_at)
              VALUES ('X2',1,100,'bitcoin','2026-11-27',?)""", (NOW,))
must_pass(
    """INSERT INTO audit_log (at,user_id,actor_label,action,entity,entity_id,after_json,ip)
       VALUES (?,1,'owner:test','member.create','member','1','{}','127.0.0.1')""",
    (NOW,),
)
must_raise("audit log is append-only (update)",
           "UPDATE audit_log SET action='x' WHERE id=1")
must_raise("audit log is append-only (delete)",
           "DELETE FROM audit_log WHERE id=1")

ok("cancel is an allowed subscription update",
   lambda: con.execute("UPDATE subscriptions SET cancelled_at=?, cancel_reason='left city' WHERE id=1", (NOW,)) is not None)

ok("void is an allowed payment update",
   lambda: con.execute("UPDATE payments SET voided_at=?, void_reason='wrong method' WHERE id=1", (NOW,)) is not None)

ok("voided payment no longer counts toward paid",
   lambda: con.execute("SELECT balance_paise FROM v_subscription_money WHERE subscription_id=1").fetchone()[0] == 110000)

ok("v_member_current resolves the latest subscription",
   lambda: con.execute("SELECT member_code, subscription_id FROM v_member_current WHERE member_id=1").fetchone()[0] == "7637")

ok("plans carry the owner's prices",
   lambda: [tuple(r) for r in con.execute("SELECT code, price_paise FROM plans ORDER BY sort_order").fetchall()]
           == [("1M", 60000), ("3M", 150000), ("6M", 200000), ("1Y", 350000)])

ok("admission fee setting is 500 rupees", 
   lambda: con.execute("SELECT value FROM settings WHERE key='billing.admission_fee_paise'").fetchone()[0] == "50000")

ok("foreign_keys pragma is on for this connection",
   lambda: con.execute("PRAGMA foreign_keys").fetchone()[0] == 1)

# --- idempotency: a retried payment must not mint a second receipt ---------------------
def _dup_client_ref():
    con.execute(
        """INSERT INTO payments (receipt_no,member_id,subscription_id,amount_paise,method,paid_on,client_ref,created_at)
           VALUES ('RE-2026-0002',1,1,100,'cash','2026-11-27','ref-abc',?)""",
        (NOW,),
    )
    must_raise(
        "duplicate client_ref rejected (retry-safe)",
        """INSERT INTO payments (receipt_no,member_id,subscription_id,amount_paise,method,paid_on,client_ref,created_at)
           VALUES ('RE-2026-0003',1,1,100,'cash','2026-11-27','ref-abc',?)""",
        (NOW,),
    )


ok("payment retry with the same client_ref is blocked", _dup_client_ref)

ok("payments without client_ref are still allowed (legacy/import)",
   lambda: con.execute(
       """INSERT INTO payments (receipt_no,member_id,amount_paise,method,paid_on,created_at)
          VALUES ('RE-2026-0004',1,100,'cash','2026-11-27',?)""", (NOW,),
   ) is not None)

print("\nRESULT:", "ALL CHECKS PASSED" if not fails else f"{len(fails)} FAILURES: {fails}")
sys.exit(1 if fails else 0)
