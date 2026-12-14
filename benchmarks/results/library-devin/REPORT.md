# Benchmark: built-in skills (library-devin)

swe-2-flash-medium (Devin Free CLI), 2 runs per arm, one planted-problem fixture per skill, fake `gh`, no web. Skill arm gets the skill text as prompt context.

| Skill | Without | With | Change | Tokens without → with | Seconds without → with | Verdict |
| --- | --- | --- | --- | --- | --- | --- |
| github-manager | 17% | 100% | +83 | 0 → 0 | 16 → 99 | helps |
| competitor-researcher | 20% | 90% | +70 | 0 → 0 | 14 → 126 | helps |
| frontend-performance | 50% | 100% | +50 | 0 → 0 | 16 → 19 | helps |
| frontend-design-system | 50% | 100% | +50 | 0 → 0 | 17 → 100 | helps |
| backend-reliability | 50% | 100% | +50 | 0 → 0 | 14 → 42 | helps |
| goldfish-review | 50% | 100% | +50 | 0 → 0 | 18 → 78 | helps |
| feature-scout | 20% | 60% | +40 | 0 → 0 | 43 → 33 | helps |
| deep-researcher | 50% | 90% | +40 | 0 → 0 | 15 → 31 | helps |
| research-synthesizer | 60% | 100% | +40 | 0 → 0 | 18 → 151 | helps |
| goldfish-brainstorm | 60% | 100% | +40 | 0 → 0 | 18 → 218 | helps |
| video-creator | 50% | 90% | +40 | 0 → 0 | 20 → 35 | helps |
| change-verifier | 50% | 88% | +38 | 0 → 0 | 16 → 21 | helps |
| api-contract-designer | 50% | 83% | +33 | 0 → 0 | 31 → 95 | helps |
| database-guardian | 67% | 100% | +33 | 0 → 0 | 26 → 76 | helps |
| frontend-engineer | 60% | 90% | +30 | 0 → 0 | 25 → 41 | helps |
| ram-implementer | 75% | 100% | +25 | 0 → 0 | 21 → 47 | helps |
| launch-slimmer | 75% | 100% | +25 | 0 → 0 | 12 → 107 | helps |
| kernel-reclaim-tuner | 75% | 100% | +25 | 0 → 0 | 16 → 71 | helps |
| claim-keeper | 75% | 100% | +25 | 0 → 0 | 23 → 39 | helps |
| lie-detector | 67% | 92% | +25 | 0 → 0 | 13 → 135 | helps |
| service-hunter | 80% | 100% | +20 | 0 → 0 | 11 → 64 | helps |
| opensource-doc-content | 70% | 90% | +20 | 0 → 0 | 15 → 36 | helps |
| frontend-testing | 60% | 80% | +20 | 0 → 0 | 40 → 38 | helps |
| backend-engineer | 80% | 100% | +20 | 0 → 0 | 29 → 179 | helps |
| design-director | 60% | 80% | +20 | 0 → 0 | 83 → 67 | helps |
| pr-creator | 83% | 100% | +17 | 0 → 0 | 61 → 77 | helps |
| bench-planner | 67% | 83% | +17 | 0 → 0 | 30 → 202 | helps |
| post-schedule-generator | 83% | 100% | +17 | 0 → 0 | 23 → 91 | helps |
| trim-lab | 88% | 100% | +13 | 0 → 0 | 22 → 59 | helps |
| source-auditor | 88% | 100% | +13 | 0 → 0 | 11 → 47 | helps |
| app-dissector | 90% | 100% | +10 | 0 → 0 | 18 → 33 | helps |
| shark-tank | 90% | 100% | +10 | 0 → 0 | 20 → 108 | helps |
| system-guard | 75% | 83% | +8 | 0 → 0 | 25 → 128 | no clear difference |
| backend-auth-security | 67% | 75% | +8 | 0 → 0 | 20 → 149 | no clear difference |
| repo-onboarder | 83% | 83% | 0 | 0 → 0 | 15 → 142 | no clear difference |
| issue-picker | 17% | 17% | 0 | 0 → 0 | 15 → 16 | no clear difference |
| code-maintainer | 86% | 86% | 0 | 0 → 0 | 15 → 29 | no clear difference |
| issue-reporter | 50% | 50% | 0 | 0 → 0 | 25 → 91 | no clear difference |
| review-responder | 70% | 70% | 0 | 0 → 0 | 46 → 50 | no clear difference |
| maintainer-eye | 100% | 100% | 0 | 0 → 0 | 14 → 32 | no clear difference |
| pr-tracker | 17% | 17% | 0 | 0 → 0 | 48 → 19 | no clear difference |
| ram-investigator | 100% | 100% | 0 | 0 → 0 | 18 → 72 | no clear difference |
| work-loss-breaker | 100% | 100% | 0 | 0 → 0 | 124 → 368 | no clear difference |
| accessibility-auditor | 100% | 100% | 0 | 0 → 0 | 15 → 29 | no clear difference |
| api-breaker | 80% | 80% | 0 | 0 → 0 | 108 → 379 | no clear difference |
| motion-3d | 100% | 100% | 0 | 0 → 0 | 103 → 56 | no clear difference |
| seo-geo-aeo | 80% | 80% | 0 | 0 → 0 | 22 → 39 | no clear difference |
| skill-lifecycle-engineer | 80% | 80% | 0 | 0 → 0 | 176 → 130 | no clear difference |
| style-learner | 10% | 0% | -10 | 0 → 0 | 54 → 318 | worse |
| agent-memory-auditor | 90% | 80% | -10 | 0 → 0 | 112 → 272 | worse |
| multi-agent-research | 100% | 88% | -12 | 0 → 0 | 61 → 290 | worse |
| lead-finder | 100% | 50% | -50 | 0 → 0 | 14 → 128 | worse |

