# AI Skills micro-benchmarks

Bytes are exact; tokens are chars/4 estimates; timings are machine-dependent medians of 5.

## 1. Context at session start (tool definitions)

| Tools on servers | All loaded upfront | Names only (agent tool search) | AI Skills (4 tools) | AI Skills --full |
| --- | --- | --- | --- | --- |
| 50 | 41166 B (~10292 tok) | 923 B (~231 tok) | 2360 B (~590 tok) | 7858 B |
| 100 | 82902 B (~20726 tok) | 1861 B (~466 tok) | 2360 B (~590 tok) | 7858 B |
| 200 | 166482 B (~41621 tok) | 3838 B (~960 tok) | 2360 B (~590 tok) | 7858 B |

## 2. search_tools payload

| Tools on server | All schemas | Previous search (64 KB cap) | Step 1 (names) | Step 2 (3 schemas) |
| --- | --- | --- | --- | --- |
| 50 | 43066 B | 43015 B | 5243 B (20 tools) | 2105 B (3 tools) |
| 100 | 86802 B | 63137 B | 5263 B (20 tools) | 2108 B (3 tools) |
| 200 | 174282 B | 63137 B | 5263 B (20 tools) | 2108 B (3 tools) |

## 3. Tool result reaching the agent

| Result size | Bytes to agent | Saved to file |
| --- | --- | --- |
| 1000 chars | 1039 B (~260 tok) | no |
| 8000 chars | 8039 B (~2010 tok) | no |
| 16000 chars | 16039 B (~4010 tok) | no |
| 32000 chars | 2239 B (~560 tok) | yes |
| 100000 chars | 2240 B (~560 tok) | yes |
| 250000 chars | 2240 B (~560 tok) | yes |

## 4. Startup (synthetic servers, no Warden sandbox)

| Setup | Servers | Tools | Ready in | Memory |
| --- | --- | --- | --- | --- |
| All servers upfront | 9 | 220 | 103 ms | 469 MB |
| AI Skills | 1 | 4 | 462 ms | 87 MB |

Cost AI Skills pays instead: each tool call starts its gateway, about **213 ms** per call here (more with the real Warden sandbox).

## 5. Built-in skill routing

32 labelled tasks. Precision 0.806, recall 0.893, 0 clearly wrong picks. Average selected guidance ~373 tok vs ~40816 tok for all 60 skills.

## 6. Built-in skill footprint

| Skill | Has instructions | Instructions (chars) | Delivered (tok, chars/4) |
| --- | --- | --- | --- |
| design-director | yes | 8455 | 2114 |
| unslop-code | yes | 6377 | 1595 |
| seo-geo-aeo | yes | 6089 | 1523 |
| motion-3d | yes | 5568 | 1392 |
| backend-auth-security | yes | 4030 | 1008 |
| backend-reliability | yes | 3830 | 958 |
| post-schedule-generator | yes | 3719 | 930 |
| frontend-engineer | yes | 3657 | 915 |
| backend-engineer | yes | 3568 | 892 |
| api-contract-designer | yes | 3520 | 880 |
| opensource-doc-content | yes | 3497 | 875 |
| video-creator | yes | 3483 | 871 |
| frontend-performance | yes | 3392 | 848 |
| github-manager | yes | 3329 | 833 |
| accessibility-auditor | yes | 3304 | 826 |
| lie-detector | yes | 3271 | 818 |
| shark-tank | yes | 3242 | 811 |
| multi-agent-research | yes | 3176 | 794 |
| research-synthesizer | yes | 3148 | 787 |
| goldfish-brainstorm | yes | 3126 | 782 |
| frontend-testing | yes | 3094 | 774 |
| database-guardian | yes | 2980 | 745 |
| deep-researcher | yes | 2906 | 727 |
| frontend-design-system | yes | 2876 | 719 |
| source-auditor | yes | 2530 | 633 |
| goldfish-review | yes | 2435 | 609 |
| binary-triage | yes | 2412 | 604 |
| systematic-debugger | yes | 2414 | 604 |
| skill-lifecycle-engineer | yes | 2410 | 603 |
| pr-creator | yes | 2287 | 572 |
| issue-reporter | yes | 2134 | 534 |
| style-learner | yes | 2125 | 532 |
| agent-memory-auditor | yes | 2109 | 528 |
| review-responder | yes | 2109 | 528 |
| secrets-leak-checker | yes | 2101 | 526 |
| lead-finder | yes | 2063 | 516 |
| feature-scout | yes | 2061 | 516 |
| ci-fixer | yes | 2025 | 507 |
| trim-lab | yes | 1984 | 496 |
| code-reviewer | yes | 1980 | 496 |
| competitor-researcher | yes | 1980 | 495 |
| issue-picker | yes | 1951 | 488 |
| code-maintainer | yes | 1917 | 480 |
| verification-before-completion | yes | 1911 | 478 |
| work-loss-breaker | yes | 1906 | 477 |
| test-driven-development | yes | 1889 | 473 |
| maintainer-eye | yes | 1886 | 472 |
| repo-onboarder | yes | 1872 | 468 |
| claim-keeper | yes | 1869 | 468 |
| launch-slimmer | yes | 1864 | 466 |
| app-dissector | yes | 1807 | 452 |
| kernel-reclaim-tuner | yes | 1799 | 450 |
| service-hunter | yes | 1790 | 448 |
| ram-investigator | yes | 1771 | 443 |
| bench-planner | yes | 1624 | 406 |
| system-guard | yes | 1572 | 393 |
| change-verifier | yes | 1525 | 382 |
| ram-implementer | yes | 1491 | 373 |
| pr-tracker | yes | 1097 | 275 |
| api-breaker | yes | 840 | 210 |

Built-ins without instructions (deliver metadata only): none.

All built-ins together ~40818 tok.

- missed: "prove the fix actually works before I commit and push" expected verification-before-completion; got change-verifier
- missed: "implement this feature test-first with a failing test then the fix" expected test-driven-development; got systematic-debugger
- missed: "review my diff for bugs and security issues before I open the pull request" expected code-reviewer; got pr-creator
