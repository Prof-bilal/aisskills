# Aiskills vs REA — v3 benchmark, artifact form (Phase 1)

Date: 2026-12-14 · Host: Ryzen 5 7430U, 7.2 GiB RAM, Linux 7.2.15 (Omarchy/Wayland)
Targets: Turnstone 0.92.4, T3 Code 0.1.16, Claude Desktop 18.19841.1 (ASAR, hashes frozen)
Ground truth: 40 facts/app across 16 categories (max 80) + 6 flow chains (max 30).

## Verdict

**Aiskills wins this form by a wide margin on coverage, evidence rate, speed, and cost per
answer. REA wins on structured, machine-checkable evidence and on semantic depth where it
parses — but on bundled Electron apps it parses too little to compete.**

| | Aiskills | REA |
|---|---|---|
| Coverage (of 240) | **203 (84.6%)** | 17 (7.1%) |
| Facts surfaced (of 120) | **106** | 14 |
| Flow chains (of 90) | **47** | 5 |
| Evidence rate | **81%** | 2.5% |
| Tool wall time (3 apps) | **6.7 s** | 180.4 s |
| Agent-facing context | **8.1k tokens** | 13.0k tokens |
| Evidence on disk | **14.9 MB** | 157.8 MB |
| Cost per coverage point | **40 tokens** | 759 tokens |

Aiskills is ~19× cheaper per answered fact and ~27× faster **on tool compute** (not end-to-end;
see §6), with ~12× the coverage. That is the headline. It is also not the whole story: REA's
small score is made of *verified* facts with evidence IDs, while some Aiskills points are
region/string-level support, not proof.

The whole-tree REA run has now finished: **805 files, 8m48s, 139 MB evidence, and still zero
IPC channels, zero windows, zero bridge APIs.** It scored *lower* than the 4-file run. Giving
REA every file did not fix the bundle problem — it made the answer worse per minute. That is
a capability result, not a measurement artifact.

---

## 1. What actually ran

| App | Form | Aiskills | REA |
|---|---|---|---|
| Turnstone | shipped ASAR | `re map` + report (fresh v3 map) | `analyze-javascript-application` (4 entry files, complete semantics) + `audit-release-exposure` |
| Turnstone | shipped ASAR, **whole tree** | — | all 805 files, default budgets, `--detail summary` (run separately as the fairness check) |
| T3 Code | shipped ASAR | `re map` + report (report reused from v2; same hash) | same, 4 entry files |
| Claude Desktop | shipped ASAR | `re map` + report (report reused from v2; same hash) | same, 3 entry files |

Scoring: `score.py` keyword rubric against the frozen ground truth; 2 = correct with a
path/line/count pointer, 1 = correct but weak pointer, 0 = absent. REA's facts were scored
from its own structured output (counts > 0, named samples), not from boilerplate.

### Not run (N/A register — no silent skips)

| Family | Status | Reason |
|---|---|---|
| Installed-tree form | **N/A this phase** | Next phase; needs resources/ + native binaries captured for both arms |
| Runtime form | **N/A this phase** | Apps require interactive sign-in; launching writes user state and makes network calls. Not done unattended |
| Ghidra / IDA / Hopper / JEB / rizin / radare2 | **N/A (missing)** | None installed; native decompile/symbolize families unavailable to *both* arms |
| Frida / ADB dynamic instrumentation | **N/A (missing)** | Not installed |
| .NET managed inspection | **N/A (not applicable)** | No managed assemblies in these targets |
| APK analysis | **N/A (not applicable)** | No APK targets |
| Web-bundle capture | **N/A (no remote target)** | Apps are local; no served bundle selected |
| REA MCP `analyze_javascript_application` | **failed** | Interrupted twice in-session; CLI used instead (same engine, same inputs) |
| Aiskills MCP gateway | **failed** | `better-sqlite3` ABI mismatch under default Node 24; CLI + skill loader used under Node 26 |
| Repeats | **none** | Single run per cell; variance unknown (disclosed caveat) |

---

## 2. Results per app

### Turnstone 0.92.4
- Aiskills **74/80**, flow **18/30**, evidence **87.5%**, 39/40 facts mentioned.
- REA **6/80**, flow **2/30**, evidence **2.5%**.
- REA found: 8 IPC operations / 6 literal channels / 2 contextBridge APIs / 23 exposed
  members, source maps exposed, credential markers. It found 0 browser windows, 0 preload
  entrypoints, 0 utility processes, 0 native addons — despite Turnstone using utilityProcess
  and a large preload bridge.
