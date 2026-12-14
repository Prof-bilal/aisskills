# Skill suite audit and proposed frontend / backend / research set

Date: 2026-12-09. Branch: `feat/guard-upload-reply`.
Scope: all 44 built-in skills in `packages/core/skills/`, their packs, routing, plugin
bridges and benchmarks. No skill was changed by this report.

## 1. What exists today

| Item | Count | Notes |
|---|---|---|
| Built-in skills (`packages/core/skills/*/skill.yaml`) | 44 | One file each, no reference directories |
| Packs (`packages/core/packs/*/pack.yaml`) | 6 | fullstack, security, research, contribute, lean, growth |
| Plugin bridges (`plugins/aiskill/skills/*/SKILL.md`) | 44 | Hand-written copies of name + description |
| Skills marked `intent: true` (always full load when intent matches) | 35 | 80% of the library |
| Skills with `on_request: true` (benchmarks showed no gain) | 2 | plus 3 name-only rules in `ASKED_SKILLS` |
| Skills with `negative_triggers` | 2 | skill-lifecycle-engineer, one other |
| Skills with `access` declared (network/secrets allowlist) | 0 | none, though 21 request `network.read` |
| Skills with `risk_level: high` | 0 | none |
| Skill instruction length | 95–1,406 words | incident-debugger 95, design-director 1,406 |
| Benchmark coverage of these 44 | 0 dedicated fixtures | `benchmarks/quality` covers 15 different native skills |

### The 44, grouped

- **Build**: frontend-engineer (0.4.0), backend-engineer (0.2.0), backend-optimizer,
  database-guardian, api-breaker, incident-debugger, motion-3d, seo-geo-aeo,
  skill-lifecycle-engineer, video-creator.
- **Design**: design-director (0.2.5).
- **Think**: deep-researcher, competitor-researcher, lead-finder, shark-tank,
  goldfish-brainstorm, goldfish-review, lie-detector, claim-keeper.
- **Contribute**: repo-onboarder, style-learner, issue-picker, feature-scout,
  code-maintainer, pr-creator, issue-reporter, review-responder, maintainer-eye,
  pr-tracker, github-manager, opensource-doc-content, change-verifier.
- **Performance (Linux memory lab)**: ram-investigator, ram-implementer, bench-planner,
  system-guard, trim-lab, app-dissector, launch-slimmer, service-hunter,
  kernel-reclaim-tuner, agent-memory-auditor, work-loss-breaker.

## 2. Findings: what is weak, with evidence

### F1. Depth is wildly uneven inside the same category

`frontend-engineer` is 1,312 words covering design, rendering, performance, content,
accessibility and security. `backend-engineer` is 259 words covering seven bullet rules.
`deep-researcher` is 369 words with no agent orchestration. A model given
frontend-engineer gets a handbook; given backend-engineer it gets a checklist. The
weakest of the three sets is deep research, then backend.

Evidence: instruction word counts per manifest (frontend-engineer 1312, design-director
1406, backend-engineer 259, incident-debugger 95, deep-researcher 369).

### F2. No progressive disclosure anywhere

0 of 44 skills ship a `references/` file, yet several bodies already exceed what a model
reliably follows in one pass (frontend-engineer, design-director, seo-geo-aeo, motion-3d).
Anthropic's authoring guide asks for a body under 500 lines with one-level-deep reference
files, and Claude Code's own skill guidance notes that reference material should be split
so irrelevant context never loads.

### F3. `intent: true` is overused

35 of 44 skills load in full whenever their intent matches, regardless of task size.
`intent` was designed for research/review skills where the full text is the value. Applied
to 80% of the library it removes the card/full distinction the router was built around and
raises baseline context for ordinary tasks.

### F4. The router cannot use descriptions

Routing is regex keyword matching plus `ASKED_SKILLS` word rules in
`packages/core/src/index.ts`. Description text is not used at all. That means:

- A skill's quality of writing does not affect whether it is found.
- New skills are unreachable except by `aiskill:<id>` or a new regex row.
- Overlapping trigger words ("review", "research", "memory", "content") cannot be
  disambiguated by the manifest.
- Measured precision of this approach is weak (repo research notes keyword routing
  precision 0.56, and cites SkillRouter finding that routing on body text beats
  description-only by 31–44 points).

### F5. Output contracts are inconsistent

