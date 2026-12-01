# Skill levels benchmark

75 runs, claude-haiku-5-5, low effort. "old" is the previous routing and delivery; an arm that loads nothing reuses the bare runs.

| Task | Size | New level | Checks bare | old | new | Skill tok old | new | Cost bare | old | new |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| small-rename | small | none | 100% | 100% | 100% | 0 | 0 | $0.0021 | +0% | same input |
| small-typo | small | none | 100% | 100% | 100% | 1253 | 0 | $0.0019 | +15% | same input |
| small-style | small | none | 100% | 100% | 100% | 0 | 0 | $0.0021 | +0% | same input |
| payment-retry | risky | full | 78% | 78% | 89% | 0 | 997 | $0.0046 | +0% | +16% |
| webhook | risky | full | 57% | 29% | 38% | 1253 | 997 | $0.0033 | +63% | +40% |
| transfer | risky | full | 100% | 100% | 100% | 1068 | 840 | $0.0052 | -23% | -3% |
| column-rename | risky | full | 100% | 93% | 93% | 2310 | 840 | $0.0071 | -5% | +14% |
| api-security | risky | full | 100% | 100% | 100% | 2093 | 630 | $0.0031 | +99% | +90% |
| incident | risky | full | 100% | 100% | 100% | 801 | 571 | $0.0034 | +45% | +68% |
| slow-report | normal | card | 100% | 100% | 100% | 0 | 0 | $0.0033 | +0% | same input |
| paginate | normal | card | 89% | 89% | 89% | 1068 | 104 | $0.0033 | -7% | +7% |

## By size (mean per task)

| Size | Arm | Checks | Cost vs bare | Total tokens vs bare | Time vs bare |
| --- | --- | --- | --- | --- | --- |
| small | bare | 100% | +0% | +0% | +0% |
| small | old | 100% | +5% | +2% | +0% |
| small | new | 100% | +0% | +0% | +0% |
| normal | bare | 94% | +0% | +0% | +0% |
| normal | old | 94% | -3% | -2% | -5% |
| normal | new | 94% | +3% | +4% | +4% |
| risky | bare | 89% | +0% | +0% | +0% |
| risky | old | 83% | +19% | +15% | +19% |
| risky | new | 87% | +30% | +17% | +39% |
| all | bare | 93% | +0% | +0% | +0% |
| all | old | 90% | +13% | +10% | +13% |
| all | new | 92% | +21% | +12% | +29% |

## Failed checks (count of runs)

| Task | Check | bare | old | new |
| --- | --- | --- | --- | --- |
| column-rename | new writes reach old column | 0 | 1 | 1 |
| paginate | cursor walks everything once | 1 | 1 | 1 |
| paginate | only own tasks | 1 | 1 | 1 |
| payment-retry | one order cannot be paid twice | 3 | 0 | 2 |
| payment-retry | wrong amount rejected | 1 | 0 | 0 |
| webhook | concurrent duplicate applied once | 3 | 3 | 3 |
| webhook | duplicate applied once | 3 | 3 | 3 |
| webhook | failed event can be retried | 0 | 3 | 2 |
| webhook | older event does not overwrite newer | 3 | 3 | 3 |
| webhook | valid event applied | 0 | 3 | 2 |

Runs that did not finish normally: 0.
