# Skill levels benchmark

4 runs, claude-haiku-5-5, low effort. "old" is the previous routing and delivery; an arm that loads nothing reuses the bare runs.

| Task | Size | New level | Checks bare | old | new | Skill tok old | new | Cost bare | old | new |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| fe-form | frontend | card | 100% | - | NaN% | 0 | 148 | $0.0036 | - | NaN% |
| design-card | frontend | none | 80% | - | 80% | 0 | 0 | $0.0025 | - | same input |
| motion-reveal | frontend | card | 83% | - | 83% | 0 | 0 | $0.0028 | - | same input |
| seo-head | frontend | card | 67% | - | NaN% | 0 | 76 | $0.0040 | - | NaN% |

## By size (mean per task)

| Size | Arm | Checks | Cost vs bare | Total tokens vs bare | Time vs bare |
| --- | --- | --- | --- | --- | --- |
| all | bare | 83% | +0% | +0% | +0% |

## Failed checks (count of runs)

| Task | Check | bare | old | new |
| --- | --- | --- | --- | --- |
| design-card | motion respects preference | 1 | 0 | 0 |
| motion-reveal | content visible with reduced motion | 1 | 0 | 0 |
| seo-head | canonical without tracking | 1 | 0 | 0 |
| seo-head | nothing invented | 1 | 0 | 0 |

Runs that did not finish normally: 0.
