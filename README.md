# Vision Clone

An AI project management dashboard for Shopify theme work. It has three parts:

1. **Tasks board** with status columns, a task page, an activity log, linked tasks, reviewers and linked GitHub PRs.
2. **Task chat** (Ask Vision button or Cmd+J on a task page) that answers questions about the open task and suggests actions as buttons. Nothing changes until you click one.
3. **Build chat** that works in a checkout of the workspace's theme repo, drafts a plan, and opens a PR. (After that.)

Each client store is its own workspace with its own task keys (e.g. `NWS-12`) and theme repo.

## Run it locally

```bash
cp .env.example .env
npm install
npm run setup   # creates the SQLite database and loads sample tasks
npm run dev     # http://localhost:3000
```

The task chat needs `ANTHROPIC_API_KEY` in `.env`. It uses Claude Opus 5.5 at low effort; set `VISION_CHAT_MODEL` to change it.

Sign-in isn't built yet. For now every change is made as the sample lead user.

## Stack

Next.js 15 (App Router, server actions), Prisma with SQLite locally and Postgres in production, Tailwind CSS 4.
