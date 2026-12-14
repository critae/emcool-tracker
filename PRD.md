# Emcool Tracker — Product Requirements (PRD)

| | |
|---|---|
| **Author** | Clarence Lee |
| **Version** | 1.3 (matches the v20 build) |
| **Updated** | 14 Dec 2026 |
| **Runs on** | Google Sheets + Google Apps Script (free, nothing to install) |
| **Freeze time** | 24 hours |

> **In one line:** tap the tag on an ice pack and the app tells you whether it's ready to use, starts its 24-hour freeze when you put it back, and records who took it.

---

## 1. Why this exists

Reusable Emcool ice packs need **24 hours in the freezer** before they're properly cold. In a shared freezer nobody knows which pack went in when, so people grab packs that aren't frozen yet or lose track of who has one.

**Goals, most important first**

1. **Never wrong about "ready."** The 24-hour rule is always applied correctly.
2. **Fast.** The status shows the moment the page opens, even when several people use it at once.
3. **Clear when you're standing at the freezer.** One colour, one badge, one button.
4. **Know who has what.** Every pack taken out has a name attached.
5. **Spot problem packs.** See which packs get used far more or far less than the others.

---

## 2. How it works

![How a pack moves through its life](images/01-pack-cycle.svg)

A pack is always in one of three states:

| State | What you see | The button | Rule |
|---|---|---|---|
| ❄️ **Freezing** | Red tint + countdown | **Remove Early** | Asks "Are you sure?", then your name |
| ✅ **Ready** | Green tint | **Take Out of Freezer** | Asks for your name |
| 📦 **Out of freezer** | Grey tint + "Loaned to: *name*" | **Place in Freezer** | One tap, no name needed. Starts a fresh 24 h countdown |

A Freezing pack turns Ready by itself once 24 hours have passed. The app goes by the time elapsed, not by what's written in the sheet.

![The three status screens](images/02-status-screens.svg)

---

## 3. What's on screen

### 3.1 The pack page ("This Pack" tab)

![The pack page, labelled](images/03-pack-screen-explained.svg)

You can open a pack in four ways: **tap its NFC tag**, **scan its QR code**, **pick it from the dropdown**, or **tap it in the Check Emcool Status list**.

### 3.2 Taking a pack out

![Taking a pack out in three steps](images/04-take-out-steps.svg)

- A name is **required**. **Confirm** stays greyed out until you type something. The box has a red border and a "Required" tag, and it shakes if you try to skip it.
- A short message ("✅ Removed from freezer" / "❄️ Placed in freezer") confirms that the change was saved.
- Putting a pack back clears the name.

### 3.3 Every pack at once ("Check Emcool Status" tab)

![The Check Emcool Status list](images/05-dashboard.svg)

- **Sort order:** Ready first, then Freezing (the one closest to ready at the top), then Out (with who has each one).
- **🥶 Overachiever:** a pack that has been ready for **48 hours or more** gets a fun extra badge.

### 3.4 Usage Stats (the 📊 button)

![Usage Stats](images/06-usage-stats.svg)

- **Monthly chart:** the last 6 months, showing either **Uses** or **Hours Frozen**.
- **Per-pack chart:** each pack is compared with the average. Packs well above or below it are flagged: 🔺 orange for "used a lot more", 🔻 grey for "used a lot less or never". ("Well above or below" means more than one standard deviation from the average.) No flags are shown if all packs are used about equally.
- Everything fits on one phone screen, however many packs you have.

### 3.5 Small things that help

| Feature | What it does |
|---|---|
| **Copy link to this pack** | Copies the pack's own web link so you can text it to someone |
| **Auto-refresh** | Any open screen updates itself every 30 seconds |
| **Live countdown** | Ticks every second, so you never need to reload |
| **Add to Home Screen** | Installs like an app, with its own icon (works best on Android Chrome; iPhone gets a home-screen shortcut) |
| **Snowman loader** | A snowman builds itself while data loads |
| **Accessible badges** | Status is always shown as icon + word + colour, never colour alone |
| **Attribution** | A small credit line at the bottom of the card, set once in `Code.gs` |

---

## 4. Where the data lives

One Google Sheet with two tabs. `setupSheets()` creates both.

**`IcePacks`**: one row per pack, showing its *current* state

