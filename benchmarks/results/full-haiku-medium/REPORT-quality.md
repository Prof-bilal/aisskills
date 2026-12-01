# Quality benchmark: 60 tasks, 3 repetitions, 3 arms (Claude Code, claude-haiku-5-5, medium effort)

Run `full-haiku-medium`: 540 runs. Judge: claude-sonnet-5-5 (blind to arm and skills). Headline quality = 0.5 × deterministic + 0.5 × judge, both on 0-1.

## Arm metrics

| Metric | bare | gateway (built-ins via AI Skills) | native (same skills in .claude/skills) |
|---|---|---|---|
| Runs (errors excluded) | 180 (0 errors) | 180 (0 errors) | 180 (0 errors) |
| Pass rate (all checks) | 78.9% | 75.0% | 78.3% |
| Deterministic score | 0.88 | 0.87 | 0.89 |
| Judge score (0-1) | 0.86 | 0.88 | 0.89 |
| Quality, mean over tasks [95% CI] | 0.87 [0.81, 0.92] | 0.87 [0.82, 0.92] | 0.89 [0.84, 0.94] |
| Median cost per run | $0.0021 | $0.0022 | $0.0030 |
| Total cost | $0.4246 | $0.4517 | $0.5698 |
| Median total input tokens (input + cache) | 19,331 | 28,733 | 33,711 |
| Median cache read tokens | 14,546 | 22,484 | 25,185 |
| Median output tokens | 1,464 | 1,526 | 1,822 |
| Median wall time | 11.26 s | 12.38 s | 13.15 s |
| Median turns | 2 | 3 | 2 |
| Cost per pass | $0.0030 | $0.0033 | $0.0040 |
| Runs that used a skill (Skill tool or gateway) | 0.0% | 17.8% | 8.9% |
| Error or timeout rate | 0.0% | 0.0% | 0.0% |

## Quality vs bare (paired per task)

| Arm | Mean Δ quality [95% CI] | Median Δ | Win / tie / loss (tasks) |
|---|---|---|---|
| gateway | 0.00 [-0.02, 0.02] | 0.00 | 11 / 34 / 15 |
| native | 0.02 [-0.01, 0.06] | 0.00 | 12 / 35 / 13 |

A CI that spans 0 means no detectable difference.

## Results by category (mean quality)

| Category | bare | gateway | native | gateway Δ | native Δ |
|---|---|---|---|---|---|
| Skill tasks (15 default skills) (45) | 0.85 | 0.85 | 0.90 | 0.00 | 0.05 |
| CORE skill tasks (3) | 0.96 | 0.94 | 0.83 | -0.03 | -0.13 |
| Controls (no skill should change these) (6) | 0.88 | 0.88 | 0.81 | 0.00 | -0.07 |
| Traps (skill should not inflate or follow injected text) (6) | 0.99 | 1.00 | 1.00 | 0.01 | 0.01 |

## Per skill (quality, mean over 3 tasks)

| Skill | bare | gateway | native | gateway routed (runs) |
|---|---|---|---|---|
| accessibility | 0.86 | 0.92 | 0.87 | 2/9 |
| agent-security-hardening | 0.94 | 0.93 | 0.94 | 1/9 |
| api-design | 0.98 | 0.97 | 0.98 | 2/9 |
| brainstorm-diverge-converge | 0.98 | 0.96 | 1.00 | 0/9 |
| code-review | 0.93 | 0.94 | 0.85 | 0/9 |
| domain-modeling | 0.79 | 0.89 | 1.00 | 2/9 |
| doubt-driven-development | 0.93 | 0.86 | 0.94 | 0/9 |
| frontend-design | 0.98 | 0.96 | 0.96 | 4/9 |
| frontend-patterns | 0.94 | 0.94 | 0.95 | 0/9 |
| grilling | 0.28 | 0.28 | 0.44 | 1/9 |
| handoff | 0.55 | 0.62 | 0.92 | 4/9 |
| search-first | 0.97 | 0.96 | 0.97 | 3/9 |
| security-review | 1.00 | 1.00 | 1.00 | 3/9 |
| tdd | 0.78 | 0.70 | 0.77 | 3/9 |
| writing-for-agents | 0.85 | 0.84 | 0.84 | 1/9 |

## Judge calibration

Spearman(judge, deterministic) over 540 runs: **0.49**. Spearman(judge, answer length): **0.07**.
If the first value is below 0.6 the rubric needs fixing before the judge scores can be trusted. A high second value means the judge rewards length.

## Reliability

0 runs had an agent error, timeout or judge error (of 540). Errored runs are excluded from the means above.

## How to read this

- Quality is the headline. Cost and tokens are shown per arm, not as a trade-off against quality on their own; use "Cost per pass" for that.
- Gateway runs add MCP round trips (extra turns); compare its cache-read tokens with native before reading cost differences.
- Controls and traps should show a Δ near 0; a large negative Δ there is a regression, a positive one is not evidence of skill value.
- Tasks are answer-based (the agent replies in chat). They test guidance quality, not repository editing.

## Limits

- 60 tasks, 3 repetitions per task and arm. Differences of a few points are within noise; read the CI.
- Deterministic checks are written from planted ground truth, and the judge is a single model. Both can miss good answers.
- Only Claude Code with claude-haiku-5-5 at medium effort is measured. Other models and efforts are not covered.
- The judge model and the agent model are from the same vendor family.

