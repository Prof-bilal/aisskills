# AI Skills

**[aisskills.vercel.app](https://aisskills.vercel.app)** · Local-first skill manager for AI coding agents.

AI Skills gives Claude Code, Codex, OpenCode, and Gemini CLI the right skill for each
task. It does not load every skill at startup. It selects only the matching guidance,
then exposes tools on demand.

Version: `0.2.0-beta.4` (npm `beta` channel).

## The problem

- Agents receive large skill and tool catalogs at startup. This wastes context and
  slows the task.
- Unrelated tools are always loaded. Each one adds trust surface and noise.
- Installed third-party skills can carry hidden text. Approval alone is weak.
- A static scan cannot prove behavior. Evidence must stay tied to a file and a command.

## The solution

1. **Store skills.** Add local or GitHub skills. AI Skills snapshots the source and
   scans it without running its code.
2. **Review once.** Read the findings, approve, and enable the skill for a project.
   A lockfile pins content and policy hashes.
3. **Route per task.** Word rules, project context, compatibility, dependencies, and
   budget select a small set of skills. No model call is needed.
4. **Expose tools late.** `discover_capabilities` and `load_skill` are available at
   start. `search_tools` starts only matching MCP gateways. `call_capability` opens a
   reviewed connection for one call.
5. **Verify.** Every call rechecks activation, snapshot integrity, approval, and
   policy. Claims need evidence before they become `VERIFIED`.

This is progressive disclosure, not automatic permission. A task or tool result
cannot approve a package or grant access.

## Quickstart

Requirements:

- Node.js 20 or newer
- pnpm 12 or newer (`packageManager` is `pnpm@12.14.0`)
- One local agent for `aiskills run`: Codex, Claude Code, OpenCode, or Gemini CLI

```bash
git clone https://github.com/Prof-bilal/aisskills.git
cd aisskills
pnpm install
pnpm build
pnpm test
```

Run the CLI from source:

```bash
node packages/cli/dist/index.js --help
node packages/cli/dist/index.js skills list
```

Or add a shell alias:

```bash
alias aiskills="node $(pwd)/packages/cli/dist/index.js"
```

Set up the user profile and the project:

```bash
aiskills init --project --mode=review-first
aiskills agents
aiskills doctor
```

User config lives in `~/.config/aiskills` (override with `AI_SKILLS_HOME`). Project
config lives in `.ai/config.json`. Memory and reference metadata live in
`.ai/aiskills.db` (SQLite).

## Main commands

```bash
aiskills skills list
aiskills packs list
aiskills packs install security
aiskills profile create security --packs=security --mode=review-first
aiskills profile use security
aiskills plan "review the authentication implementation"
aiskills verify "authentication is complete" --run-tests --run-static
aiskills run "inspect the repository architecture"
aiskills run "find security risks" --agent claude
aiskills security
aiskills goals
aiskills workflows
aiskills tools
aiskills memory
aiskills reference add https://example.com --type=design
aiskills reference list
aiskills preference list
```

Select an exact skill with `aiskill:<id>` (or `aisskill:<id>`):

```bash
aiskills plan "aiskill:frontend-engineer build a React settings page"
aiskills plan "aiskill:frontend-engineer aiskill:design-director redesign this page"
```

An explicit selector overrides automatic routing. Unknown IDs fail with an error.
`aiskills add` and `aiskills install` are aliases for `aiskills skills add|install`.

## Reverse engineering

For binaries, packages, firmware images and Electron apps you are authorized to
inspect, the `reverse` pack provides nine skills routed by target type:
`binary-triage` (identify first), `native-static` (ELF/PE/Mach-O),
`dotnet-inspector`, `js-electron-inspector`, `apk-analyzer`,
`firmware-extractor`, `runtime-observer` (gdb/strace/frida — warden policy
required), `web-capture` (replayable page fixture) and `binary-diff`.

Every analysis runs inside an evidence workspace at `.ai/re/<sample-sha256>/`
with a manifest, notes and an append-only `evidence.jsonl` of typed records
(VERIFIED / SUPPORTED / LIKELY / UNVERIFIED / CONTRADICTED). `aiskills verify`
imports matching records automatically, so "prove it" checks cite the same
evidence the analysis produced.

```bash
aiskills re init ./sample.bin            # open (or create) the workspace
aiskills re hash <workspace-dir>         # confirm the sample never changed
aiskills re record <workspace-dir> --claim="..." --confidence=VERIFIED \
  --method=static --tool=radare2 --output=notes/extract.txt
aiskills re list                         # all RE workspaces
aiskills re show <workspace-dir>         # manifest + evidence records
aiskills re map <workspace-dir> [--extracted=dir]   # syntax-level inventory
```

`re map` writes `map/{modules,ipc,endpoints,strings,prompts,deps,natives,
providers}.jsonl` plus a `map.md` digest — a deterministic, zero-token scan of
an extracted bundle (region markers, IPC channels, URLs, crypto strings,
prompt templates, dependencies, bundled resources, PATH provider detection).
Skills read the map first and only deep-read flagged regions. See
[docs/RE-EFFICIENT-DESIGN.md](docs/RE-EFFICIENT-DESIGN.md).

### OpenCode chat commands

### Problem

A shipped Electron app hides its logic in a packed `.asar` file. Unpacking is slow,
and a full semantic analyzer is expensive. Most files are vendors or minified bundles.
Only a few files carry the IPC, sandbox, and secret behavior that matters.

### Solution: `re map`

`re map` builds a deterministic, zero-token inventory. It reads a packed `.asar`
directly and slices each text entry by byte range. No extraction is needed.

```bash
aiskills re map ./app.asar
# optional extracted tree:
aiskills re map ./app.asar --extracted=./app-extracted
```

What it does:

- Parses the `.asar` header and scans `.js`, `.mjs`, `.cjs`, `.ts`, `.json`,
  `.html`, and `.css` entries in memory.
- Skips `node_modules/`, `*.min.*`, and long minified lines.
- Runs the same checks on extracted trees and on archive entries:
  `ipc`, `endpoints`, `crypto`, `process`, `sandbox`, `updater`, `secrets`, `deps`.
- Records each finding with its logical path inside the archive (`main.js`,
  `preload.js`).
- Writes a bounded `recommended_source_paths` list: `package.json` first, then
  `main`, `preload*`, and files with flagged findings. `*.min.js`, `vendor*`, and
  `node_modules/*` are excluded. The cap is 25 files.

Optional scans:

```bash
aiskills re map ./app.asar --ui     # UI structure: windows, menus, tokens, perf hints
aiskills re map ./app.asar --deep   # --ui plus deeper per-file UI analysis
aiskills re map ./app.asar --lean   # footprint: process/timer/memory/dependency findings
```

- `--ui` writes `map/ui-{windows,menus,tokens,perf}.jsonl` — window configs,
  IPC-exposed UI surface, menus/accelerators, design tokens, virtualization and
  heavy-dependency signals, each with `path:line` evidence.
- `--lean` writes `map/lean.jsonl` — severity-ranked footprint findings
  (`lean-process`, `lean-timers`, `lean-memory`, `lean-deps`) with a fix hint
  per row, plus a top-issues digest in `map.md`. It is a lead generator for
  "make this app lighter" work: regex-based, so spot-check rows before acting.
- Both run inside packed `.asar` entries, on extracted trees, and per-file
  results are cached; reruns on an unchanged target are near-instant.

Output:

```text
.ai/re/<sha256>/map/map.md          # digest, coverage, recommended REA command
.ai/re/<sha256>/map/*.jsonl         # findings by category
.ai/re/<sha256>/map/coverage.json   # machine-readable manifest
```

`--force` rescans. Without it, an unchanged target reuses the per-file cache.

### Solution: automatic REA handoff

Add `--handoff=rea` to run the deep analyzer after the map:

```bash
aiskills re map ./app.asar --handoff=rea
aiskills re map ./app.asar --handoff=rea --rea-mode=structure-only
```

Flow:

1. `re map` completes first, including `recommended_source_paths` (about 10–65 ms).
2. AI Skills finds `rea` on `PATH` or at `AI_SKILLS_REA_BINARY`.
3. It runs `execFile` with no shell:

   ```bash
   rea analyze-javascript-application <sample> \
     --source-path package.json --source-path main.js --source-path preload.js \
     --semantic-analysis complete --json --no-retain
   ```

4. It saves the JSON to `.ai/re/<sha256>/rea-summary.json` and appends an
   **REA Deep Summary** block to `map.md` (BrowserWindows, `contextBridge` APIs,
   IPC channels, paired/unpaired/dynamic counts, elapsed time).

If `rea` is missing, the map stays complete and the CLI exits 1 with this hint:

```text
npm i -g rea-agents     # or: npx rea-agents
```

Requirements:

- REA **7.1.0 or newer**. Older releases do not have `--semantic-analysis`,
  `--json`, or `--no-retain`.
- REA 7.1.0 needs Node 22.23.4+, 24.22.1+, or 26.12.1+.

Measured on the packed repository fixture (`benchmarks/fixtures/app.asar`):
the handoff reported 1 BrowserWindow, 1 `contextBridge` API, and 4 IPC channels
in 4.7–6.4 s. The map alone took 58 ms.

### Evidence workspace

```bash
aiskills re init ./sample.bin
aiskills re hash <workspace-dir>
aiskills re record <workspace-dir> --claim="..." --confidence=VERIFIED \
  --method=static --tool=radare2 --output=notes/extract.txt
aiskills re list
aiskills re show <workspace-dir>
```

Records are append-only and typed: VERIFIED, SUPPORTED, LIKELY, UNVERIFIED, or
CONTRADICTED. `aiskills verify` imports matching records, so claims cite the same
evidence. The `reverse` pack adds nine skills: `binary-triage`, `native-static`,
`dotnet-inspector`, `js-electron-inspector`, `apk-analyzer`, `firmware-extractor`,
`runtime-observer`, `web-capture`, and `binary-diff`. See
[docs/RE-EFFICIENT-DESIGN.md](docs/RE-EFFICIENT-DESIGN.md).

## Security model

### Problem

User-installed skills are third-party text. No scanner can stop text that tricks a
model. A tricky model can then run shell commands, read secrets, or write outside
the project.

### Solution

- **Mark as data.** Skill text loads inside an `<untrusted-skill>` block with a
  random boundary.
- **Triage at install.** High-risk patterns and hidden content require review.
  This is triage, not a guarantee.
- **Limit actions.** No network, no writes outside the project, no secret reads.
  Use the Claude Code sandbox and `permissions` rules for file tools.
- **Guard hooks.** `aiskills guard` blocks risky tool calls while user skills are
  active. `aiskills reply-guard` blocks a final reply that contains a secret.

```json
{
  "hooks": {
    "UserPromptSubmit": [{ "hooks": [{ "type": "command", "command": "aiskills hook" }] }],
    "PreCompact":       [{ "hooks": [{ "type": "command", "command": "aiskills hook" }] }],
    "PreToolUse":       [{ "hooks": [{ "type": "command", "command": "aiskills guard" }] }],
    "Stop":             [{ "hooks": [{ "type": "command", "command": "aiskills reply-guard" }] }]
  }
}
```

Add hosts with `--allow-host=<host>`. Uploads need `--allow-upload-host=<host>`.
The guard is a first line of defence, not a full shell parser. `aiskills doctor`
warns when user skills are enabled without a sandbox. Measured limits:
[benchmarks/results/security/REPORT.md](benchmarks/results/security/REPORT.md).
Browser capture boundary: [docs/BROWSER_SECURITY.md](docs/BROWSER_SECURITY.md).

## MCP and agent setup

Register AI Skills as the agent's MCP server. Put your other MCP servers in AI
Skills, not in the agent. They stay stopped until a task needs them.

```bash
# Claude Code
claude mcp add aiskills -- aiskills mcp --allow-capability-execution
```

```toml
# Codex: ~/.codex/config.toml
[mcp_servers.aiskills]
command = "aiskills"
args = ["mcp", "--allow-capability-execution"]
```

Omit `--allow-capability-execution` for skills-only use. The four gateway tools
are `discover_capabilities`, `load_skill`, `search_tools`, and `call_capability`.
`aiskills mcp --full` adds project, planning, and verification tools. See
[docs/MCP.md](docs/MCP.md).

## Built-in skills

Skills are declarative YAML manifests in `packages/core/skills`. The router
chooses how much to load: nothing for small edits, a short checklist for ordinary
work, and the full skill for risky work (money, auth, personal data, deletion).
Say "no skills" or "use the full skill" to override.

- **Backend:** `backend-engineer`, `backend-auth-security`,
  `api-contract-designer`, `backend-reliability`, `database-guardian`,
  `api-breaker`
- **Frontend and design:** `frontend-engineer`, `frontend-design-system`,
  `frontend-performance`, `accessibility-auditor`, `frontend-testing`,
  `design-director`, `motion-3d`, `seo-geo-aeo`
- **Code quality:** `unslop-code`, `code-maintainer`, `code-reviewer`,
  `change-verifier`
- **Open source:** `repo-onboarder`, `style-learner`, `issue-picker`,
  `feature-scout`, `pr-creator`, `issue-reporter`, `review-responder`,
  `maintainer-eye`, `pr-tracker`, `github-manager`, `opensource-doc-content`
- **Reverse engineering:** `binary-triage`, `native-static`, `dotnet-inspector`,
  `js-electron-inspector`, `apk-analyzer`, `firmware-extractor`,
  `runtime-observer`, `web-capture`, `binary-diff`
- **Research and truth:** `deep-researcher`, `multi-agent-research`,
  `source-auditor`, `research-synthesizer`, `competitor-researcher`,
  `lead-finder`, `shark-tank`, `lie-detector`, `goldfish-brainstorm`,
  `goldfish-review`
- **Memory and Linux:** `ram-investigator`, `ram-implementer`, `bench-planner`,
  `system-guard`, `trim-lab`, `app-dissector`, `launch-slimmer`,
  `service-hunter`, `kernel-reclaim-tuner`, `agent-memory-auditor`,
  `work-loss-breaker`, `claim-keeper`
- **Content and growth:** `post-schedule-generator`

Hosts, secrets, and destructive commands stay blocked until you approve them.
Output from these skills stays unverified until you check it.

Packs in `packages/core/packs` reference these IDs without copying them:
`contribute`, `fullstack`, `growth`, `lean`, `research`, `reverse`, `security`.

## User-installed skills

### Problem

A third-party skill can change after approval, hide content, or request more access
than the task needs.

### Solution

```bash
aiskills add ./my-skill
aiskills install owner/repository --ref=main --path=skills/my-skill
aiskills skills inspect my-skill
aiskills skills review my-skill --yes
aiskills skills enable my-skill
aiskills plan "review widgets"
aiskills skills disable my-skill
```

- Imports accept `skill.yaml` or `SKILL.md` with name/description frontmatter.
- Content is snapshotted. Symlinks and oversized files are rejected.
- GitHub imports pin the commit and content hash. Remote installs never
  auto-approve.
- Hidden content (HTML comments, zero-width characters, hidden styling) always
  needs review.
- A changed file is refused at load time.
- `skills update <id> --dry-run` previews changes. Changed content revokes
  approval and disables project activation.
- `skills history <id>` lists revisions. `skills rollback <id> --digest=<hash>`
  restores one for review.

Executable MCP packages need a separate `runtime.json` review:

```json
{"kind":"mcp","command":["/absolute/path/to/node","${PACKAGE}/server.mjs"],"tools":["read"],"network":[],"env":[]}
```

```bash
aiskills skills prepare <id>
aiskills skills prepare <id> --yes
aiskills skills connect <id>
```

Execution runs through Warden with the reviewed allowlist. No direct fallback is
provided. Set `AI_SKILLS_WARDEN_BINARY` to a compatible binary.

## Benchmarks

### `aiskills re map` vs REA 7.0.0

Measured on three shipped Electron apps: Turnstone 0.92.4, T3 Code 0.1.16, and
Claude Desktop 18.19841.1. The check was a frozen 40-fact list and six flow chains
per app. Aiskills ran `re map` plus the RE skills. REA ran complete semantic
analysis on the app entry files, plus one whole-tree run.

| | Aiskills | REA |
|---|---:|---:|
| Checklist facts (of 240) | **203 (85%)** | 17 (7%) |
| Flow chains (of 90) | **47** | 5 |
| Facts with a file/line citation | **81%** | 2.5% |
| Tool time, 3 apps | **6.7 s** | 180 s |
| Agent-facing context | **8.1k tokens** | 13.0k tokens |
| Evidence on disk | **14.9 MB** | 158 MB |

- Aiskills maps 409–1,918 files in 1.6–2.6 s and surfaces auth, secrets, updater,
  network, native dependencies, and sandbox signals in one pass.
- On bundled Electron, REA 7.0.0 did not identify preloads. Its whole-tree run
  scored lower than its four-file run: 4/80 vs 6/80.
- Aiskills cannot prove call or data flow. Flow chains stay at 3/5.
  `contextBridge` APIs and updater trust are gaps.

Limits: 40 facts per app were frozen before scoring (2 = cited, 1 = mentioned,
0 = absent). One host, one model, one run per cell. Tool time excludes report
writing. Scoring is an author-written keyword rubric. Native providers (Ghidra,
IDA, Hopper, Frida) were not installed for either arm.

Read the [report](benchmarks/results/rea-v3/REPORT.md) and
[raw scores](benchmarks/results/rea-v3/results.csv) before quoting a number.

![Aiskills vs REA on three Electron apps](benchmarks/results/rea-v3/card-overview.png)

The new `--handoff=rea` path uses REA 7.1.0 and preserves Electron boundary facts
on the packed fixture. It does not change the benchmark above.

## Package layout

| Package | Purpose |
| --- | --- |
| `@prof-bilal/aiskills` | CLI executable (`aiskills` and `aiskill`) |
| `aiskills-core` | Registry, context, evidence, planning, security, lockfiles |
| `aiskills-adapters-local` | Agent detection and local execution adapters |
| `aiskills-sdk` | Constructors for declarative extensions |

## Development checks

```bash
pnpm build
pnpm test
node benchmarks/re-map-cost.mjs
git status --short
```

Release checks:

```bash
pnpm clean
pnpm install --frozen-lockfile
pnpm build
pnpm test
node scripts/verify-release.mjs <tarball-directory>
node scripts/smoke-release.mjs <tarball-directory>
```

`pnpm release:check` runs the full gate. Set `AI_SKILLS_SMOKE_ONLINE=1` to allow
dependency downloads in the smoke test. `aiskills doctor --json` reports config,
registry, snapshot, executable, and Warden status. It returns 1 on failure.

## License

MIT
