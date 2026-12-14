# General reverse-engineering efficiency — "map once, query cheap"

Goal: make analysis of source trees, apps, archives, executables, APKs, firmware
and other artifacts faster without removing deep static, decompilation or
runtime-analysis paths. Use the existing Aiskills skills, CLI and evidence
workspace; providers stay optional.

## The general cost problem

Large targets often repeat the same expensive locating work across questions:

| Activity | Cost |
|---|---|
| Broad inventory searches | Repeated tool calls and duplicate output across questions |
| Large/minified file reads | High context cost before the analyst finds relevant code |
| Format/tool discovery | Time lost probing providers that are absent or irrelevant |
| Deep reads | Valuable, but often started before cheap evidence has narrowed the target |

The pattern: **deterministic extraction → compact, cached artifacts → targeted deep analysis**. The failure mode: re-deriving inventories for every question or mistaking a quick scan for a complete analysis.

## Design: `aiskills re map`

One deterministic command, run once per target, producing a compact evidence
tree the skills then consume. Zero LLM tokens to produce; kilobytes to consume.

```
.ai/re/<sha>/
  map/
    files.jsonl        # path, type hint, size, SHA-256
    modules.jsonl      # JavaScript //#region markers
    ipc.jsonl          # channel-like literals
    endpoints.jsonl    # URL literals with sensitive parameters redacted
    crypto.jsonl       # crypto and credential-storage indicators
    process.jsonl      # process-launch indicators
    sandbox.jsonl      # sandbox and isolation indicators
    updater.jsonl      # updater indicators
    secrets.jsonl      # credential-related identifier names, not values
    deps.jsonl         # package.json direct dependencies
    metadata.jsonl     # bounded ELF/PE/.NET/Mach-O header facts
    signatures.jsonl   # common firmware signatures
    archive.jsonl      # bounded ZIP/ASAR entry names
    providers.jsonl    # optional tools detected on PATH
    coverage.json      # FOUND / NOT_FOUND / NOT_CHECKED / INCONCLUSIVE
    map.md             # compact digest and suggested specialist skills
```

Rows are source-linked observations, not automatic claims about runtime
behavior. Specialists can cite a map artifact as `output_ref` for a literal or
header fact, then record behavior conclusions with suitable confidence and
deeper supporting output.

### Why this is cheap

- One pass hashes files and scans supported text plus bounded binary headers;
  unchanged per-file results are reused.
- Agents read the short digest, then open relevant source windows and
  specialist-tool output rather than dumping complete bundles into context.
- Skills change from "explore the bundle" to "query the map, then targeted-read
  flagged regions". Fallback chains stay for when the map misses something.

## Skill changes (small)

The reverse-engineering skills now run or read the map before broad searches.
They use it to focus their existing provider workflows; decompilation,
code-path tracing and runtime observation remain explicit deeper steps. Map
artifacts can be cited as `output_ref`, but are not automatically promoted to
semantic claims in `verifyClaim`.

## Optional provider policy

Heavy providers stay **optional and detected**, not installed:

- `re map` also emits `providers.jsonl` — which tools exist on PATH
  (r2, ghidra, jadx, apktool, frida, ilspycmd, asar…). Skills route to them
  only when present; otherwise the map + fallback tools carry the analysis.
- Decompiler-grade questions still route to specialist skills and available
  decompiler providers when required.

## What this does NOT do

- No AST/call/data-flow graphs, full decompilation, extraction of every archive
  format or runtime instrumentation is built in. Specialist skills and optional
  providers handle those questions; coverage marks them `NOT_CHECKED`.
- Header, archive and string scans are locators. They do not establish that a
  capability is reachable, used, safe or malicious.

## Implementation sketch

- `packages/core/src/re-map.ts` — deterministic source-pattern and bounded
  header/archive scanners. Pure Node, no external dependencies.
- `aiskills re map <workspace>` CLI verb next to init/hash/record.
- Scanners emit JSONL rows and `coverage.json`; the final pass writes `map.md`.
- RE specialist instructions read the map first, then use deeper tools as needed.
- Benchmark: re-run the 8 RE fixtures with map-first vs current skills —
  metric = tool calls + tokens to reach the same evidence coverage.

## Implementation status

The first implementation is available as `aiskills re map <sample-path|workspace-dir>` with
optional `--extracted=<dir>` and `--force`. It writes a file inventory, pattern
indexes, provider availability, `map.md`, and `coverage.json` under the
hash-keyed workspace. Unchanged inputs reuse the saved map; when inputs change,
unchanged files reuse cached per-file results and `--force` rebuilds all files.
Current pattern scans cover source-like text only, with an 8 MiB per-file
limit. The map detects likely target classes, reads a small set of executable
headers and archive listings, and suggests specialist skills. It does not parse
ASTs, decompile native code, or observe runtime behavior.
`coverage.json` also records elapsed map time and how many files were reused or
reanalyzed, which provides local scan-cost data without claiming model-token
savings before a controlled benchmark.

Coverage uses `FOUND`, `NOT_FOUND`, `NOT_CHECKED`, and `INCONCLUSIVE` so a fast
map cannot silently imply complete analysis. The reverse-engineering skills
now read the map first and still require deeper analysis for unresolved
questions.

`tests/re-map.test.mjs` covers the archive entry listing, endpoint redaction,
`NOT_FOUND` versus `NOT_CHECKED` versus `INCONCLUSIVE` states, and cache
reuse/partial rescan/`--force`. The local benchmark
(`benchmarks/results/re-map/latest.md`) records map time, digest size and
coverage for the six built-in fixtures. It measures map generation only, not
agent tool calls or tokens.

Still open: an agent-level comparison at equal evidence coverage (same
questions answered map-first and search-first), broader format-specific
extraction, and richer provider handoffs.

## Expected win (to be measured)

The map should reduce repeated discovery work and avoid sending broad, noisy
search output to the model. It does not make deep analysis free: token, time and
coverage gains must be measured on multiple target classes at equivalent
evidence coverage before claiming a numeric speedup.
