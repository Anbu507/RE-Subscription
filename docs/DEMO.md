# Demo runbook — showing the gym master

**Setup: 2 minutes. Demo: 8–10 minutes.**
Everything runs on this laptop from one command. No internet connection is required.

---

## 1. Five minutes before he arrives

**Double-click `demo.cmd` in the project folder.** That is the whole setup. A console window opens with the
addresses and the password; leave it open while you present.

```bat
demo.cmd              :: keep the current demo data
demo.cmd --reset      :: rebuild the demo data from scratch (use this before the demo)
demo.cmd --port 3301  :: only if it says port 3300 is in use
```

If you prefer a terminal, the same thing without the wrapper:

```bash
node server/scripts/demo.mjs --reset
```

> `pnpm` is **not** on the PATH on this machine — use `demo.cmd` or the `node …` form above, not `pnpm demo`.

Checklist:

- [ ] Open `http://localhost:3300` and **sign in once** before he sits down (the session lasts 7 days).
- [ ] Turn off notifications; close other tabs. Zoom 100 %.
- [ ] Optional: phone on the same Wi-Fi, open the phone URL — same app, phone layout.
- [ ] Keep this runbook on your phone, not on the screen.

> The database is `var/demo/regym-demo.db`. It is separate from any real register, and `--reset` throws it away
> and reseeds. Nothing you do in the demo can touch the real Sheet or real members.

---

## 2. The demo script

Follow the owner's own day, not a feature tour.

### ① Dashboard — 40 seconds

**Say:** "This is the register, live: 17 members, 8 with a valid membership, 9 not active, 2 archived. Today's
collections, this month, and what is still owed."

**Point at:** Collected today ₹1,100 · Pending dues ₹1,000 · the December bar · "expiring soon" with a **Renew**
button on Karthik Raja.

### ② Gate lookup — 90 seconds (the heart of the old app)

Go to **Gate lookup**, type `7001` → **green**, 10 days left, plan, expiry, mobile.
Then `7003` → **orange**, 2 days left. Then `7005` → **red**, expired 45 days ago.
Then `7017` → **red, no active plan** (registered today, no plan sold).

**Say:** "One box. He says his number and you know in a second. It also works on the phone at the gate."

### ③ Register a new member **and take the money** — 2 minutes

Click **Add member**. Fill ID `7099`, name `Test Member`, mobile `9000000001`. Leave everything else.

**Say:** "Three fields. The next ID is suggested so you don't have to remember the book. And here —" *(point at the
membership section)* "— the plan, the ₹500 admission, and the amount collected are already filled in: ₹1,100."

Click **Save member**. A **receipt** opens with a WhatsApp button.

**Say:** "One tap saves the member, the membership, the payment and the receipt together. If the payment failed,
the member wouldn't be created — no half records. This button sends the receipt to his WhatsApp; it opens with the
message ready, you press send."

Close the receipt. Point at the member row: now **ACTIVE**, plan 1 Month, expiry date.

### ④ Renewal in two taps — 60 seconds

Go to **Renewals**. The expiring and expired lists are there.

Click **Renew** on Karthik Raja. The dialog shows the plan cards, the start date **already set to the day after his
expiry**, the preview of the new expiry, and ₹600 to collect.

**Say:** "He picks the plan, everything else is filled. The previous period and its payment stay in the record —
nothing is overwritten." Click **Save ₹600** → receipt → close.

### ⑤ Payments and dues — 60 seconds

Go to **Payments**. Point at **Collected today**, the split by cash/UPI, the day's receipts.

Scroll to **Outstanding dues**: Divya Bharathi owes ₹1,000. Click **Collect**, leave the amount, **Record** →
receipt with ₹0 balance.

**Say:** "Part payments are normal here — he pays 2,000 of 3,000 today, the balance shows everywhere until it's
settled. Receipt numbers run in order and never repeat. A wrong entry is voided, not deleted, so the day's cash-up
still adds up."

### ⑥ Member profile — 45 seconds

Open Divya Bharathi from the dues list (or **Members** → search `divya`).

**Say:** "Everything about one member: billed, paid, outstanding, every period he has ever bought, every receipt.
This is the page the register can never give you."

### ⑦ Reports — 60 seconds

Go to **Reports**. It opens on **This month**.

**Say:** "Collected ₹1,100, sold ₹1,100 — and they are deliberately separate numbers: one is cash in the drawer, the
other is the value of the memberships sold. Outstanding ₹1,000, aged: who owes for a week, a month, three months."

