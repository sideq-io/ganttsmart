## Summary

<!-- Brief description of what this PR does -->

## Related Issue

<!-- e.g. Linear: IT-89 or Closes #12 -->

## Changes

-

## Screenshots

<!-- If applicable -->

## Checklist

- [ ] `npm run format:check` passes
- [ ] `npm run lint` passes (`eslint . --max-warnings 0`)
- [ ] `npm run build`, `npm run build:server`, `npm run typecheck:server`, and `npx tsc -p tsconfig.e2e.json --noEmit` pass
- [ ] `npm test` passes (and Firestore emulator tests with `FIRESTORE_EMULATOR_HOST` when server store changes)
- [ ] `npm run test:e2e` passes (Chrome, Firefox, and Safari/WebKit)
- [ ] `docker build` + container smoke test passes (when container, server, or build config changes)
- [ ] Interactive review/testing completed by subagent reviewer (for UI or runtime changes)

## Verification

<!-- Exact commands run and results, plus anything not run -->

## Review

<!-- Summary of subagent diff + interactive review findings -->
