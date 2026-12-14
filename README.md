# Vision Clone

An AI project management dashboard for Shopify theme work. It has three parts:

1. **Tasks board** with status columns, a task page, an activity log, linked tasks, reviewers and linked GitHub PRs.
2. **Task chat** (Ask Vision button or Cmd+J on a task page) that answers questions about the open task and suggests actions as buttons. Nothing changes until you click one.
3. **Build chat** (the Build tab in the same panel) that works in its own checkout of the workspace's theme repo on branch `task/<KEY>`. It reads `docs/theme-standards.md`, writes `plans/<KEY>-plan.md` (copied to the task as a draft plan), takes screenshots and Figma links, and streams its steps. Pushing the branch, opening the PR and posting to the task happen only when you click.

Each client store is its own workspace with its own task keys (e.g. `NWS-12`) and theme repo.

## Run it locally

```bash
cp .env.example .env
npm install
npm run setup   # creates the SQLite database and loads sample tasks
npm run dev     # http://localhost:3000
```

### AI: a local Ollama server

Both chats run on [Ollama](https://ollama.com) on your own machine, so there is no API key and no per-token cost. **Ollama must be running for the AI features to work**; the board and task pages work without it.

```bash
# install Ollama from https://ollama.com/download, then:
ollama pull qwen2.5-coder:7b
ollama serve        # skip if the Ollama desktop app is already running
```

Settings in `.env` (all optional):

- `OLLAMA_BASE_URL`: default `http://localhost:11434`.
- `OLLAMA_MODEL`: default `qwen2.5-coder:7b`. The build chat needs a model with tool support.
- `VISION_CHAT_MODEL` / `VISION_BUILD_MODEL`: use a different model for one chat.
- `OLLAMA_NUM_CTX`: context window, default `16384`. Raise it if long tasks get cut off and you have the memory.
- `VISION_BUILD_MAX_STEPS`: tool calls per build turn, default `40`.

The model code sits behind one module, `src/lib/ai/`. To switch to another provider later, add a module that exports the same `chat()` and point `src/lib/ai/index.ts` at it.

Local models are much weaker than hosted ones on multi-file work and can't see screenshots, so expect the build chat to need more guidance.

The build chat also needs:

- `GITHUB_TOKEN`: a fine-grained token with Contents and Pull requests (read and write) on the theme repo. It is used to clone, push `task/*` branches and open PRs.
- `git` on the machine running the app. Checkouts go in `.workspaces/` (or `VISION_WORKDIR`).
- Optional `FIGMA_TOKEN` so the build chat can read Figma frames through the REST API.

The build chat runs inside the Next.js server process and works through a small set of file and shell tools confined to its checkout, so use `npm run dev` or `npm start` on a machine or server that stays up (not a serverless host). It may not run `git push`, `shopify theme publish` or a push to the live theme.

Sign-in isn't built yet. For now every change is made as the sample lead user.

## Stack

Next.js 15 (App Router, server actions), Prisma with SQLite locally and Postgres in production, Tailwind CSS 4.