| A `pack_id` | B `name` | C `status` | D `last_placed_timestamp` | E `last_removed_timestamp` | F `borrowed_by` |
|---|---|---|---|---|---|
| PACK_01 | Large Gel Pack A | FREEZING / READY / IN_USE | when it went in | when it came out | who has it now (blank when it's in the freezer) |

**`ActivityLog`**: one new row every time a pack goes in or comes out. Rows are only ever added, never changed.

| A `log_id` | B `pack_id` | C `action_type` | D `timestamp` | E `duration_frozen_hrs` | F `user_name` |
|---|---|---|---|---|---|
| unique ID | PACK_01 | PLACED_IN_FREEZER / REMOVED_FROM_FREEZER | when | hours frozen (removals only) | who took it (removals only) |

Usage Stats are worked out entirely from the `REMOVED_FROM_FREEZER` rows.

---

## 5. Setting it up (one time, about 15 minutes)

![Set-up in 5 steps](images/07-setup-steps.svg)

1. **Create a Google Sheet** and call it something like *Emcool Tracker DB*.
2. **Extensions → Apps Script.** Replace `Code.gs` with this folder's `Code.gs`. Add an HTML file named exactly `Index` and paste in `Index.html`. Set your credit line in `APP_ATTRIBUTION` near the top of `Code.gs`. Save.
3. **Pick `setupSheets` → Run.** Allow the permissions it asks for. Nothing pops up; check the sheet for the new `IcePacks` and `ActivityLog` tabs.
4. **Deploy → New deployment → Web app.** Set *Execute as:* **Me** and *Who has access:* **Anyone** (or *Anyone within your organisation*). Copy the `/exec` link it gives you.
5. **Tag each pack.** Make a QR code or write an NFC tag (NTAG213/215) with `…/exec?id=PACK_01`, `…/exec?id=PACK_02`, and so on. Use freezer-rated labels (−25 °C or colder).

**To add a pack later**, add a row to `IcePacks` with a new `pack_id`, a name, and status `IN_USE`. It appears everywhere on its own.

**Whenever you change the code:**

![Redeploy a new version](images/08-redeploy.svg)

---

## 6. Requirements checklist

| Area | Requirement |
|---|---|
| Speed | The pack page shows its status on first load, with no separate loading step |
| Switching packs | Instant for any pack already seen; it then refreshes quietly in the background |
| Many users at once | Speed stays the same, because reads are shared through a short server cache (see Appendix) |
| Phone friendly | Main buttons are at least 48 px tall, with high-contrast badges for a dim freezer |
| Accessibility | Icon + text + colour for every status. Required fields are marked by more than colour |
| Tags | NFC/QR labels rated to −25 °C and moisture-resistant |
| Accountability | Every removal records a name, both "who has it now" and the full history |
| Access | "Execute as Me". Access is "Anyone", or "Anyone within organisation" on Google Workspace |

---

## 7. FAQ

**Do I need to install anything?**
No. It's a web page. Optionally, use *Add to Home Screen* to get an app icon.

**Do I need NFC tags or QR codes?**
No. They just save a step. You can also open the main link and pick a pack from the dropdown, or use the Check Emcool Status list.

**Why do I have to type my name to take a pack out?**
So everyone can see who has it. Putting it back doesn't need a name.

**Can I take a pack out before 24 hours?**
Yes. Tap **Remove Early** and confirm. It won't be fully cold, though, and the full 24 hours starts again when you put it back.

**What happens if I put a pack back in after only an hour out?**
The countdown always restarts at 24 hours from the moment you tap **Place in Freezer**.

**The pack says Ready but the sheet still says FREEZING. Which is right?**
The app is. It goes by the time elapsed, and the sheet catches up the next time the pack changes state.

**What does 🥶 Overachiever mean?**
The pack has been ready for 48 hours or more. It's just a fun nudge to use it.

**What do 🔺 and 🔻 mean in Usage Stats?**
🔺 means the pack is used much more than average (possibly wearing out). 🔻 means it's used much less, or never (possibly forgotten at the back of the freezer).

**Can I change the 24-hour freeze time?**
Yes. Change `FREEZE_DURATION_MS` at the top of `Code.gs`, then redeploy a new version.

**Is my data private?**
It lives in your own Google Sheet. Anyone who has the link can view and update packs, unless you deploy with *Anyone within organisation* on Google Workspace.

**Can I see who borrows the most?**
Not yet. Usage Stats are per pack. Per-person stats are on the roadmap. Meanwhile the `user_name` column in `ActivityLog` holds the history.

**How do I change or hide the credit at the bottom?**
Edit `APP_ATTRIBUTION` at the top of `Code.gs`. Set it to `''` to hide it. Then redeploy a new version.

**If I change the code, do I need new tags?**
No. Redeploying as a *new version* of the same deployment keeps the same link.

---

## 8. Troubleshooting

| Problem | Likely cause | Fix |
|---|---|---|
| **"Pack not found"** | The `id` in the link doesn't match a `pack_id` in the sheet exactly (it's case-sensitive, and spaces count) | Check the tag's link against column A of `IcePacks` |
| **"Pack not found" with the ID showing up doubled or in quotes** | Someone edited `Index.html` and changed `<?!= … ?>` to `<?= … ?>` | Put the `!` back, then redeploy a new version |
| **My code change doesn't show up** | The link still points at the old version | Deploy → Manage deployments → ✏️ → **New version** → Deploy (picture in §5) |
| **Blank or white page** | The sheet tabs are missing, or a stale deployment | Run `setupSheets` (fresh install only!), then redeploy a new version |
| **Nothing popped up after running `setupSheets`** | That's normal: it runs silently | Look at the spreadsheet for the two new tabs |
| **"Cannot call SpreadsheetApp.getUi()"** | You're using an old copy of `setupSheets` | Use the v20 `Code.gs`, which logs to the console instead |
| **The footer shows the old credit** | `APP_ATTRIBUTION` was changed but not redeployed | Edit it in `Code.gs`, then redeploy a new version |
| **Can't press Confirm in the name box** | That's intentional | Type a name and it turns on |
| **"Copy link" button is missing** | You're running from the script editor, not the deployed app | Open the `/exec` link from the deployment instead |
| **Someone else's change shows up a few seconds late** | Reads are cached for up to 8 seconds to keep things fast | Wait a moment, or tap **Refresh**. Your own changes show immediately |
| **Usage Stats look wrong after editing the log by hand** | Column C isn't exactly `REMOVED_FROM_FREEZER`, or column E isn't a number | Fix those cells |
| **The NFC tag doesn't open anything** | The phone's NFC is off, the tag was written as text instead of a URL, or the tag is frosted over | Turn NFC on, rewrite it as a URL record, wipe the tag, or scan the QR code |
| **The QR code won't scan** | Frost or condensation on the label | Wipe it, or use the dropdown |
| **No "Install app" option** | The browser doesn't support it (e.g. iPhone Safari) | Use Share → *Add to Home Screen* for a shortcut |
| **⚠️ I re-ran `setupSheets` and my packs are gone** | It **wipes both tabs** and adds two sample rows | Use *File → Version history* in the Sheet to restore. In future, don't re-run it on a live sheet |

