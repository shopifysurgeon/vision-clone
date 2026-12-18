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

## Sign in (owner only)

The app has exactly one account, the owner's, and no sign-up. Every page, API route and chat (task chat and build chat included) needs you to be signed in; anything else is sent to `/login`, and API calls get a `401`.

**First run:** open the app and you land on `/setup`. Enter the setup code, then your name, email and a password (12+ characters). The code is printed in the terminal running the app and saved in `.vision/setup-code`, so only someone with access to the machine can create the account, even if the app is already reachable through a tunnel. `/setup` stops working once the account exists. You take over the sample lead user, so existing connections stay yours.

- **Where it's stored:** the email and a salted scrypt hash of the password are in the app's own SQLite database (`prisma/dev.db`, tables `Owner` and `AuthSession`). The password itself is never stored, and never goes in `.env` or git.
- **Sessions:** a signed, httpOnly cookie (`SameSite=Lax`, `Secure` over https) that lasts 30 days. **Sign out** is in the top bar; signing out ends that session on the server too.
- **Wrong passwords:** after 5 wrong tries from one address (or 30 from all addresses) sign-in pauses for 15 minutes. Behind a Cloudflare tunnel the visitor's real address comes from Cloudflare's `CF-Connecting-IP` header.
- **Forgot the password:** on the machine running the app, run `npm run owner:reset`, then open `/setup` again with the new code from the terminal. Tasks and connections stay.
- **Shopify, Figma and GitHub sign-ins** still work: their callbacks come back to your signed-in browser.
- **Already running an older copy?** Run `npm run db:push` once to add the new tables. Re-running `npm run setup` reloads the sample data and removes the account, so you'd set it up again.
- The cookie signing key is derived from the same `.vision/secret.key` (or `VISION_SECRET_KEY`) that encrypts tokens. Changing it signs you out.

### AI: a local Ollama server

Both chats run on [Ollama](https://ollama.com) on your own machine, so there is no API key and no per-token cost. **Ollama must be running for the AI features to work**; the board and task pages work without it.

```bash
# install Ollama from https://ollama.com/download, then:
ollama pull qwen3:14b
ollama serve        # skip if the Ollama desktop app is already running
```

Settings in `.env` (all optional):

- `OLLAMA_BASE_URL`: default `http://localhost:11434`.
- `OLLAMA_MODEL`: default `qwen3:14b` (about 9 GB, fits a 24 GB Mac). The build chat needs a model with tool support; 3B models such as `llama3.2` skip the tools and make up files and commands.
- `VISION_CHAT_MODEL` / `VISION_BUILD_MODEL`: use a different model for one chat.
- `OLLAMA_NUM_CTX`: context window, default `16384`. Raise it if long tasks get cut off and you have the memory.
- `VISION_BUILD_MAX_STEPS`: tool calls per build turn, default `40`.
- `VISION_BUILD_NUM_CTX`: the build chat's context window in tokens, default `32768`.

The model code sits behind one module, `src/lib/ai/`. To switch to another provider later, add a module that exports the same `chat()` and point `src/lib/ai/index.ts` at it.

Local models are much weaker than hosted ones on multi-file work and can't see screenshots, so expect the build chat to need more guidance.

The build chat also needs `git` on the machine running the app. Checkouts go in `.workspaces/` (or `VISION_WORKDIR`).

## Connect Shopify, Figma and GitHub

There are no tokens to paste into `.env`. Each workspace signs in to its Shopify store and GitHub with buttons on its **Connections** page, and each person connects their own Figma account under **Settings**. Tokens are stored on the server, encrypted, and refreshed automatically; they never reach the browser.

The app has to be registered once with each service, which gives it a Client ID and Secret. A lead does this, then pastes both into **Settings → App registrations**. That page shows the exact URLs to copy; for local use they are:

| Service | Where | Values |
| --- | --- | --- |
| Shopify | [Dev Dashboard](https://dev.shopify.com/dashboard) → Create app | App URL `http://localhost:3000/api/auth/shopify/start`, redirect URL `http://localhost:3000/api/auth/shopify/callback`, scopes `read_themes,write_themes`, not embedded. Release the version. |
| Figma | [My apps](https://www.figma.com/developers/apps) → Create a new app | Redirect URL `http://localhost:3000/api/auth/figma/callback`, scopes `current_user:read`, `file_content:read`, `file_metadata:read`, `file_comments:read`. Publish as a private app so teammates can use it (a draft works only for you). The secret is shown once. |
| GitHub | [OAuth apps](https://github.com/settings/developers) → New OAuth app | Homepage `http://localhost:3000`, callback `http://localhost:3000/api/auth/github/callback`. |

Already running an older copy? Run `npm run db:push` once to add the new tables.

Then open a workspace, click **Connections**, enter the store's `*.myshopify.com` address and click **Connect Shopify store**, and click **Connect GitHub**.

- **Client stores:** a Shopify app with custom distribution installs on one store. For each client store, make an app in the Dev Dashboard, choose Custom distribution with that store's address, save its Client ID and Secret under the workspace's **Advanced** section, and send the client the install link. Your own dev stores can use the shared app.
- **Running behind a tunnel or on a server:** set `APP_URL` (e.g. `https://vision.example.com`) and register those URLs instead.
- **Encryption key:** generated on first run in `.vision/secret.key` (gitignored). Back it up with the database; without it every connection has to be made again. Or set `VISION_SECRET_KEY` to 64 hex characters.
- **Old tokens still work:** if a workspace has no GitHub connection the app falls back to `GITHUB_TOKEN`, and `FIGMA_TOKEN` likewise.

The build chat runs inside the Next.js server process and works through a small set of file and shell tools confined to its checkout, so use `npm run dev` or `npm start` on a machine or server that stays up (not a serverless host). It may not run `git push`, `shopify theme publish` or a push to the live theme.

Every change and every connection is made as the owner.

## Stack

Next.js 15 (App Router, server actions), Prisma with SQLite locally and Postgres in production, Tailwind CSS 4.
