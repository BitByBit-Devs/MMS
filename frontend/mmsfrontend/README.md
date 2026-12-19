# FFIM MMS

The membership and records system of Flourishing Field International Ministries: people, departments, cells, services, the rota, events and the church's money, in one place.

The app lives in this folder (`frontend/mmsfrontend`). To set it up or move it to a new server, see [docs/SETUP.md](docs/SETUP.md). To try it with made-up data, open the site, press F12 and type `demomode()` in the console (more in [Demo mode](docs/SETUP.md#demo-mode)). To connect another app (like Gather), see [docs/API.md](docs/API.md).

**Contents**

- [Signing in](#signing-in)
- [People](#people)
- [Departments and cells](#departments-and-cells)
- [Services, the rota and events](#services-the-rota-and-events)
- [Money](#money)
- [The assistant](#the-assistant)
- [Bringing in the old spreadsheets](#bringing-in-the-old-spreadsheets)
- [Who sees what](#who-sees-what)
- [Keeping it safe](#keeping-it-safe)

---

## Signing in

An administrator creates your account and gives you a temporary password. The first time you sign in you choose your own.

Everyone who handles money or personal details should turn on **two-step sign-in** (Settings → My account). You then need a code from an authenticator app on your phone as well as your password. Keep the recovery codes it gives you somewhere safe.

After 8 wrong passwords an account is paused for 15 minutes. An administrator can unlock it sooner.

## People

**People** lists everyone: members, new members, potential members, visitors, and the contacts met during evangelism. Use the tabs to switch between them, and the filters to find, for example, members with no birthday recorded or members not in a department.

Open anyone to see their details, groups, notes, the duties they've done at services, events they came to and, if you're allowed, their giving.

- **Birthdays** can be just a day and month. The year is optional.
- **Date joined** can be left empty when nobody knows it.
- **Labels** (Choir, Youth, Needs a visit…) and **extra fields** are set up in Settings → Member fields.
- **Notes and follow-ups**: give a note a date and it appears on the **Follow-ups** page until someone ticks it done.
- **Saved twice?** Follow-ups lists likely duplicates. Open one and choose **Merge a duplicate**: everything moves to the record you keep.
- **Nicknames**: if the old records call someone “KB”, open their page and use **Add another way their name is written**. Imports and quick entry will then find them.

Nothing about a person is ever deleted. Archived people disappear from lists but can be restored.

## Departments and cells

A person can belong to as many departments, ministries, service teams or committees as they serve in, as a member, assistant leader or leader. Church positions (Head Pastor, Elders, Deacons…) are separate and set on each person's page.

**Cells** are ready for when the church starts them: create a cell with a leader and a meeting day, add members, and the leader records each meeting and who came.

## Services, the rota and events

Each service records who did what (opening prayer, praise and worship, preacher…), the message, special activities, and the headcount (men, women, children, first timers). Sunday attendance is charted on the Home page.

**Rota**: press **Fill the rota** and each duty is given to someone from its team, fairly: whoever did it least recently. A musician keeps one instrument for the whole service, and nobody gets two different jobs on one day if it can be avoided. Click any name to change it. **Duties** sets which team fills which job.

**Events** (summits, outreaches, special services) can be shown on the public page and take sign-ups online, with your own questions. On the day, use **Check-in** to tick people off or add newcomers as visitors.

**Announcements** show on the public page between the dates you choose.

## Money

Every amount is in an **account**. Each person who keeps church cash has their own (for example “Cash with the treasurer” or “Cash with the pastor”), and there can be bank, mobile money and investment accounts. So the Finance page always shows **who has the money**.

If someone pays for church things from their own pocket, record the expense from their cash. Their cash goes below zero and the page shows **“The church owes …”** until it's paid back.

- **Record money**: money in, money out, or **handed over** from one person to another (e.g. an usher gives the treasurer the Sunday offering).
- **Quick entry**: type or say the week's money the way you'd write it in a notebook (“Sunday offering 520, tithe Ama Mensah 200, water 25”). Check the lines it makes, then save them together.
- **Tithes, seeds and thanksgiving** are linked to the giver, so each member has a giving statement (Reports → Giving statement).
- **Gifts in kind** (cement, food, instruments), **loans**, and **assets** are under Loans, gifts and assets.
- **Count cash**: enter what's actually in hand. A difference is recorded as an adjustment, so the books always match the cash.
- **Approval**: expenses at or above GH₵2,000 (change it in Settings → Church) wait for a finance approver, and nobody approves their own.
- **Mistakes** are **voided** with a reason, never deleted. Voided entries stay visible.
- **Reports**: the year by category and month, budgets, giving by person, and a written monthly summary for leadership meetings.

## The assistant

Ask questions in plain words: “How many members joined this year?”, “What came in from tithes last month?”, “Who hasn't been followed up?”. It looks things up with your permissions, so it can never show you more than you could see yourself. When you ask it to record something, it prepares it and you confirm.

It runs on free AI services (Groq, Google Gemini or OpenRouter) and works by voice too. Everything else in the app works without it.

## Bringing in the old spreadsheets

**Import old records** reads the members workbook and the records workbook on your computer and saves clean records:

- members, visitors and evangelism contacts, with phone numbers tidied and duplicates matched;
- every Sunday and midweek service with duties, messages and headcounts, the ministration schedule and ministry teams;
- the whole cash book, with tithes and seeds linked to givers, categories filled in, and cash split per person from the day the cash-at-hand sheet starts;
- loans, gifts in kind and assets.

Anything it had to guess is marked **Check** (Finance → Entries → Needs attention), and people found only in the records are labelled **Check details**. Running the import again updates records instead of duplicating them.

## Who sees what

What each person can see and do comes from their **roles** (Settings → Roles). The starting roles are:

| Role | Can |
|---|---|
| Administrator | Everything, including accounts, roles and security |
| Secretary | People, groups, services, events, announcements, import. No money |
| Finance officer | Record, approve and void money; see giving per person |
| Finance recorder | Record money; large expenses wait for approval |
| Group leader | Only the people in the departments and cells they lead |
| Attendance taker | Record services, headcounts and check-in |

Phone numbers, addresses and birthdays need their own permission. So does seeing what each person gives.

## Keeping it safe

- Passwords are stored as scrypt hashes; sessions as hashes too, in cookies scripts can't read.
- Every change is written to the **activity log** with who, when, and the before and after values. The log can't be edited or deleted, even by administrators, and money entries can't be deleted at all.
- Requests that change data must come from the app itself, so other websites can't act for you.
- Other apps connect with **API keys** that only do what's ticked, are rate-limited, and can be revoked at any time.
- Downloads (people, money, services) are logged.
