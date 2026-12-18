## What changed for buyers?

<!-- One or two sentences. Link the issue if there is one. -->

## Checks

- [ ] `npm test` and `npm run lint` are green.
- [ ] A rule or parser fix comes with a test case (see [CONTRIBUTING.md](https://github.com/amoghnellutla/VinVerdict/blob/main/CONTRIBUTING.md)).
- [ ] Any new fact links an official source (`src/lib/sources.ts`).
- [ ] No paid service, plan or model: every outside service stays on its free tier.

### Night Drive · Show the change

- What did the buyer see before and after?
- Which fictional example and test reproduce it?
- [ ] Checked narrow screens, keyboard use and reduced motion where relevant.
- [ ] No real buyer details in test data, screenshots or logs.
- [ ] If this changes the Daily Drive page or a checked page's labels: `npm run monitor:test` passes and `monitor/run.cjs` still matches the UI ([monitor/README.md](https://github.com/amoghnellutla/VinVerdict/blob/main/monitor/README.md)).
