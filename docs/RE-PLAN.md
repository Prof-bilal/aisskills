# Reverse Engineering (REA-style) — implementation plan

> **Status (2026-12-13): Phases 1–4 implemented.** `aiskills re` workspace CLI + typed
> evidence feeding `aiskills verify`; 9 skills in the `reverse` pack (binary-triage,
> native-static, dotnet-inspector, js-electron-inspector, apk-analyzer, firmware-extractor,
> runtime-observer, web-capture, binary-diff); 13 tool manifests; per-target routing
> capabilities; fixtures + benchmark tasks for all of them. Benchmark smoke
> (`benchmarks/results/phase2-smart`, `phase4-smoke`): skills net-positive — biggest wins
> js-electron-inspector (+5), apk-analyzer (+1), firmware-extractor (+1), binary-diff (+1);
> parity on native-static, runtime-observer, web-capture. Remaining: `aiskills-re` MCP
> server decision deferred per plan (needs data).

Goal: a first-party reverse-engineering capability inside aisskills that is stronger than
REA (`morluto/rea`) on the axes that matter — typed evidence, guard/sandbox integration,
routing, and benchmarks — without rebuilding 260 MCP tools we don't need.

## What already exists (Phase 0, done)

- `packages/core/skills/binary-triage/skill.yaml` — static-only triage skill
- `packages/core/packs/reverse/pack.yaml` — the `reverse` pack
- `packages/core/tools/{r2,objdump,jadx,apktool,binwalk,gdb}/tool.yaml` — tool manifests
- `reverse-engineering` capability → `binary-triage` route in `index.ts`
- Routing corpus entry + fixture (`benchmarks/fixtures/triage-sample.bin`, a real stripped ELF)

## Architecture facts that shape the plan

- `tool.yaml` is **declarative only**: id, name, category, capabilities, risk_level, command.
  `ToolRegistry` probes `which <command>`; `recommendTools` maps capabilities → tools;
  `aiskills recommend` exposes it. There is no RE executor — agents run the CLIs through
  their own shell under guard/warden policy.
- The differentiator vs REA is therefore **workflow + evidence + safety**, not tool count.
  REA returns `evidence_id`s; we return typed claims that feed `aiskills verify`.

## Phase 1 — RE workspace + evidence contract

1. Workdir convention: `.ai/re/<sample-hash>/` (gitignored) holding `notes.md`,
   `evidence.jsonl`, and `manifest.json` (sample sha256, size, triage result).
2. **Evidence record schema** (new, small):
   `{ id, claim, confidence: VERIFIED|SUPPORTED|LIKELY|UNVERIFIED|CONTRADICTED, method, tool, output_ref, limitations[] }`
   Reuse the existing claims vocabulary; each record cites the command + output location.
3. Hash the sample before and after every tool run; a changed hash is a finding, not a footnote.
4. Upgrade `binary-triage` to emit evidence records and an explicit "open unknowns" list.
5. Wire evidence into `aiskills verify` so RE findings are verifiable claims, not prose.

Exit: triage a sample end-to-end; `aiskills verify` can check a record against stored output.

## Phase 2 — Static analysis with provider fallback

1. New skills in the `reverse` pack, one per target class:
   - `native-static` — ELF/PE/Mach-O: disassembly + decompile-ish output
   - `dotnet-inspector` — .NET assemblies (ilspycmd / dnSpy-style, strings, metadata)
   - `js-electron-inspector` — asar extraction, bundled JS source recovery
   - `apk-analyzer` — jadx/apktool manifest, permissions, secrets, endpoints
   - `firmware-extractor` — binwalk/unblob filesystem carving
2. **Provider fallback chain per skill**: probe installed tools in order
   (e.g. native: `r2` → `ghidra-headless` → `objdump`), use the best available, and record
   which provider produced each finding (the `smart_decompile` idea, ours).
3. Keep `tool.yaml` schema v1 — command recipes live in skill instructions, not the manifest.
   Add manifests only for genuinely new CLIs (ilspycmd, asar, unblob, floss, capa).
4. Every finding lands as an evidence record; the report ends with confidence + unknowns.

Exit: each skill has a fixture (tiny generated PE/.NET/ELF/APK/asar sample) and passes
bare-vs-skill benchmark like the rest of the suite.

## Phase 3 — Dynamic observation (opt-in, high risk)

1. `runtime-observer` skill + manifests: `gdb` (exists), `strace`, `ltrace`, `frida`,
   `rr` (record/replay). All `risk_level: high`.
2. Rules: run only inside `.ai/re/` scratch, on a copy of the sample, with network denied
   unless declared; attach/detach recorded; core dumps and traces stored as evidence refs.
3. Guard/warden: these need reviewed policies — either warden allowlist entries or an
   explicit per-run approval recorded in the manifest. No silent host execution.
4. `binary-triage` gains a "dynamic safety" verdict: packed? anti-debug? worth sandboxing?

Exit: a stripped binary can be triaged → statically mapped → dynamically observed with
full evidence chain, all inside the guard model.

## Phase 4 — Web capture/replay + version diffing

1. `web-capture` skill: passive CDP inspection of a page/app → recorded DOM, network,
   storage → replayable fixture under `benchmarks/fixtures/` style (AgentEnv-lite).
2. `binary-diff` skill: compare two sample versions (r2 `-C`, function/symbol diff) —
   the BinDiff use case few tools do well.
3. Optional later: own headless `aiskills-re` MCP server if Phase 2-4 show the CLI-wrap
   approach is the bottleneck. Decide with data, not upfront.

## Cross-cutting requirements

- **Safety stamp**: default read-only; patch/rename/write-db ops need explicit approval;
  authorized-use scope stated in every RE skill (own software, CTF, malware analysis,
  interoperability); no network except declared allowlists.
- **Benchmarks**: one fixture per skill (generate minimal real samples — we already did a
  stripped ELF); routing corpus entries; micro.mjs footprint stays honest.
- **Tests**: smoke id list, routing cases per new capability, `skills:bridges:check`.

## Decisions (confirmed)

1. **Evidence store: both.** `.ai/re/<sample-hash>/evidence.jsonl` is the source of truth;
   `aiskills verify` imports records into its claims store on demand.
2. **Dynamic execution: warden policies.** gdb/frida/strace run through reviewed warden
   allowlists; no agent-shell fallback for `risk_level: high` tools.
3. New tool manifests are added together with the skill that first uses them.

## Open decisions (remaining)

1. Exact warden policy format for RE tools — reuse the existing capability-policy shape
   from `launchPackageCommand`, extended with per-tool argv templates? Confirm during P3.
2. Whether `reverse` pack stays opt-in install or becomes part of a default bundle.

## Fast-map implementation (2026-12-13)

`aiskills re map <sample-path|workspace-dir>` creates a deterministic static
inventory in the existing hash-keyed workspace. It records explicit coverage
states, identifies common target formats, suggests specialist skills, detects
optional providers without installing them, redacts sensitive URL parameters,
and caches unchanged files. `--extracted=<dir>` includes an extracted tree;
`--force` rebuilds all map artifacts. Specialist RE skills consume the map as
an index and retain their deeper-analysis steps. This scanner is syntax-level.
`tests/re-map.test.mjs` covers the coverage states, redaction and cache
behaviour; `benchmarks/results/re-map/latest.md` records local map time, digest
size and per-fixture coverage. An agent-level token/tool-call comparison at
equal coverage is still open.
