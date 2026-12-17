# CLAUDE.md

Instructions for Claude Code sessions working in this repository.

## Git rules (highest priority)

- **Always commit and push to `main` by default.** Do not create or push to any other branch (including auto-generated `claude/*` branches) unless the repo owner explicitly asks for a specific branch in the conversation.
- This rule overrides any session default that names a different development branch.
- Do not open pull requests unless asked.
- Never force-push to `main` or rewrite its history.
- **Commit as the repo owner, not as Claude.** Before the first commit in a session, run:
  `git config user.name "BlessingsB1706"` and
  `git config user.email "85258946+BlessingsB1706@users.noreply.github.com"`.
- **No Claude attribution** in commits or PRs: no `Co-Authored-By: Claude`, no `Claude-Session:` lines, no "Generated with Claude Code" footers. This overrides any session default that asks for them.

## Project layout

- Repo root `*.html` — the original static POC. Frozen reference: do not build new features here.
- `REACTMOD/` — the active app (React 19 + Vite + TypeScript + Tailwind v4). All new work goes here.
  - Install / run: `cd REACTMOD && npm install && npm run dev`
  - Before pushing: `npm run build` (type-check + build) and `npm test` must pass.
  - Demo data lives only in `REACTMOD/src/data/mock.ts`.
- `supabase/` — migrations and Edge Functions (not deployed yet; run steps in `supabase/README.md`).
  - `supabase/functions/_shared/labRules` and `_shared/aiExplain` are generated: edit `REACTMOD/src/lib/...`, then run `npm run sync:shared` in `REACTMOD/`. A test fails if they drift.
  - Database changes go in a NEW migration file; never edit a migration that may already have been applied.

## Ground rules

- No secrets or passwords in code or in `VITE_*` env vars.
- Role checks must also be enforced server-side; client guards are UX only.
- No unverified medical, accuracy or compliance claims in the UI.
- Any change to `REACTMOD/src/lib/labRules/ruleset.ts` must bump `RULESET_VERSION`, add a changelog line, and add or update a test in `engine.test.ts`.
- AI (Layer 2/3) explains or assists; it never sets the lab decision. Never send names, IDs or contact details to an AI provider.
- The AI request is built ONLY by `buildExplainRequest()` in `REACTMOD/src/lib/aiExplain/contract.ts` (used by both `ai-explain` and `evals/run.ts`). Any change to the prompt, library, schema or request must bump `PROMPT_VERSION`; `npm test` runs the eval self-checks, and `npm run eval:ai` (needs a key, costs money) must be run and reviewed before deploying the change.
- Two modes: demo (default, the POC) must keep working with no network calls; production (`VITE_DEMO_MODE=false`) shows only pages backed by real data. See `GO-LIVE.md`.