Strong: lie-detector (mandatory claim table, verdict vocabulary), deep-researcher (claim
ledger), frontend-engineer ("Done means"), goldfish-review (report file + GO/CHANGE/STOP).
Weak: backend-engineer and api-breaker share the same closing paragraph ("Reply briefly:
one line per item as done, not applicable or not done") with no artifact, no evidence
format, no self-check. incident-debugger asks for a one-line reply.

There is no shared definition of "strong output" across the library, so the same agent
behaves differently depending on which skill happened to route.

### F6. Three skills are explicitly unbenchmarked

`ASKED_SKILLS` in `packages/core/src/index.ts` carries the comment "no clear gain in
benchmarks yet, so only its name loads it" on `work-loss-breaker`, `maintainer-eye` and
`app-dissector`. Either they earn a rule and a fixture, or they should be retired.

### F7. Security declarations are unused

21 skills request `network.read` (deep-researcher, competitor-researcher, lead-finder,
lie-detector, feature-scout, repo-onboarder, pr-tracker, github-manager, the goldfish pair,
video-creator and others), yet no skill declares an `access.network` allowlist and none is
`risk_level: high`. The runtime supports default-deny access (`sanitizeAccess`,
`declaredAccess`); the library does not use it, so the only control on web access is the
permission string itself.

### F8. Four places must be edited per skill, with no generation

Adding or renaming a skill today means editing: the `skill.yaml`, the plugin bridge
`SKILL.md`, the pack `pack.yaml` (or it is not installed by pack), and the routing tables
in `index.ts`, plus `tests/routing.test.mjs`. The bridges duplicate descriptions by hand,
so they drift.

### F9. Version numbers do not mean anything

35 skills are 0.1.0 while in daily use; frontend-engineer is 0.4.0, backend-engineer
0.2.0, design-director 0.2.5. There is no changelog and no rule tying a version bump to a
behaviour change, so a benchmark cannot say which revision it measured.

## 3. External research: what the strongest public skills do

| Source | Pattern worth copying |
|---|---|
| Anthropic, *Skill authoring best practices* | Third-person description stating what + when; body under 500 lines; references one level deep; evaluation-first development; template output for strict formats; "state the goal, not every step" |
| Anthropic, *skill-creator* | 20 trigger queries (should/should-not), description tuning, blind A/B comparison with a comparator agent, parallel eval agents in clean contexts |
| Anthropic, *Equipping agents with Agent Skills* | Metadata preloaded, body on demand, scripts executed without loading; skills encode procedures, not general knowledge the model already has |
| Claude Code blog, *How we use skills* | Put detail in `references/`, templates in `assets/`; avoid railroading the model with six enumerated shell commands |
| Anthropic, *How we built our multi-agent research system* | Orchestrator-worker; parallel subagents per aspect; token use explains ~80% of performance variance; multi-agent used ~15x the tokens of chat |
| Anthropic Cookbook, *plan big, execute small* | Frontier model plans and synthesizes with no tools; cheap workers do the token-heavy reading and return distilled findings |
| Anthropic, *When to fold subagents into the main loop* | A single agent with skills often beats subagent sprawl; use subagents for parallel work, context isolation, and independent verification |
| obra/superpowers (§`writing-skills`) | Writing a skill is TDD: run baseline without it, watch the agent fail, write the minimal text, re-run, close loopholes |
| obra/superpowers (§`systematic-debugging`) | Explicit "Iron Law" and phase gates — a hard rule the model cannot rationalize past |
| obra/superpowers (§`dispatching-parallel-agents`, `verification-before-completion`) | Parallel dispatch contract; proof before claiming done |
| anthropics/skills (§`frontend-design`, `webapp-testing`) | Named anti-default heuristics for visual work; browser-driven verification of UI |

Implications for this repo:

1. Each skill needs a **single non-negotiable output contract** (artifact + schema), not
   a closing sentence.
2. Deep research needs **two levels**: a lead skill and an explicit fan-out skill with a
   worker brief and a return format — because multi-agent quality comes from parallel
   scoped reading, and cost comes from the same place (15x). Both must be stated.
3. Frontend work needs **separation of concerns** (build vs design system vs performance vs
   accessibility vs testing) because one 1,300-word skill cannot enforce five different
   evidence standards.
4. Trigger quality should be **tested**, not assumed: 5 should-trigger and 5 should-not
   queries per skill, plus look-alike prompts against neighbouring skills.

## 4. Proposed suite: 5 frontend, 5 backend, 5 research

Naming keeps existing IDs where the boundary survives, so routing and user habits do not
break. "Absorbs" means the content moves here and is deleted from the source skill.

### 4.1 Frontend (5)

| # | Skill ID | Status | Owns | Absorbs / source |
|---|---|---|---|---|
| 1 | `frontend-engineer` | Rewrite → 0.5.0 | Feature implementation in Next.js/React: rendering choice per route, data fetching, state placement, loading/empty/error states, component composition | Keeps its routing; hands perf to #3, a11y to #4, tokens to #2, copy to seo-geo-aeo |
| 2 | `frontend-design-system` | **New** | Design tokens (color/type/space/radius/motion), theming and dark mode, component variants and states, DESIGN.md, drift check against the code | design-director's design-system + DESIGN.md sections |
| 3 | `frontend-performance` | **New** | Measure field data first, then fix LCP/INP/CLS; bundle budgets; image/font/script strategy; per-route JS budget; before/after table | frontend-engineer "Performance mode" |
| 4 | `accessibility-auditor` | **New** | WCAG 2.2 AA audit with per-criterion evidence (pass/fail/N-A + how checked), keyboard and screen-reader flows, forms and error linkage, motion and contrast | frontend-engineer "Accessibility" section |
| 5 | `frontend-testing` | **New** | Playwright/RTL/Vitest strategy: what to test at which level, a11y assertions, visual regression, flake control, proof-of-behaviour artifact | New; prior art `anthropics/skills` `webapp-testing` |

Adjacent, unchanged: `design-director` (landing-page/UX judgment), `motion-3d`,
`seo-geo-aeo`.

### 4.2 Backend (5)

| # | Skill ID | Status | Owns | Absorbs / source |
|---|---|---|---|---|
| 1 | `backend-engineer` | Rewrite → 0.3.0 | Request/service core: validation at the boundary, transactions, idempotency, ordering, pagination, error model, failure table with a test per row | Keeps ID and routing |
| 2 | `backend-auth-security` | **New** | Authn/authz, sessions and tokens, object-level ownership, multi-tenancy isolation, secret handling, webhook signatures, rate limits, CSRF | auth/security bullets of backend-engineer; defensive half of api-breaker |
| 3 | `api-contract-designer` | **New** | Contract-first API design: schema (OpenAPI/tRPC/GraphQL), versioning, error shape, pagination, idempotency keys, compatibility/breaking-change gate, generated types | API-design fragments of backend-engineer |
| 4 | `database-guardian` | Upgrade → 0.3.0 | Schema design, indexes with query plans, safe migrations on live data, risk card per change, rollback and data-integrity evidence | Keeps ID; adds evidence table |
| 5 | `backend-reliability` | **New** | Queues/jobs/cron, retries and backoff, outbox, webhooks in and out, observability (logs/metrics/traces), SLOs, incident evidence ledger, regression test after a fix | incident-debugger (ledger, regression, alert) + backend-optimizer (measure-first, capacity) |

Kept outside the five, in the security pack: `api-breaker` (offensive testing, proven
flaws only). Retired after absorption: `incident-debugger`, `backend-optimizer` — both
remain reachable by name only if the packs keep them; recommendation is to remove them
from `fullstack` and delete their manifests once #5 lands, and update `SPECIALISTS` in
`index.ts`.

### 4.3 Deep research (5)

| # | Skill ID | Status | Owns | Absorbs / source |
|---|---|---|---|---|
| 1 | `deep-researcher` | Rewrite → 0.2.0 | Lead skill: premise check, question decomposition, source policy, claim ledger, counter-evidence, QUICK/DEEP modes, file output | Existing deep-researcher |
| 2 | `multi-agent-research` | **New** | Agent fan-out: split into 3–7 independent subquestions, one scoped worker brief each (question, allowed sources, return format), parallel dispatch, dedupe and merge, cost guardrails, NOT-RUN handling | New; pattern from Anthropic multi-agent research + superpowers `dispatching-parallel-agents` |
| 3 | `source-auditor` | **New** | Source credibility and provenance: primary vs secondary, original-data trace, funding/bias, freshness, circular sourcing, conflicting sources, GRADE-style confidence per finding | New; pulls the "several sites, one origin" rule out of deep-researcher |
| 4 | `lie-detector` | Upgrade → 0.2.0 | Claim audit: atomic claims, verdicts (SUPPORTED / CONTRADICTED / UNSUPPORTED / UNVERIFIABLE), failure-mode naming, lie-vs-mistake distinction, independent verifier pass, machine-readable table | Keeps ID and vocabulary; adds verifier agents and batch mode |
| 5 | `research-synthesizer` | **New** | Decision output: answer-first memo, competing hypotheses, weighted evidence, dissent, what would change the answer, gaps and next checks — plus a systematic-review mode (screen → include/exclude → extract → synthesize) | New; gives the "strong output" the current set lacks |

Kept, unchanged: `competitor-researcher`, `lead-finder`, `shark-tank`,
`goldfish-brainstorm`, `goldfish-review`, `claim-keeper`.

### 4.4 What gets removed

Nothing is deleted by this report. The removal list, once approved:

1. `incident-debugger`, `backend-optimizer` — absorbed by `backend-reliability`.
2. `work-loss-breaker`, `maintainer-eye`, `app-dissector` — **decided: keep, name-only.**
   They are not unbenchmarked after all: `benchmarks/skill-levels/asked-tasks.mjs` has a
   strict fixture for each, and both arms scored 100% (`asked/REPORT.md`), so the fixtures
   sit at ceiling and cannot show a gain. That is absence of measured benefit, not evidence
   of harm, and each covers a job no other skill covers (pre-submit diff review, per-mapping
   memory dissection, trim/sleep work-loss testing). Retiring them on a ceiling effect would
   remove unique coverage; they cost nothing unnamed, and `tests/routing.test.mjs` now
   enforces that they never load unless named. Revisit only with a harder fixture that shows
   the guidance changes an outcome.
3. Duplicated sections inside `frontend-engineer` and `design-director` once #2–#5 exist.

## 5. Shared skill contract (applies to all 15)

Every rewritten or new skill must ship all of these, or it does not land:

1. **Description** — third person, ≤1,024 chars: what it does, when to use it, and the
   neighbouring skill it is *not*.
2. **Activation** — 8–20 discriminating triggers plus at least one `negative_triggers`
   entry for the nearest look-alike.
3. **Card** — ≤60 words, imperative, one measurable action, used for ordinary tasks.
4. **Body order** — ROLE → REQUIRED OUTPUT (artifact and exact schema) → WORKFLOW
   (numbered, goal-and-constraint style) → BANS / FAILURE MODES → SELF-CHECK → DONE
   (evidence, checks skipped, what was not verified).
5. **Checks array** — names that mirror the output sections, so a grader can score them.
6. **Access** — explicit `access.network` hosts where the skill reads the web; honest
   `risk_level`. Network-reading skills without an allowlist are rejected.
7. **References** — if the body would exceed ~500 lines, split into `references/*.md`
   linked one level deep from the body.
8. **Evaluation** — 5 should-trigger and 5 should-not-trigger prompts (including
   look-alikes from neighbouring skills) plus one gold output that passes the checks.

## 6. Integration work required per skill

| Place | Change |
|---|---|
| `packages/core/skills/<id>/skill.yaml` | The manifest |
| `plugins/aiskill/skills/<id>/SKILL.md` | Bridge; generate from the manifest instead of hand-writing |
| `packages/core/packs/fullstack|research/pack.yaml` | Membership |
| `packages/core/src/index.ts` | `capabilityRoutes`, `ASKED_SKILLS` row, `SPECIALISTS` where the skill outranks a generalist |
| `tests/routing.test.mjs` | Positive + look-alike routing cases |
| `benchmarks/` | Gold task per skill, before/after with 3 reps |

Recommended first refactor: a small generator script that writes the plugin bridges from
the manifests, so 15 new skills do not become 15 more hand-copied descriptions.

## 7. How we will know it got stronger

Measure before and after, 3 repetitions, report pass rate with intervals:

1. **Routing**: 5 should-trigger + 5 should-not per skill; report false positives on
   look-alike prompts. Current baseline: keyword routing precision 0.56.
2. **Output quality**: one gold task per skill, graded on the contract's required artifact
   (ledger present? per-criterion a11y evidence? contract diff? worker briefs?).
3. **Context cost**: tokens for a card-level task and a full task per skill.
4. **Research depth**: a 5-source question must produce a ledger with opened pages and at
   least one counter-evidence row; a fan-out task must show parallel worker briefs.

Do not claim a gain from token counts alone; the repo's own research notes that token
reduction is not cost reduction.

## 8. Phased plan

- **Phase 1 (research core)**: rewrite `deep-researcher`, upgrade `lie-detector`, add
  `multi-agent-research`, `source-auditor`, `research-synthesizer`. Highest gap, clearest
  output contracts, no routing conflict.
  **Done**: five manifests shipped (44 → 47 skills), bridges added, research pack at
  0.3.0, intent rows wired in `packages/core/src/index.ts`, `tests/routing.test.mjs`
  covers one positive and one look-alike task per skill, smoke test updated to the new
  registry list. Deviations from the contract: built-in manifests carry no `access`
  block (a general web-research skill cannot declare a fixed host allowlist, and
  access is only enforced for installed packages), so the web rules live in each
  body instead. Not yet measured: no benchmark pass has been run on the new skills.
- **Phase 2 (backend)**: rewrite `backend-engineer`, add `backend-auth-security`,
  `api-contract-designer`, `backend-reliability`; upgrade `database-guardian`; absorb and
  retire `incident-debugger` / `backend-optimizer`.
  **Done**: `backend-engineer` 0.3.0 (failure table, error table, per-row test results),
  `backend-auth-security` and `api-contract-designer` new, `database-guardian` 0.3.0
  (risk card, evidence table, expand-and-contract), `backend-reliability` new and now
  routes on queue/incident/latency words instead of waiting to be named. Both retired
  skills deleted from `packages/core/skills` and the bridge tree; `fullstack` 0.2.0 and
  `security` 0.2.0 updated. `SPECIALISTS` is now `api-breaker`, `backend-reliability`,
  `database-guardian`. Two new `analyzeTask` capabilities were added (`api-contract`,
  `background-jobs`) plus a `security-review` route to the new auth skill; the existing
  `authentication` route deliberately still points at `backend-engineer` so the measured
  login routing does not move. Routing corpus after the change: 21 labelled tasks,
  precision 1, recall 1, 0 wrong picks (`node benchmarks/micro.mjs`). Not yet measured:
  output quality of the five backend skills on real tasks.
- **Phase 3 (frontend)**: split `frontend-engineer` into five, moving sections rather than
  rewriting them; then trim `design-director` to UX/landing judgment.
  **Done**: `frontend-engineer` 0.5.0 is the feature core (rendering per route, data and
  cache, state placement, loading/empty/error, server validation, hand-offs) and no longer
  carries tokens, speed, a11y or test rules; `frontend-design-system`, `frontend-performance`,
  `accessibility-auditor` and `frontend-testing` are new. Fullstack pack 0.3.0 and bridges
  updated. Four `analyzeTask` capabilities were added (`accessibility`, `frontend-performance`,
  `design-system`, `frontend-testing`); `accessibility-auditor` now ranks first in
  `SPECIALISTS` so an a11y request beats design and feature skills on a tie; `typography` was
  removed from the `design` capability so type scales route to the design system instead of
  `design-director`. Routing corpus extended to 25 labels including one per new skill.
  Deliberately **not** done: trimming `design-director` itself (still 1,406 words, measured
  and unchanged), because its rewrite is a separate judgement call, not part of the five.
- **Phase 4**: bridge generator, pack updates, routing rows, routing tests, benchmark
  fixtures, and the retire/fund decision on the three unbenchmarked skills.
  **Done**: `packages/core/scripts/generate-skill-bridges.mjs` renders every
  `plugins/aiskill/skills/<id>/SKILL.md` from its manifest, with `pnpm skills:bridges` to
  write and `pnpm skills:bridges:check` to fail on drift; `tests/bridges.test.mjs` runs the
  check so a manifest edit without regeneration breaks the suite. The three name-only skills
  are kept with a recorded reason (see 4.4) and a routing test proves they stay unnamed-only.
  **Benchmark**: `benchmarks/skill-levels/asked-tasks-library.mjs` adds the 25 fixtures the
  library was missing (one planted problem per skill), `asked-tasks-all.mjs` merges them with
  the base and hard sets, and `asked-run.mjs` gained `--set=all`, `--agent=devin` and a real
  isolation fix (the opencode arm previously kept the host `HOME`, so its `aiskills` MCP leaked
  into the bare arm). Full run `benchmarks/results/library-devin/REPORT.md`: 208 runs over all
  52 skills, 2 per arm, `swe-2-flash-medium` on the Devin Free CLI (Devin's DeepSeek models
  need Pro; opencode's free DeepSeek quota was exhausted). Mean checks passed 67.5% bare →
  85.7% with guidance; 32 skills improve by 10 points or more, 16 show no clear difference,
  4 get worse. Time per run rises 34s → 102s. The worse four are explained but not excused:
  `lead-finder` searched the web and invented companies instead of reading the fixture CSV,
  `agent-memory-auditor` inspected the real machine instead of the provided snapshot,
  `multi-agent-research` spent a run narrating its split, and `style-learner` fails in both
  arms on its fake-`gh` sample, so its -10 is noise. Caveat: the 25 checks were written from
  each skill's own contract, so they favour skills that ask for steps the prompt did not.

Each phase ends with manifest validation (`aiskills skills list` / test suite), routing
tests, and one benchmark pass with the actual numbers recorded.