- Aiskills missed only `flow.e2e` as a scorable line and scored 1 (not 2) on four facts where
  the channel list is correct but the pointer is implicit.

### T3 Code 0.1.16
- Aiskills **69/80**, flow **15/30**, evidence **85%**, 35/40 facts.
- REA **5/80**, flow **1/30**, evidence **2.5%**.
- REA reported **0 IPC channels, 0 contextBridge APIs, 0 preload entrypoints** on a 6.6 MB
  webpack bundle. This is the bundle-hostility finding in one line.
- Aiskills gaps: no bridge, no updater trust statement, data-store pointer weak. Note the
  v3 map *did* contain `apps/desktop/dist-electron/preload.cjs` and `nodeIntegration`
  (`main.cjs:56287`) in `ipc.jsonl`/`sandbox.jsonl`; the report summary skipped them. That
  is a surfacing gap, not a discovery gap.

### Claude Desktop 18.19841.1
- Aiskills **60/80**, flow **14/30**, evidence **70%**, 32/40 facts.
- REA **6/80**, flow **2/30**, evidence **2.5%**.
- REA found 22 literal IPC channels and 6 contextBridge APIs (its best result), but 0
  handlers, 0 windows, 0 utility processes.
- Aiskills gaps: no bridge, no handler pairing, no OAuth path, no updater trust, no FS
  sandbox statement; data stores explicitly NOT_CHECKED (correctly declared). The v3 map
  had `preload` and `nodeIntegration` in its slices and clean channel literals in
  `ipc.jsonl` (e.g. `artifact-app:drag-regions`) — the report leaned on the noisy 4,732
  raw-hit count instead. Surfacing gap again.

### Flow chains (0–5 each)

| Chain | Turnstone A / REA | T3 A / REA | Claude A / REA |
|---|---|---|---|
| F1 boot: entry → window/preload → renderer | 3 / 1 | 2 / 1 | 2 / 1 |
| F2 IPC: renderer → channel → handler → effect | 3 / 1 | 2 / 0 | 2 / 1 |
| F3 auth: sign-in → token → storage → refresh | 3 / 0 | 3 / 0 | 2 / 0 |
| F4 agent: task → SDK spawn → tool → result | 3 / 0 | 3 / 0 | 3 / 0 |
| F5 secret: request → broker → OS → use | 3 / 0 | 2 / 0 | 2 / 0 |
| F6 update: check → download → verify → install | 3 / 0 | 3 / 0 | 3 / 0 |

Neither arm reaches 4–5. Aiskills can name every node of a chain from static evidence but
cannot prove reachability. REA can prove individual edges where it parsed but almost never
has the whole chain.

---

## 3. Where Aiskills wins

1. **Breadth per second.** 409–1,918 files mapped in 1.6–2.6 s. It surfaces auth, secrets,
   updater, network, native deps, and sandbox in a single pass; REA needs one question per
   family and still misses most.
2. **Bundle resilience.** Minified webpack/vite output does not stop it: it found 439
   Turnstone channels, Clerk/passkey auth in T3, and MCP/computer-use in Claude. REA found
   0 IPC in T3.
3. **Agent-facing efficiency.** ~2.7k-token map vs REA's 3.2–5k summary *plus* 48–58 MB of
   evidence an agent cannot read. Cost per coverage point: 40 vs 759 tokens.
4. **Thematic synthesis.** It answers "how does auth work", "where do secrets live", "what
   is the update trust model" as a narrative with file/line pointers. REA returns facts an
   agent must assemble itself.
5. **Honest unknowns.** Every report carries explicit NOT_CHECKED categories (call flow,
   runtime, decompilation) instead of implying completeness.

## 4. Where Aiskills is weak (concrete, ranked)

1. **`map.md` buries the surface.** The slices know the entry points — T3 has
   `preload.cjs`, `mac-permission-preload.cjs` and `nodeIntegration` (`main.cjs:56287`);
   Claude has `sandbox`/`contextIsolation` (`aboutWindow.js:2/5/7`) — but `map.md` is just
   coverage, file types, and a flat findings list. The reporting agent skimmed it and lost
   facts the tool had already found. Fix: generate a "surface" block at the top of map.md
   with entrypoints, trust-boundary hits, and top IPC namespaces; make the skill require
   reading the heads of `ipc.jsonl` and `sandbox.jsonl`.
2. **No semantic call/data flow.** F2/F3 cap at 3/5: channels and bridges are named, but
   "renderer call → handler → effect" is unproven. Root cause: the map is regex/region
   based (`packages/core/src/re-map.ts`). Fix: extract `ipcMain.handle/on` registrations
   with file+line and pair them to `ipcRenderer.invoke/send` by channel literal.
