# Handoff team guide

For teammates joining our Handoff workspace. Five minutes of setup, and then the agents work for you.

## 1. Joining

1. Open the invite email and click the link. Invites expire after 7 days; if yours has, ask an admin to resend it.
2. Sign up with the **same email address the invite was sent to**. Sign-up is limited to invited emails and the company's allowed domain, so a different address will not work.
3. Pick your name in **Settings > Profile**. You will see yourself in the Members list afterwards.

## 2. Connect your own Claude

Handoff runs coding agents on **your own Claude subscription**. Nobody else's account is ever used for work you start, and yours is never used for theirs.

1. Open the **Harnesses** page and find **Claude Code** under "Available".
2. On your computer, open a terminal and run `claude setup-token`.
3. Sign in to Claude in the browser window it opens.
4. Copy the token it prints (it starts with `sk-ant-oat`) and paste it into the Handoff connect form.
5. Claude Code now shows under "Connected".

Things to know:

- Runs share the usage limits of your own Claude plan, the same as using Claude Code yourself.
- Connecting your own Claude subscription is required before your threads can run. If you are not connected, the run pauses. The thread shows a card, "Waiting for a connection", with two buttons: **Connect Claude** (takes you to Harnesses) and **Run on my connection**.
- You cannot borrow a teammate's account (you can message any session; it runs on the workspace's connection). If someone else's run is waiting on a connection, press **Run on my connection** and it restarts on yours.
- Every session shows whose account ran it: "Runs on your Claude", "Runs on Sara's Claude".
- If your token expires, the Harnesses page says "Authorization expired" and runs on it pause until you reconnect.

## 3. Fill in "What you own"

Go to **Settings > Members**, open your row, and fill in **What you own** ("Ownership and availability"). The orchestrator reads this to decide who gets which work, so a few minutes here saves a lot of mis-routed threads.

- **Areas**: parts of the product you own, for example `billing, auth, ios`.
- **Repositories**: add a repository, then optional paths such as `src/payments/**`. Leave the paths empty to own the whole repository.
- **Skills**: what you know well, for example `postgres, react, terraform`.
- **Capacity**: how much work you can carry at once (default 10).
- **Availability**: Available, Limited (halves your capacity) or Away. Set **Away until** for holidays, and it switches back on its own.
- **Backup**: who covers for you when you are away or the work is urgent.
- **Timezone**: shown to the orchestrator, for example `Europe/Berlin`.

How work gets routed:

- Urgent and high-priority work goes to the owner of the area even if they are busy. Their backup is pinged as well.
- Lower-priority work goes to the owner with the lightest load.
- Load is the number of open threads assigned to you, weighted by priority: urgent 8, high 4, medium 2, low 1. You can see it under "Workload" ("Open assigned threads against capacity").

## 4. Assignment and your inbox

- On any thread, use the assignee picker in the header. The "Suggested" group at the top lists the best owners; "Unassign" clears it. Assigning someone does not spend their Claude subscription; only an action from them (sending a message, approving, running on their connection) does.
- In the threads list, choose **Assigned to me** to see your work. **My threads** collects what you own or opened.
- Your **Inbox** gets three kinds of items about this:
  - "assigned you this thread"
  - "needs a Claude connection to run"
  - "mentioned you"
- Type `@` and a name in a thread message to mention a teammate and send them an inbox item.

## 5. For admins

- **Workspace key**: not used in this workspace.
- **Usage**: Settings > Members has a "This month" column per person. For subscription logins it is the cost the harness reports (API-equivalent), not money charged.
- **Invites**: use **Invite member** on the Members page. Pending invites are listed below the members and can be resent.
- **Removing someone**: in their row choose **Remove from workspace**. Their harness connections are revoked and their running sessions are stopped. Their threads stay.
- All connections are never visible to agents.
