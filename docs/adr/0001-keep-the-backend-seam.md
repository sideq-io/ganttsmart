# Keep the `Backend` seam

`src/backend/types.ts` defines a `Backend` interface whose `kind` is the one-member union `'gcp'`, which reads as a leftover from the Supabase removal. We are keeping it: four test suites install a fake at that seam (`src/api/linear.test.ts`, `src/api/linearInitiatives.test.ts`, `src/components/LinearConnect.test.tsx`, `src/hooks/useDaysOff.test.ts`), so the fake is a second adapter and the seam is real. It is also what lets `linear.test.ts` assert real GraphQL request shapes with five lines of mock setup instead of mocking `@/api/linear` against itself.

## Considered Options

- **Remove it and import the GCP implementation directly** (proposed in IT-217). Rejected: the four suites would have to re-mock at `fetch` or at `@/api/linear`, and mocking a module inside its own tests is how the 460-line setup block in `useLinearData.test.ts` came about. The production code would get slightly smaller; the tests would get materially worse.
- **Keep the interface, drop the `kind` discriminant.** Still open. `kind` is read only by `src/components/FeedbackDialog.tsx` and `src/backend/gcp/index.test.ts`, and it is the part that actually looks speculative. Removing it does not touch the seam.

## Consequences

The rest of IT-217 is unaffected and still worth doing: the dummy `'server'` token threaded through every Linear call, the `AbortSignal` polyfills in `src/backend/gcp/index.ts`, and the two-line re-export file `src/backend/index.ts` — which is not the seam. `src/backend/types.ts` is.

Adding a second production adapter is not a goal. If one is ever added, this decision costs nothing; if the test fake is ever removed, revisit it.