3. **`contextBridge`/bridge API is not surfaced.** Zero `contextBridge` hits across all
   three v3 maps (`window.crow` likewise absent); Turnstone's bridge only appeared because
   the report read the preload file manually. Fix: add `contextBridge.exposeInMainWorld`
   and `window.<ns>` detection to the map.
4. **`modules` check is rolldown-specific.** NOT_FOUND on both T3 and Claude (FOUND on
   Turnstone). Fix: detect webpack (`__webpack_require__`), esbuild, and vite wrappers.
5. **IPC counts are noisy, and the noise is what the report quotes.** 2,831 (Turnstone)
   and 4,732 (Claude) raw hits include CSS/URN strings, while `ipc.jsonl` holds clean
   literals like `artifact-app:drag-regions`. Fix: report deduped namespaces by default and
   keep the raw count as a footnote.
6. **Updater trust is not classified.** The updater slice has `electron-updater` and
   `autoUpdater` but zero `signature`/`sha512`/`verify` hits on T3 and Claude. Fix: emit
   `trust: signed|sha512-only|none` per platform; scan for `verifySignature`/Authenticode.
7. **Runtime is blind.** No dynamic verification of any chain. Fix: `runtime-observer` with
   Electron remote-debugging/CDP and a scoped launch profile.
8. **Auth refresh/flow not traced.** F3 is 2–3/5. Fix: follow token storage → refresh call
   → expiry handling in the auth chunk.
9. **Data stores weak on Claude.** Not mapped. Fix: scan sqlite/leveldb/localStorage paths
   under `app.getPath('userData')` patterns.
10. **MCP gateway unusable under default Node 24.** ABI mismatch breaks `use_skills`. This
    is a packaging bug that will hit users, not just the benchmark. Fix: ship an
    ABI-portable prebuilt binding or rebuild on install.

## 4b. Gap accounting — how much of the miss is cheap

Of the 37 coverage points Aiskills left on the table, I checked each miss against the raw
map slices. The split matters more than the total:

| Bucket | Points | Meaning |
|---|---|---|
| Fact already in the map, report missed it | **9** | presentation/surfacing |
| Fact in the report but scored 1 (weak pointer) | **8** | pointer discipline |
| Fact genuinely not in the map | **20** | capability |

