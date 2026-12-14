# Benchmark: unslop-code on slop-cleanup fixtures (unslop-devin)

Devin CLI, `swe-2-flash-medium`, 3 runs per arm, two planted-slop fixtures, isolated HOME, no web, fake `gh`/`git`, fresh temp directory per run.
The `bare` arm gets only the prompt. The `skill` arm gets the prompt plus the full `unslop-code` instructions.

| Fixture | Checks | Without | With | Change | Seconds without → with |
| --- | --- | --- | --- | --- | --- |
| unslop-invoice | 7 | 100% | 100% | 0 | 15 → 17 |
| unslop-cart | 9 | 100% | 100% | 0 | 15 → 23 |

Mean checks passed: 100.0% without, 100.0% with.
Runs: 12, failed to finish: 0. Cost and tokens: not reported by this CLI.

## Failed checks

None, in either arm.

## Limits

- Both arms passed every check in every run, so this run measures a ceiling, not an effect. The fixtures are small and their slop is visible; a stronger model or a bare agent that already cleans up well will score the same as the skill arm.
- One model and two fixtures, 3 runs each. Devin reports no token or cost figures, so only checks and wall time are compared.
- Checks look at the files left behind and at the exported behaviour. They do not measure whether the agent added a lint rule or a test, or whether the result stays stable over later changes.
- A pilot run with `legacyTotal` exported was discarded: both arms reasonably kept it as public API, which made the dead-code check unfair. The fixture now makes that helper private before the measured runs.
