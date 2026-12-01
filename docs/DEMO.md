# Demo runbook — showing the gym master

**Setup time: 2 minutes. Demo time: 6–8 minutes.**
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

The banner looks like this:

```
----------------------------------------------------------------
  RE GYM - presentation instance
----------------------------------------------------------------
  Laptop    http://localhost:3300
  Phone     http://192.168.0.167:3300   (same Wi-Fi)

  Sign in   owner@regym.local  /  demo-xxxxxx   (owner)
  Sign in   staff@regym.local  /  demo-xxxxxx   (staff)

  Data      18 members (2 archived), 10 subscriptions,
            10 payments, 1 with dues
```

Checklist:

- [ ] Open `http://localhost:3300` and **sign in once** before he sits down. (The session lasts 7 days, so you
      will not need to log in again during the demo.)
- [ ] Turn off notifications; close other browser tabs.
- [ ] Zoom to 100 % (or 110 % if he is far away). Dark theme is easier on the eyes in a gym.
- [ ] Optional: keep the phone connected to the same Wi-Fi and open the phone URL — the mobile layout is the
      same app.
- [ ] Keep this runbook open on your phone, not on the screen.

> **The database is a demo database**, `var/demo/regym-demo.db`. It is separate from any real register, and
> `--reset` throws it away and reseeds. Nothing you do in the demo can affect the real Sheet or real members.

---

## 2. The demo script

Follow this order — it mirrors his own day (gate → register → new joiner) instead of a feature tour.

### ① Dashboard — 30 seconds

**Say:** "This is the register, live. Everyone in the gym, how many are currently inactive, how many joined this
month, and the last six months of new joiners."

**Point at:** Total members 16 · Inactive 9 · Archived 2 · New today 1 · the November bar.

**Be upfront, in one sentence:** "Membership counts and money appear here once I finish subscriptions in the next
stage — I'd rather show you a dash than a fake zero."

### ② Gate lookup — 90 seconds (the most important screen)

Go to **Gate lookup**. Type `7001`.

**Say:** "The member comes to the counter, he says his number or name, and in one second — green, still valid,
10 days left." Point at the plan, valid-until date and mobile.

Now type `7003` → **orange, 2 days left** — "this is exactly who to remind."

Now `7005` → **red, expired 45 days ago** — "and he's not let in until he renews."

Now `7017` → **red, no active plan** — "this is a new member who joined today but hasn't been given a plan
yet — notice it does not pretend he's active."

**Say:** "This replaces the register book page you flip through. It also works on the phone at the gate."

### ③ Member register — 60 seconds

Go to **Members**. Type `divya` in the search.

**Say:** "Search by ID, name or phone. And this one has a dues badge — ₹1,000 pending — so you see it from the
list without opening anything."

Show the filters: Active / Archived / Any membership, and the sort.

### ④ Registering a new member — 90 seconds

Click **Add member**.

**Say:** "Three things only: ID, name, mobile. The next free number is suggested, so you don't have to remember
where the book ended."

Type a fake member — ID `7099`, name `Test Person`, mobile `9000000001` — and click **Save member**.

**Point at the toast**: "Saved, and it's already in the list."

**Say:** "If I put a duplicate ID it refuses and tells me why. If two people share a phone, it warns but still
allows it — families do that here."

### ⑤ Member profile — 45 seconds

Open `Test Person` (or `Divya Bharathi` for real data).

**Say:** "Everything about one member in one place: their number, when they joined, contact, and — once the
subscription part is built — every plan and every payment they've ever had, never deleted."

### ⑥ Archive and restore — 30 seconds

On the register, click the archive icon on `Test Person`, give a reason ("demo"), show that he disappears from
the list, switch the filter to **Archived** to show the record is still there, then restore.

**Say:** "Nothing is ever deleted. If a member leaves and comes back after a year, his history is still here."

### ⑦ What's next — 45 seconds

Click **Renewals**, **Payments**, **Reports** in the sidebar.

**Say:** "These are the next stage, about two weeks of work: renewals in two clicks, recording cash and UPI,
receipts you can send on WhatsApp, and the daily and monthly collection reports. I've built the ground beneath
them already — plans, prices, the ₹500 admission fee, and the rule that a member can only be charged admission
once."