**Upgrading from a version without borrower names?** Don't re-run `setupSheets`. Add the header `borrowed_by` in column F of `IcePacks` and `user_name` in column F of `ActivityLog`, paste in the new code, then redeploy a new version.

---

## 9. Roadmap (not built yet)

- Scanning tags inside the browser (Web NFC) instead of having the tag open a link
- Alerts when a pack becomes ready, or has been out unusually long
- Per-person usage stats (who borrows most or least)
- A safe in-app upgrade, so new columns get added without editing the sheet by hand
- Roles and permissions beyond the Workspace-only option

---

## Appendix: technical notes (for whoever maintains it)

| Setting in `Code.gs` | Default | Controls |
|---|---|---|
| `FREEZE_DURATION_MS` | 24 h | Freeze time |
| `CACHE_TTL_SECONDS` | 8 | How long reads are cached |
| `UTILIZATION_MONTHS_BACK` | 6 | Months shown in the Usage Stats chart |
| `OVERACHIEVER_THRESHOLD_MS` (in `Index.html`) | 48 h | When the 🥶 badge appears |
| `APP_ATTRIBUTION` | `'Made by Clarence Lee'` | The credit in the footer and the page's author tag. `''` hides it |

**Why it's fast**

- **Data comes with the page.** `doGet` reads the sheet once and embeds the requested pack plus the full pack list in the HTML (`INITIAL_STATUS` / `INITIAL_LIST`), so the page has no second load.
- **The browser remembers packs.** Every pack already seen sits in `PACK_CACHE`. Switching to it shows instantly, then refreshes quietly in the background.
- **The server shares reads.** Reads go through `CacheService`. When the cache is empty, `LockService` lets only one request read the sheet while the others wait briefly and reuse the result, so a crowd of users doesn't mean a crowd of sheet reads.
- **Writes go straight to the sheet.** Then the cache is refilled with the fresh data right away, so the next reader doesn't have to wait.

**Gotchas**

- Embed JSON with `<?!= JSON.stringify(x) ?>`, not `<?= ?>`. The escaped form corrupts the data.
- Never use `location.href` to switch packs. The app runs inside Google's sandboxed iframe. Fetch new data in place instead.
- `?manifest=1` on the `/exec` link serves the home-screen-install manifest. The app icon is an embedded image, so there's no separate file to host.

**Changes since PRD v1.2:** rewritten in plain language with pictures, FAQ and troubleshooting. Added the 🥶 Overachiever badge and Add to Home Screen support (both already in the v20 code). Corrected the cache time from 5 s to the code's actual 8 s. **New in this build:** an attribution credit line (`APP_ATTRIBUTION`).