Point at **Plans sold** and the **Payment methods** split, then click **Receipts CSV**.

**Say:** "That's the file for your accountant — receipts, members or membership periods, for any date range. It opens
in Excel with the rupee amounts formatted. Every export is logged, so you always know who pulled what."

### ⑧ Staff access — 60 seconds

Sign out (top right) → sign in as `staff@regym.local` (same password).

**Say:** "Your staff can register, renew and take money. They cannot archive a member, cannot void a payment, cannot
open the revenue reports, and cannot export the register. That's enforced on the server, not hidden on screen."

### ⑨ What's next — 30 seconds

Back to the dashboard, point at **Coming next**: migration & go-live (Phase 6).

**Say:** "What's left is your own data: I import the existing register, show you a preview, you approve, and we put it
online with a proper address."

---

## 3. Questions he will ask — and the honest answers

| He asks | You say |
|---|---|
| "Can I give a discount?" | "Yes, on the renewal screen — owner only, and it is printed on the receipt." |
| "Can I get this into Excel?" | "Yes — Reports has three exports: receipts, members, membership periods. Any date range, and the rupee amounts are formatted for Excel." |
| "What about part payments?" | "Already handled: collect any amount, the balance follows the member until it is paid." |
| "Can staff see how much I collect?" | "Staff see today's collections and who owes what, because they take the money. Revenue reports stay owner-only." |
| "What if I enter a payment twice?" | "A void keeps the receipt number and marks it voided; the balance is owed again. Nothing disappears from the books." |
| "Can it send the receipt automatically?" | "Not yet — it opens WhatsApp with the message filled in and you press send. Automatic sending needs a paid provider." |
| "What about my existing members in the Sheet?" | "Phase 6: I import them once, show you a preview, you approve. Nothing is overwritten silently." |
| "Can I change the plans or prices?" | "The four plans you gave me are in. Editing them from a screen is still to come; for now I change them in the database." |
| "Who can see the data?" | "Only accounts you create. The database is a file on this machine, backed up nightly." |
| "How much does it cost to run?" | "A small server, a few pounds a month; the software itself is yours." |
| "When can I start using it?" | "Register, gate, money and reports all work today. Say the word and we start with those while I import the old register, then switch off the Sheet." |

**Do not promise:** automatic WhatsApp sending, UPI/payment gateway, attendance, multiple branches, a mobile app.

---

## 4. Ask him these while he is looking at it

1. **Returning member** — "Someone stopped for a year and comes back: ₹500 admission again?" *(default: no, once
   ever)*
2. **Waiving the ₹500** — is the owner-only discount enough, or does he want a dedicated "waive admission" switch?
3. **Mid-term upgrade** — "On 6 months, wants to move to 1 year in month two: new period from today, or after the
   current one ends?" *(default: after it ends)*
4. **Staff limits** — "Should staff be able to void a payment or archive a member?" *(default: no)*
5. **Receipt header** — gym name, phone, address, GST? (today it prints name + phone from settings)
6. **The old data** — "How many members in the Sheet, and can you export both tabs for me?"

Write the answers down in the moment; they become Phase 5/6 configuration.

---

## 5. If something goes wrong

| Problem | Fix |
|---|---|
| A previous demo window is still open | Nothing to do: the launcher notices the port is busy, picks the next free one (3301, 3302…) and prints the URL. Close the old window when you can |
| "The demo database is still open in another process, so it cannot be reset" | Close the other console window, then `demo.cmd --reset` again |
| Blank page | Hard refresh (Ctrl+Shift+R). If still blank: `node node_modules/vite/bin/vite.js build web`, then restart |
| "Email or password is incorrect" | `demo.cmd --reset` — reseeds and prints a fresh password |
| Phone cannot open the LAN URL | Windows Firewall may block Node. Allow it (private networks) or demo on the laptop |
| Demo data looks wrong | `demo.cmd --reset` |
| Something is broken | Screenshots of every screen are in [`docs/screenshots/`](<screenshots/01-login.png>) |

---

## 6. After the demo

```bat
:: close the console (or Ctrl+C) to stop. Next time, start fresh:
demo.cmd --reset
```

The demo database is disposable; `--reset` rebuilds it. Send him: [`PHASE-4.md`](<PHASE-4.md>) (what just became
real), the screenshots folder, and the six questions in writing.