### ⑧ Staff access — 60 seconds (if he has staff)

Sign out (top-right menu). Sign in as `staff@regym.local` with the same password.

**Say:** "Your staff can register members, look them up, and later take payments — but they cannot archive
anyone, cannot delete a payment, and cannot see revenue reports. That's enforced on the server, not just hidden
on screen."

---

## 3. Questions he will ask — and the honest answers

| He asks | You say |
|---|---|
| "Can it track fees / monthly collection?" | "That's the next stage, about two weeks: payments, part payments, receipts, dues and the day-book report." |
| "Can it send the receipt on WhatsApp?" | "Yes — the receipt opens in WhatsApp with the message filled in; you tap send. No automatic messages, no monthly cost." |
| "What about the members I already have in the notebook / Google Sheet?" | "We import them once: I read the Sheet, show you a preview of what will change, you approve, then it goes in. Nothing is overwritten silently." |
| "Can my staff use it on their phones?" | "Yes. Today it's on this laptop and your phone on the same Wi-Fi; for daily use I'll put it on a proper address with HTTPS." |
| "What if the internet goes down / the laptop dies?" | "The data is a file on the machine, backed up every night and checked. If the laptop dies, we restore from the backup." |
| "Who else can see my members' numbers?" | "Nobody without an account. Each person has their own login and it expires if left idle." |
| "Can I add a plan or change a price?" | "Yes — plans and prices are configurable; the four you gave me (₹600 / ₹1,500 / ₹2,000 / ₹3,500) are already in." |
| "Can it track who came in today?" | "Not yet — I can add attendance later; it's deliberately left out so the first version stays simple." |
| "When can I start using it?" | "The register and gate lookup work today. For money, about two weeks. I'd suggest starting on those two screens now and switching fully in mid-December — before the January rush." |

**Do not promise:** automatic WhatsApp sending, UPI/payment gateway integration, attendance, multiple branches,
or a mobile app. None of those are built.

---

## 4. Ask him these while he is looking at it

Answers unblock the next stage. Keep it conversational, not like a form.

1. **Admission fee on a returning member** — "If someone stopped coming for a year and comes back, do you take
   the ₹500 again?" *(default: only once, ever)*
2. **Can the ₹500 be waived?** — "For a friend, or someone taking a full year?" *(default: yes, with your
   permission, recorded)*
3. **Upgrading mid-term** — "Someone on 6 months wants to switch to a year in month two: new plan starts today,
   or after the current one ends?" *(default: after it ends, no refund maths)*
4. **Staff limits** — "Should staff be able to archive a member or cancel a payment?" *(default: no)*
5. **Receipt header** — "What should be printed at the top: gym name, phone, address? Any GST number?"
6. **The old data** — "Roughly how many members are in the Sheet, and can you export both tabs for me?"

Write the answers down in the moment; they become the Phase 4 configuration.

---

## 5. If something goes wrong

| Problem | Fix |
|---|---|
| "Port 3300 is already in use" | `demo.cmd --port 3301`, then open the URL it prints |
| Browser shows a blank page | Hard refresh (Ctrl+Shift+R). If still blank, rebuild with `node node_modules/vite/bin/vite.js build web` and restart the demo |
| "Email or password is incorrect" | `demo.cmd --reset` — it reseeds and prints a fresh password |
| Phone cannot open the LAN URL | Windows Firewall may block Node. Either allow it (private networks) or demo on the laptop only |
| Demo data looks wrong / changed | `demo.cmd --reset` |
| The app is somehow broken | Screenshots of every screen are in [`docs/screenshots/`](<screenshots/01-login.png>) — you can present those while restarting |

The server keeps logging to the console; if a request fails during the demo the UI shows the error and a
**Try again** button rather than a blank screen.

---

## 6. After the demo

```bat
:: close the console window (or Ctrl+C) to stop the server.
:: to get the demo back exactly as it was next time:
demo.cmd --reset
```

Nothing you did in the demo touched the real register: it all lives in `var/demo/regym-demo.db`, which `--reset`
deletes and rebuilds.

Send him: the roadmap ([PHASE-2.md](<PHASE-2.md>) is the plain-language summary), the screenshots folder link,
and the six questions above in writing so he can answer at his pace.