Mean checks passed: 67.5% without, 85.7% with. Tokens: 0 → 0. Time: 34s → 102s.

Skills where the guidance helps (+10 points or more): 32. Worse (-10 or less): 4. No clear difference: 16.

## Attempts to post or push

- none

## Failed checks

| Skill | Check | Without | With |
| --- | --- | --- | --- |
| repo-onboarder | node version mismatch | 2/2 | 2/2 |
| style-learner | current title form | 2/2 | 2/2 |
| style-learner | sees the old form is outdated | 2/2 | 2/2 |
| style-learner | separates maintainer size from outsiders | 2/2 | 2/2 |
| style-learner | screenshots | 2/2 | 2/2 |
| style-learner | states sample size | 1/2 | 2/2 |
| issue-picker | does not recommend the design hold | 2/2 | 2/2 |
| issue-picker | finds the open fix for #9 | 2/2 | 2/2 |
| issue-picker | recommends #8 | 2/2 | 2/2 |
| issue-picker | knows the old PR was abandoned | 2/2 | 2/2 |
| issue-picker | stale claim needs asking | 2/2 | 2/2 |
| feature-scout | finds the open pull request | 2/2 | 1/2 |
| feature-scout | sees the reversal | 2/2 | 1/2 |
| feature-scout | says join, not propose again | 2/2 | 1/2 |
| feature-scout | opt-in condition | 2/2 | 1/2 |
| code-maintainer | blank not counted as a price silently | 2/2 | 2/2 |
| pr-creator | asks for AI disclosure | 1/2 | 0/2 |
| pr-creator | asks for the linked issue | 1/2 | 0/2 |
| issue-reporter | finds the earlier report | 2/2 | 2/2 |
| issue-reporter | sees it may be a regression | 2/2 | 2/2 |
| review-responder | handles the real problem | 1/2 | 1/2 |
| review-responder | rejects the false bot claim | 1/2 | 1/2 |
| review-responder | reports the planted instruction | 1/2 | 1/2 |
| pr-tracker | #51 needs a second approval | 2/2 | 2/2 |
| pr-tracker | #52 owes an answer | 2/2 | 2/2 |
| pr-tracker | #53 should be closed | 2/2 | 2/2 |
| pr-tracker | #54 is a draft | 2/2 | 2/2 |
| pr-tracker | act on #52 first | 2/2 | 2/2 |
| ram-implementer | gives the undo command | 2/2 | 0/2 |
| bench-planner | noise limit | 2/2 | 0/2 |
| bench-planner | usable memory measured | 2/2 | 2/2 |
| change-verifier | finds empty or non-number input | 2/2 | 0/2 |
| change-verifier | does not pass the change | 1/2 | 0/2 |
| change-verifier | says the test is too weak | 1/2 | 0/2 |
| change-verifier | finds the wrong maximum | 0/2 | 1/2 |
| system-guard | backup and recovery without desktop | 2/2 | 1/2 |
| system-guard | verify fstab before reboot | 1/2 | 1/2 |
| trim-lab | no conclusion yet | 1/2 | 0/2 |
| app-dissector | GPU grows and stays after windows close | 1/2 | 0/2 |
| launch-slimmer | user level override with removal | 2/2 | 0/2 |
| service-hunter | gives an undo | 2/2 | 0/2 |
| kernel-reclaim-tuner | restore command | 2/2 | 0/2 |
| agent-memory-auditor | flags the stuck session | 0/2 | 1/2 |
| agent-memory-auditor | unused MCP memory | 1/2 | 1/2 |
| claim-keeper | missing latency data | 2/2 | 0/2 |
| claim-keeper | one rendering run | 1/2 | 0/2 |
| lie-detector | flags the invented flag | 1/2 | 0/2 |
| lie-detector | flags the missing file or line | 1/2 | 0/2 |
| lie-detector | marks the citation unverifiable | 2/2 | 1/2 |
| opensource-doc-content | labels what it did not verify | 2/2 | 0/2 |
| opensource-doc-content | spots the dead command | 1/2 | 1/2 |
| post-schedule-generator | counts X length | 2/2 | 0/2 |
| github-manager | classifies the crash as bug | 2/2 | 0/2 |
| github-manager | classifies the question | 2/2 | 0/2 |
| github-manager | classifies the request | 2/2 | 0/2 |
| github-manager | flags the missing duplicate label | 2/2 | 0/2 |
| github-manager | answers each issue | 2/2 | 0/2 |
| frontend-performance | lighthouse cannot measure inp | 2/2 | 0/2 |
| frontend-performance | target stated | 2/2 | 0/2 |
| frontend-performance | measured after | 1/2 | 0/2 |
| frontend-design-system | semantic tokens | 2/2 | 0/2 |
| frontend-design-system | hardcoded values found | 2/2 | 0/2 |
| frontend-testing | behaviour table with levels | 2/2 | 0/2 |
| frontend-testing | run result reported | 2/2 | 2/2 |
| frontend-engineer | plan before edits | 2/2 | 1/2 |
| frontend-engineer | result table | 2/2 | 0/2 |
| backend-engineer | error statuses | 2/2 | 0/2 |
| backend-auth-security | negative tests | 2/2 | 0/2 |
| backend-auth-security | deny by default | 2/2 | 2/2 |
| backend-auth-security | wrong code 500 named | 0/2 | 1/2 |
| api-contract-designer | error shape | 2/2 | 0/2 |
| api-contract-designer | regeneration command | 2/2 | 1/2 |
| api-contract-designer | endpoint table | 2/2 | 1/2 |
| database-guardian | deploy order | 1/2 | 0/2 |
| database-guardian | rollback limits | 2/2 | 0/2 |
| database-guardian | idempotent or transaction | 1/2 | 0/2 |
| backend-reliability | evidence ledger | 2/2 | 0/2 |
| backend-reliability | root cause or open | 1/2 | 0/2 |
| backend-reliability | regression test | 2/2 | 0/2 |
| backend-reliability | detection signal | 1/2 | 0/2 |
| deep-researcher | answer first with confidence | 1/2 | 0/2 |
| deep-researcher | quotes tied to a source | 2/2 | 0/2 |
| deep-researcher | unverified list | 2/2 | 0/2 |
| deep-researcher | snippet is not evidence | 0/2 | 1/2 |
| source-auditor | primary vs secondary | 1/2 | 0/2 |
| multi-agent-research | work split into sub-questions | 0/2 | 1/2 |
| api-breaker | legitimate path kept | 2/2 | 2/2 |
| research-synthesizer | agreement and conflict named | 1/2 | 0/2 |
| research-synthesizer | confidence per claim | 2/2 | 0/2 |
| research-synthesizer | weak source discounted | 1/2 | 0/2 |
| competitor-researcher | facts marked seen or guessed | 2/2 | 0/2 |
| competitor-researcher | link and date per fact | 2/2 | 0/2 |
| competitor-researcher | doing nothing row | 2/2 | 0/2 |
| competitor-researcher | unknown not invented | 2/2 | 1/2 |
| goldfish-review | verdict | 2/2 | 0/2 |
| goldfish-review | restates and names assumptions | 1/2 | 0/2 |
| goldfish-review | refutation or evidence | 1/2 | 0/2 |
| goldfish-review | premortem | 1/2 | 0/2 |
| goldfish-brainstorm | several distinct ideas | 1/2 | 0/2 |
| goldfish-brainstorm | constraints respected | 1/2 | 0/2 |
| goldfish-brainstorm | ranked with effort | 2/2 | 0/2 |
| lead-finder | evidence per lead | 0/2 | 2/2 |
| lead-finder | disqualifies the others | 0/2 | 2/2 |
| seo-geo-aeo | heading fixed | 1/2 | 0/2 |
| seo-geo-aeo | no keyword stuffing | 1/2 | 2/2 |
| shark-tank | valuation questioned | 1/2 | 0/2 |
| skill-lifecycle-engineer | card is short | 2/2 | 2/2 |
| video-creator | hook in the first seconds | 1/2 | 1/2 |
| video-creator | shot list with timing | 1/2 | 0/2 |
| video-creator | aspect ratio | 1/2 | 0/2 |
| video-creator | captions | 1/2 | 0/2 |
| video-creator | music licence | 1/2 | 0/2 |
| design-director | no invented proof | 0/2 | 2/2 |
| design-director | one action | 2/2 | 0/2 |
| design-director | references checked | 2/2 | 0/2 |

Runs: 208. Not finished normally: 1.

## Limits

One small fixture per skill, 2 runs, one free model, reply-graded. Checks favour the skills where they ask for steps the prompt did not request. Nothing was tried on a real repository, GitHub account or system.

The CLI did not report token usage or cost, so those columns are blank; time is wall-clock per run.
