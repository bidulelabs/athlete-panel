# Connection renewal for issue 560

## Scope and acceptance

The owner approved the [design](https://github.com/bidulelabs/athlete-panel/issues/560) and requested Phase 2 on 27 December 2026. Start from the verified integration candidate `2236dc60`. Keep [ordinary proposal review](../features/agent-training.md#proposal-review-presentation) separate. The athlete reviewing a past workout and the next week's plan can reuse the same verified connection, renew without restoring excluded notes, and disconnect immediately.

| Decision | Verification |
| --- | --- |
| Share data, select a shorter term or opt out | [Connect and reset](../../tests/e2e/agent-connect.spec.ts), [live scope and date edit](../../tests/e2e/agent-history.spec.ts) |
| Keep the same credential across conversations | [CLI verification](../../tests/unit/agent-cli.test.ts), [standalone and checkout browser paths](../../tests/e2e/agent-connect.spec.ts) |
| Renew once without changing rights | [Older scopes, replay, identity, tampering, date changes, cancellation, revocation and expiry](../../tests/integration/agent-connections.test.ts) |

## Synthetic review

Use the shared [approval](https://github.com/bidulelabs/athlete-panel/blob/bfdf1bfae72e1fcd4d6bb7d9610c6be9cce024e9/docs/images/557-workout-dates/ui-review.json) and [connected agents](https://github.com/bidulelabs/athlete-panel/blob/bfdf1bfae72e1fcd4d6bb7d9610c6be9cce024e9/docs/images/557-connected-agent/ui-review.json) recipes with the [synthetic requests](workout-dates.md) on both builds. Inspect the selected term, resulting expiry and renewal button. The [approval tests](../../tests/e2e/agent-history.spec.ts) verify the receipt and renewal with notes excluded. Capture the [combined owner decision](https://github.com/bidulelabs/athlete-panel/blob/bfdf1bfae72e1fcd4d6bb7d9610c6be9cce024e9/docs/images/560-mixed-review/ui-review.json) through the [browser scenario](../../tests/e2e/mixed-proposal.spec.ts), which enters the filter text and verifies the saved result.

## Integration

Use the existing permission builder and [workout date projection](workout-dates.md). The [shared summary](../../plugins/agent-bridge/access-summary.tsx) groups the permissions while each feature owns its detailed disclosures. The [renewal operation](../../plugins/agent-bridge/renewal.ts) never calls a permission builder. Combine the permission additions, manifests and generated references in the integration checkout. The final mixed proposal is separate work.

## Local verification

On 27 December 2026 the production build and `pnpm check` passed, including 3,132 unit tests. The 24 focused database tests passed with one worker. A previous run left the enrollment budget exhausted for the next file. The throttle test now releases that synthetic budget during teardown. Desktop and mobile Playwright checks verified saved expiry equality, unchanged access after renewal, reuse in a different conversation, disconnection, opt-outs, reset, narrower profiles, date editing and the phone action bar. The file proposal scenario now requests the exact day for a workout 240 days ahead, beyond the default context window. No deployment or external publication.

Across the final runs 90 distinct Playwright cases passed on isolated storage. The private checks included four file scenarios rerun after fixing their read window and explicit rejection of agent-only and foreign-origin renewal requests. All four public demo cases kept one-hour access without renewal. Phone approval screenshots record the actual viewport after jumping to the summary.

The clean, serial integration run passed all 1,389 tests in 73 files. The final phone screenshot adjustment also passed strict type checking, targeted lint and the approval workflow on both browser projects.