Verified surfacing misses (map had the evidence, the report didn't use it):

- T3 `preload.cjs` in `files.jsonl`; `nodeIntegration` at `main.cjs:56287` in `sandbox.jsonl`.
- Claude `nodeIntegration` in `sandbox.jsonl`; `oauth:` endpoints/channels; `mcp:worker-message`.

Real capability gaps:

- `contextBridge`/bridge API: **zero hits in all three maps** (5 pts).
- `ipcMain` handler pairing: absent from the map (Claude 2 pts, and it caps F2 everywhere).
- Updater trust classification: `signature`/`sha512` never attributed to the updater
  (T3 + Claude, 4 pts).
- Claude preload/renderer entry and `sb.fs` absence reasoning (6 pts).
- `modules` check rolldown-only → NOT_FOUND on T3/Claude.

Estimated ceiling if the cheap work lands (not re-run, arithmetic from the rubric):

| Step | Work | Coverage | Flow |
|---|---|---|---|
| Today | — | 203/240 (85%) | 47/90 (52%) |
| Surface block + read `ipc`/`sandbox` slices | small | 212 (88%) | 47 |
| `contextBridge` detection | small | 217 (90%) | 47 |
| Updater trust classification | small | 221 (92%) | 47 |
| Claude entry + handler discovery | medium | 227 (95%) | 47 |
| Semantic IPC pairing | large | 229 (95%) | ~53 (59%) |
| Runtime form (CDP/IPC capture) | large | ~232 (97%) | ~80 (89%) |

So: **roughly half the remaining coverage gap is presentation, not analysis**, and the flow
gap is almost entirely the two hard capabilities (static pairing, runtime proof). That is
the honest "how much to improve" answer.

## 5. Where REA wins / where it is weak

**Wins**
- Structured, machine-checkable facts: contextBridge API counts, exposed members, literal
  channel pairing, utility-process and native-addon resolution when sources are selected.
- Evidence integrity: evidence IDs, digests, coverage controls, explicit unknown counts.
- Release-exposure audit: source-map exposure and credential markers are exactly the kind
  of fact Aiskills reports only as keyword hits.
- Semantic precision where it parses: it distinguishes literal vs dynamic channels and
  refuses to pair ambiguous transmissions.

**Weak**
- Bundle-hostile: T3 0 IPC, Turnstone 6 literal channels vs 439 real, 0 windows/preloads/
  utility processes on all three.
- Slow: 41–78 s for 2–4 files, **528 s for the whole tree** — and the whole-tree run still
  produced 0 IPC channels, 0 windows, 0 bridge APIs, scoring 4/80.
- Evidence is enormous: 48–58 MB per app; an agent cannot consume it without another
  selection step.
- No synthesis: no auth/secrets/updater narrative; coverage depends on the operator asking
  the right question.
- Provider families missing here (Ghidra/IDA/Hopper/Frida/ADB), so native and dynamic
  depth is N/A, not demonstrated.
- Reliability: the MCP analyze call was interrupted twice on this host.

## 6. Fairness and limits (read before quoting numbers)

- **Single run per cell.** No variance estimate. Treat differences under ~10 points as noise.
- **The speed ratio is not like-for-like.** `re map` is a single-pass regex scan with an
  8 MB per-file cap (`MAX_TEXT_BYTES`, `packages/core/src/re-map.ts:9`); Turnstone's 45 MB
  renderer bundle is only partially read ("1 oversized text file"). REA parses ASTs and
  builds a semantic graph. Aiskills is fast because it is shallow, and its own map prints
  `call-flow`, `data-flow`, and `runtime-behavior` as NOT_CHECKED.
- **Tool time excludes agent time.** The 1.6–2.6 s is the map command only. Reading the map
  and writing the 16-section report took an agent minutes in v2 and is not in this table.
  End-to-end wall clock was not measured.
- **Aiskills reports for T3/Claude are reused from v2** (same tool build, same target
  hash); the v3 maps were regenerated fresh and matched. This saves nothing for REA and
  nothing for the score, but it is not a from-scratch agent run.
- **REA was given 3–4 entry files**, not the whole tree (operator choice inherited from
  v2). That threat is now closed for Turnstone: the whole-tree run (805 files, 528 s, 139 MB)
  parsed 627 sources and still returned zero Electron boundary facts, because preload
  discovery was blocked on `out/main/index.js`, `out/core-process.js`, and the renderer
  bundle by an alias-state cap (524,288 states). REA itself reports those facts as *unknown,
  not absent*. The 4-file run scored 6/80; the whole-tree run scored 4/80. Full-tree numbers
  for T3 and Claude were not run.
- **The rubric is keyword-based** (one scorer, not two). It requires the expected token and
  a pointer; it cannot detect a confidently wrong claim that uses the right words. Wrong-
  claim penalty was therefore not applied — no fabricated claims were observed in the
  Aiskills reports, and REA makes almost no claims at all.
- **Tokens are estimates** (bytes/4) of agent-facing output, not billed tokens. Aiskills
  reports were written by an agent in v2; that writing cost is not in these numbers.
- **Native providers absent** for both arms; native coverage is N/A, not a win for either.

## 7. Cost per answered fact

| App | Aiskills tokens/pt | REA tokens/pt | Aiskills s/pt | REA s/pt |
|---|---|---|---|---|
| Turnstone | 37 | 809 | 0.022 | 13.0 |
| T3 Code | 39 | 641 | 0.038 | 12.3 |
| Claude | 45 | 826 | 0.041 | 6.8 |

## 8. Next phase (in order)

1. ~~Finish the Turnstone full-tree REA run~~ **done** — it scored 4/80 with zero Electron
   boundary facts; see §6. Repeat it for T3 and Claude only if the selected-source numbers
   are challenged.
2. Installed-tree form for all three apps, both arms.
3. Runtime form behind an isolated profile: CDP/IPC capture for Turnstone and Claude,
   backend-process capture for T3.
4. Add the two highest-value Aiskills fixes before the next benchmark: a surface block in
   `map.md` (entrypoints, trust boundary, IPC namespaces) and `contextBridge` detection.
   Re-run Turnstone + T3 to measure the delta.
5. Two independent scorers on a 20-fact sample to calibrate the rubric.

## Artifacts

- `results.csv` — per-app scores, tool time, tokens, evidence bytes
- `ground-truth/<app>.json` — 40 frozen facts per app
- `score.py` — the rubric and scorer; needs the raw run artifacts in `runs/` (not shipped)
- `card-overview.png`, `card-where-wins.png` — the two charts used with the write-up

Raw transcripts, maps, REA summaries and the 158 MB of evidence bundles stay on
the analysis host. The report records the exact commands needed to reproduce
them.
