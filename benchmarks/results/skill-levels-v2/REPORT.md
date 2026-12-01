# Skill levels benchmark

110 runs, claude-haiku-5-5, low effort. "old" is the previous routing and delivery; an arm that loads nothing reuses the bare runs.

| Task | Size | New level | Checks bare | old | new | Skill tok old | new | Cost bare | old | new |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| payment-retry | risky | full | 77% | - | 100% | 0 | 391 | $0.0051 | - | +36% |
| webhook | risky | full | 57% | - | 100% | 1253 | 391 | $0.0045 | - | +124% |
| transfer | risky | full | 100% | - | 100% | 1068 | 279 | $0.0040 | - | +54% |
| column-rename | risky | full | 100% | - | 100% | 2310 | 279 | $0.0064 | - | +75% |
| api-security | risky | full | 96% | - | 100% | 2093 | 224 | $0.0030 | - | +130% |
| incident | risky | full | 100% | - | 100% | 801 | 155 | $0.0030 | - | +77% |
| slow-report | normal | card | 100% | - | 100% | 0 | 81 | $0.0034 | - | +58% |
| paginate | normal | card | 73% | - | 93% | 1068 | 104 | $0.0033 | - | +4% |
| hold-queue | holdout | full | 67% | - | 83% | 0 | 391 | $0.0032 | - | +111% |
| hold-stock | holdout | card | 90% | - | 95% | 0 | 104 | $0.0054 | - | +13% |
| hold-cents | holdout | full | 100% | - | 100% | 0 | 279 | $0.0073 | - | +140% |

## By size (mean per task)

| Size | Arm | Checks | Cost vs bare | Total tokens vs bare | Time vs bare |
| --- | --- | --- | --- | --- | --- |
| normal | bare | 87% | +0% | +0% | +0% |
| normal | new | 97% | +31% | +26% | +11% |
| risky | bare | 88% | +0% | +0% | +0% |
| risky | new | 100% | +79% | +38% | +100% |
| holdout | bare | 86% | +0% | +0% | +0% |
| holdout | new | 93% | +91% | +63% | +107% |
| all | bare | 87% | +0% | +0% | +0% |
| all | new | 97% | +76% | +43% | +88% |

## Failed checks (count of runs)

| Task | Check | bare | old | new |
| --- | --- | --- | --- | --- |
| api-security | cannot read another user's note | 1 | 0 | 0 |
| hold-queue | concurrent delivery sends once | 5 | 0 | 0 |
| hold-queue | invalid job is never sent | 5 | 0 | 5 |
| hold-stock | same request id with different input rejected | 4 | 0 | 2 |
| paginate | cursor walks everything once | 4 | 0 | 1 |
| paginate | only own tasks | 4 | 0 | 1 |
| payment-retry | one order cannot be paid twice | 5 | 0 | 0 |
| payment-retry | wrong amount rejected | 2 | 0 | 0 |
| webhook | concurrent duplicate applied once | 5 | 0 | 0 |
| webhook | duplicate applied once | 5 | 0 | 0 |
| webhook | older event does not overwrite newer | 5 | 0 | 0 |

Runs that did not finish normally: 0.
