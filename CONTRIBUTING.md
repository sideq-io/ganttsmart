# Contributing to GanttSmart

Thanks for your interest in contributing! Here's how to get started.

## Getting Started

1. Clone the repo and install dependencies: `npm ci` (or `npm install`)
2. For local dev, run `npm run dev:server` (exporting the 5 required dev vars from `.env.example` / `server/src/config.ts`, or running `npx tsx watch --env-file=.env server/src/index.ts`) alongside `npm run dev`

## Development

- **Stack**: React 19, TypeScript, Vite, Tailwind CSS v4, Hono (GCP server) + Firestore
- **Format check / fix**: `npm run format:check` / `npm run format` (Prettier)
- **Lint**: `npm run lint` (`eslint . --max-warnings 0`)
- **Type check & build**:
  - `npm run build` (`tsc -b && vite build`)
  - `npm run build:server` (`tsc -p tsconfig.server.json`)
  - `npm run typecheck:server` (`tsc -p tsconfig.server-test.json`)
  - `npx tsc -p tsconfig.e2e.json --noEmit`
- **Unit & server tests**: `npm test` (`vitest run`; run with `FIRESTORE_EMULATOR_HOST=127.0.0.1:8085` against a local Firestore emulator to exercise `server/test/store.firestore.test.ts`)
- **Browser tests (Chrome, Firefox, and Safari/WebKit)**: `npm run test:e2e` (`playwright test` against the built GCP app + server — run `npm run build && npm run build:server` first so `dist/` and `server-dist/` exist)
- **Container build & smoke test**: `docker build -t ganttsmart-ci .` and verify `/api/me` responds when started with `DEV_USER_EMAIL` (see `.github/workflows/ci.yml`)

## Submitting Changes

1. Open or reference a Linear issue (`IT-*`) or GitHub issue first to discuss what you'd like to change
2. Create a branch from `main` (`git checkout -b feat/your-feature`) — direct pushes to `main` are blocked by the repository ruleset
3. Make your changes — keep PRs focused and small
4. Run the local checks before opening a PR:
   - `npm run format:check`
   - `npm run lint`
   - `npm run build`, `npm run build:server`, `npm run typecheck:server`, and `npx tsc -p tsconfig.e2e.json --noEmit`
   - `npm test` (with `FIRESTORE_EMULATOR_HOST` if modifying Firestore store code)
   - `npm run test:e2e` (after `npm run build && npm run build:server`)
5. Run a fresh-context subagent review of the diff against the issue/spec, including interactive browser testing (for example via Playwright) whenever UI or runtime behavior changes, and fix any findings
6. Open a pull request against `main`

## CI & Review Process

- **Automated CI (Linux only):** Every PR and push to `main` runs `.github/workflows/ci.yml` on `ubuntu-24.04`:
  - `checks`: `npm audit --audit-level=high`, formatting, ESLint (`--max-warnings 0`), TypeScript + frontend/server builds + `typecheck:server`, `vitest run` against a containerized Firestore emulator (`FIRESTORE_EMULATOR_HOST=127.0.0.1:8085`), and `docker build` + container smoke test
  - `browser (chrome)`, `browser (firefox)`, and `browser (webkit)`: Playwright E2E tests across Chromium, Firefox, and Safari/WebKit against the built app and server
- **Merge requirements:** The `main protection` ruleset (`.github/rulesets/main-protection.json`) requires all four status checks (`checks`, `browser (chrome)`, `browser (firefox)`, `browser (webkit)`) plus approving / code-owner review to pass against up-to-date `main` before merging.
- **Interactive review:** Automated Playwright tests verify baseline flows; interactive testing of new UI or runtime behavior is still run by the subagent reviewer and summarized in the PR's `## Review` section before merge.

## Pull Request Guidelines

- Keep the title short and descriptive
- Reference the related issue (e.g., `Linear: IT-89` or `Closes #12`)
- Include a brief description of what changed and why, exact `## Verification` output, and a `## Review` summary
- Add screenshots for UI changes when helpful

## Reporting Bugs

Open an issue with:
- Steps to reproduce
- Expected vs actual behavior
- Browser and OS info
- Screenshots if applicable

## License

By contributing, you agree that your contributions will be licensed under the [AGPL-3.0 License](LICENSE).
