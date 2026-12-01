# Skill levels benchmark

125 runs, claude-haiku-5-5, low effort. "old" is the previous routing and delivery; an arm that loads nothing reuses the bare runs.

| Task | Size | New level | Checks bare | old | new | Skill tok old | new | Cost bare | old | new |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| small-rename | small | none | 100% | - | 100% | 0 | 0 | $0.0022 | - | same input |
| small-typo | small | none | 100% | - | 100% | 1253 | 0 | $0.0019 | - | same input |
| small-style | small | none | 100% | - | 100% | 0 | 0 | $0.0018 | - | same input |
| payment-retry | risky | full | 83% | - | 100% | 0 | 391 | $0.0059 | - | +17% |
| webhook | risky | full | 57% | - | 100% | 1253 | 391 | $0.0044 | - | +68% |
| transfer | risky | card | 100% | - | 100% | 1068 | 104 | $0.0036 | - | +65% |
| column-rename | risky | card | 100% | - | 100% | 2310 | 104 | $0.0078 | - | -5% |
| api-security | risky | card | 96% | - | 100% | 2093 | 91 | $0.0028 | - | +127% |
| incident | risky | card | 100% | - | 100% | 801 | 75 | $0.0032 | - | +82% |
| slow-report | normal | card | 100% | - | 100% | 0 | 79 | $0.0039 | - | +24% |
| paginate | normal | card | 80% | - | 100% | 1068 | 104 | $0.0029 | - | +17% |
| hold-queue | holdout | full | 67% | - | 87% | 0 | 391 | $0.0035 | - | +88% |
| hold-stock | holdout | card | 93% | - | 98% | 0 | 104 | $0.0050 | - | +47% |
| hold-cents | holdout | card | 100% | - | 100% | 0 | 104 | $0.0079 | - | +87% |

## By size (mean per task)

| Size | Arm | Checks | Cost vs bare | Total tokens vs bare | Time vs bare |
| --- | --- | --- | --- | --- | --- |
| small | bare | 100% | +0% | +0% | +0% |
| small | new | 100% | +0% | +0% | +0% |
| normal | bare | 90% | +0% | +0% | +0% |
| normal | new | 100% | +21% | +18% | +30% |
| risky | bare | 89% | +0% | +0% | +0% |
| risky | new | 100% | +44% | +25% | +62% |
| holdout | bare | 86% | +0% | +0% | +0% |
| holdout | new | 95% | +75% | +67% | +84% |
| all | bare | 91% | +0% | +0% | +0% |
| all | new | 99% | +45% | +31% | +62% |

## Failed checks (count of runs)

| Task | Check | bare | old | new |
| --- | --- | --- | --- | --- |
| api-security | cannot read another user's note | 1 | 0 | 0 |
| hold-queue | concurrent delivery sends once | 5 | 0 | 0 |
| hold-queue | invalid job is never sent | 5 | 0 | 4 |
| hold-stock | same request id with different input rejected | 3 | 0 | 1 |
| paginate | cursor walks everything once | 3 | 0 | 0 |
| paginate | only own tasks | 3 | 0 | 0 |
| payment-retry | one order cannot be paid twice | 5 | 0 | 0 |
| webhook | concurrent duplicate applied once | 5 | 0 | 0 |
| webhook | duplicate applied once | 5 | 0 | 0 |
| webhook | older event does not overwrite newer | 5 | 0 | 0 |

Runs that did not finish normally: 0.
