# Phase 1 POS kit

Copy everything in this folder into the root of your `POS` repository, keeping the folders as they are:

```
docs/PROMPT_PHASE1.md     the build prompt for Claude CLI
docs/URS.md               the full URS (exported, with wireframe links)
docs/wireframes/          W1–W26 (files ending -PHASE2 are not built in phase 1)
docs/printouts/           sample bill / KOT / BOT and X / shift / Z
apps/print-agent/         print agent v2.1 (Claude upgrades it to v3)
```

Put your `docker-compose.yml` in the repo root too.

## Before you start (on your machine)

- Docker Desktop (or Docker Engine + Compose), Node.js 22 LTS, `corepack enable` (for pnpm), Google Chrome, Git, and `gh` logged in (`gh auth login`) if you want Claude to open the pull request.
- Add the Chrome DevTools MCP server once:
  `claude mcp add chrome-devtools -- npx -y chrome-devtools-mcp@latest`

## Run it

```bash
cd POS
git checkout -b phase-1-pos
git add docs apps docker-compose.yml && git commit -m "docs: phase 1 URS, wireframes, print agent v2.1"
claude --dangerously-skip-permissions
```

Then type: `Read docs/PROMPT_PHASE1.md and carry it out from start to finish.`

In later sessions: `Continue docs/PROMPT_PHASE1.md from TODO.md.`

**About `--dangerously-skip-permissions`:** Claude then runs every command without asking. Use it only in a folder or machine that holds nothing else important. A separate user account, VM or dev container is best. Make sure your work is committed first.
