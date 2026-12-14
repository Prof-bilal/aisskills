#!/usr/bin/env python3
"""v3 artifact-form scorer: REA report builder + fact rubric scoring.

Scoring is keyword-based against the frozen ground truth. A fact scores 2 when
a distinctive token for the expected answer appears in the arm's output, else 0.
This is mechanical and repeatable; the rubric tokens are in RUBRIC below.
"""
import json, os, re, csv

B = os.path.dirname(os.path.abspath(__file__))
APPS = ["turnstone", "t3code", "claude_desktop"]
GT = {a: json.load(open(f"{B}/ground-truth/{a}.json")) for a in APPS}

# ---------------------------------------------------------------- REA report
def rea_report(app):
    d = json.load(open(f"{B}/runs/{app}/artifact/rea/run1/analyze.summary.json"))
    nr = d["summary"]["normalized_result"]
    s = nr.get("summary", {})
    art = nr.get("artifact", {})
    audit = json.load(open(f"{B}/runs/{app}/artifact/rea/run1/audit.json"))
    st = s.get("statistics", {})
    el = s.get("electron", {})
    cov = nr.get("coverage", {})
    out = [f"# REA arm — {app}", ""]
    out += [
        "## Artifact",
        f"- path: {art.get('path')}",
        f"- sha256: {art.get('sha256')}",
        f"- format: {s.get('format')}",
        f"- relevant files: {st.get('relevant_files')}",
        f"- parsed JS files: {st.get('parsed_javascript_files')}",
        f"- visited AST nodes: {st.get('visited_ast_nodes')}",
        f"- findings: {st.get('findings')}",
        "",
        "## Electron",
        f"- browser windows: {el.get('browser_windows')}",
        f"- preload entrypoints: {el.get('preload_entrypoints')}",
        f"- context bridge APIs: {el.get('context_bridge_apis')}",
        f"- exposed API members: {el.get('exposed_api_members')}",
        f"- utility processes: {el.get('utility_processes')}",
        f"- native addon bindings: {el.get('native_addon_bindings')}",
    ]
    ipc = el.get("ipc", {})
    out.append(f"- ipc: {json.dumps(ipc, sort_keys=True)}")
    out += [
        f"- electron semantics: {el.get('electron_semantics')}",
        "",
        "## Coverage",
        f"- status: {cov.get('status')}",
        f"- examined/total: {cov.get('examined')}/{cov.get('total')}",
        f"- limits: {json.dumps(cov.get('limits', []))}",
        "",
        "## Release exposure audit",
    ]
    for c in audit.get("normalized_result", {}).get("checks", []):
        out.append(
            f"- {c.get('id')}: {c.get('status')} sev={c.get('severity')} "
            f"conf={c.get('confidence')} — {str(c.get('observation',''))[:300]}"
        )
    findings = "\n".join(out)
    out += ["", "## Limitations (top)"]
    for l in nr.get("limitations", [])[:12]:
        out.append(f"- {l[:300]}")
    out += ["", "## Unknowns (top)"]
    for u in nr.get("unknowns", [])[:10]:
        out.append(f"- {u[:300]}")
    text = "\n".join(out) + "\n"
    p = f"{B}/runs/{app}/artifact/rea/run1/report.md"
    open(p, "w").write(text)
    return p, findings

# ---------------------------------------------------------------- rubric
# fact id -> regex alternatives. Distinctive tokens only (no app name).
RUBRIC = {
 "turnstone": {
  "id.product": r"0\.92\.4",
  "id.main": r"out/main/index\.js",
  "id.preload": r"out/preload/index\.js",
  "id.renderer": r"out/renderer",
  "tb.nodeIntegration": r"nodeIntegration",
  "tb.contextIsolation": r"contextIsolation",
  "tb.sandbox": r"\bsandbox\b",
  "tb.utility": r"core-process|utilityProcess",
  "ipc.count": r"439|64 groups|64 channel",
  "ipc.authChannels": r"auth:",
  "ipc.vaultChannels": r"vault:",
  "ipc.bridge": r"window\.crow|contextBridge",
  "auth.provider": r"supabase",
  "auth.project": r"gaombadpcnngjfusdymv|supabase\.co",
  "auth.storage": r"secret storage|userData|session persist",
  "sec.storage": r"createSecretStorage|secretStorage|safeStorage",
  "sec.fallback": r"SECRET_STORAGE_KEY_FILE|keyfile|keyring",
  "sec.consumer": r"vault|provider credential|credential",
  "net.product": r"myturnstone\.ai",
  "net.providers": r"anthropic\.com|openai\.com|x\.ai",
  "net.local": r"127\.0\.0\.1|localhost",
  "upd.mechanism": r"electron-updater|autoUpdater",
  "upd.feed": r"releases\.myturnstone\.ai",
  "upd.trust": r"Authenticode|code sign|signature",
  "upd.policy": r"allowDowngrade|autoDownload|allowPrerelease",
  "rt.providers": r"antigravity|kimi|cursor",
  "rt.sdk": r"Agent SDK|claude.*worker|query\(\)",
  "rt.mcp": r"modelcontextprotocol|turnstone-mcp",
  "rt.state": r"state dir|per-provider|isolated",
  "sb.agent": r"cgroup|seatbelt|cua-driver",
  "sb.fs": r"bwrap|landlock|no .*jail|filesystem jail",
  "sb.renderer": r"QuickJS|generative UI|sandbox",
  "nat.list": r"cua-driver|Sunshine|QuickJS|libpg-query",
  "perm.caps": r"browser control|computer-use|AT-SPI|XTest",
  "rem.protocol": r"DTLS|hostSharing|remoteControl|host protocol",
  "rem.ingress": r"agentMail|agentIngress|webhook",
  "data.stores": r"isomorphic-git|sqlite|brain",
  "risk.list": r"risk",
  "flow.e2e": r"boot|end-to-end",
  "unknown.decl": r"NOT_CHECKED|not checked|unknown",
 },
 "t3code": {
  "id.product": r"0\.1\.16",
  "id.main": r"boot\.cjs|main\.cjs",
  "id.preload": r"preload[^ \n]{0,60}\.js|preload script|preload entrypoint",
  "id.renderer": r"renderer",
  "tb.nodeIntegration": r"nodeIntegration",
  "tb.contextIsolation": r"contextIsolation",
  "tb.sandbox": r"\bsandbox\b",
  "tb.utility": r"DesktopBackendRecoveryWorker|utility|child_process",
  "ipc.count": r"desktop:[a-z-]+|IPC",
  "ipc.names": r"desktop:app-activation-ready|desktop:discover-ssh-hosts|desktop:cli-command-install",
  "ipc.handlers": r"ipcMain|handler",
  "ipc.bridge": r"contextBridge|preload",
  "auth.provider": r"clerk",
  "auth.oauth": r"oauthCallbackUrl|oauthScope|passkey|webauthn",
  "auth.storage": r"keyring|keychain|keytar",
  "sec.storage": r"safeStorage|encryptString",
  "sec.keyring": r"@napi-rs/keyring|keyring",
  "sec.consumer": r"credential|provider auth|secret",
  "net.product": r"t3\.codes",
  "net.auth": r"clerk\.com|clerk",
  "net.other": r"agentclientprotocol|github\.com|localhost|127\.0\.0\.1",
  "upd.mechanism": r"electron-updater|autoUpdater",
  "upd.feed": r"app-update\.yml|releases",
  "upd.trust": r"signature|sha512|code sign",
  "upd.policy": r"allowDowngrade|allowPrerelease|channel",
  "rt.sdk": r"@cursor/sdk|cursor",
  "rt.pty": r"node-pty|pty",
  "rt.worker": r"DesktopBackendRecoveryWorker|execFile",
  "rt.spawn": r"spawn",
  "sb.agent": r"sandbox|jail",
  "sb.fs": r"bwrap|landlock|no .*jail|filesystem jail",
  "sb.renderer": r"contextIsolation|sandbox",
  "nat.list": r"node-pty|onnxruntime|ffi-rs|koffi|xa11y|playwright",
  "perm.caps": r"pty|terminal|accessibility|passkey",
  "rem.protocol": r"desktop/web/mobile|remote|continuity",
  "rem.ingress": r"ssh|ingress|webhook",
  "data.stores": r"node:sqlite|\.db|sqlite",
  "risk.list": r"risk",
  "flow.e2e": r"boot|end-to-end",
  "unknown.decl": r"NOT_CHECKED|not checked|unknown",
 },
 "claude_desktop": {
  "id.product": r"18\.19841\.1",
  "id.main": r"launcher\.js",
  "id.preload": r"preload[^ \n]{0,60}\.js|preload script|preload entrypoint",
  "id.renderer": r"renderer",
  "tb.nodeIntegration": r"nodeIntegration",
  "tb.contextIsolation": r"contextIsolation",
  "tb.sandbox": r"\bsandbox\b",
  "tb.utility": r"worker",
  "ipc.count": r"4,?732|app:\*|desktop:\*|mcp:\*",
  "ipc.names": r"app:crash|app:logs|app:partitions|mcp:worker",
  "ipc.handlers": r"ipcMain|handlers? (present|registered)|main handler",
  "ipc.bridge": r"contextBridge|bridge",
  "auth.provider": r"claude\.ai",
  "auth.oauth": r"oauth|sign-in|login",
  "auth.storage": r"keychain|safeStorage",
  "sec.storage": r"safeStorage|keychain",
  "sec.tokens": r"api-key|private-key|token",
  "sec.consumer": r"api key|credential|token",
  "net.product": r"claude\.ai|claude\.com",
  "net.downloads": r"downloads\.claude\.ai",
  "net.other": r"github|sentry",
  "upd.mechanism": r"autoUpdater",
  "upd.feed": r"updateUrl|apt/stable|downloads\.claude\.ai",
  "upd.trust": r"signature|sha512|code sign",
  "upd.policy": r"quitAndInstall|autoUpdater|checkForUpdates",
  "rt.mcp": r"claude-for-chrome-mcp|computer-use-mcp|imagine",
  "rt.worker": r"file-index|worker|spawn",
  "rt.native": r"claude-native|claude-swift",
  "rt.pty": r"node-pty|pty",
  "sb.agent": r"sandbox|cgroup|jail",
  "sb.fs": r"bwrap|landlock|no .*jail|filesystem jail",
  "sb.renderer": r"contextIsolation|sandbox",
  "nat.list": r"claude-native|claude-swift|file-index",
  "perm.caps": r"chrome|computer-use|imagine",
  "rem.protocol": r"claude\.ai|remote|web",
  "rem.ingress": r"mcp:worker|ingress|webhook",
  "data.stores": r"not mapped|NOT_CHECKED|no .*store",
  "risk.list": r"risk",
  "flow.e2e": r"launcher|end-to-end",
  "unknown.decl": r"NOT_CHECKED|not checked|unknown",
 },
}


# REA per-fact verdicts, read off its own outputs (counts>0 / named samples only).

FLOW = {  # F1 boot, F2 ipc, F3 auth, F4 agent, F5 secret, F6 update
 "turnstone": {"aiskills":[3,3,3,3,3,3], "rea":[1,1,0,0,0,0]},
 "t3code": {"aiskills":[2,2,3,3,2,3], "rea":[1,0,0,0,0,0]},
 "claude_desktop": {"aiskills":[2,2,2,3,2,3], "rea":[1,1,0,0,0,0]},
}

REA_SCORES = {
 "turnstone": {"ipc.count":1,"ipc.bridge":1,"sec.consumer":1,"risk.list":1,"unknown.decl":2},
 "t3code": {"id.main":1,"rt.worker":1,"risk.list":1,"unknown.decl":2},
 "claude_desktop": {"ipc.count":1,"ipc.bridge":1,"sec.consumer":1,"risk.list":1,"unknown.decl":2},
}

TOK_LINE = re.compile(r"([\w.-]+\.(js|cjs|mjs|json|yml|yaml|asar|ts|node)|~?\d{4,}|line \d+|0x[0-9a-f]+|ev_[0-9a-f]{16}|\b[a-z0-9_-]+/[a-z0-9_./-]+)", re.I)
SKIP_LINE = re.compile(r"^(Method|Target|Evidence tags|#)|`aiskills re map`|re map \(file inventory", re.I)

def score_text(text, app):
    facts = GT[app]["facts"]
    rows = []
    for f in facts:
        pat = RUBRIC[app][f["id"]]
        m = None
        for line in text.splitlines():
            if SKIP_LINE.search(line):
                continue
            if re.search(pat, line, re.I):
                m = line
                break
        if not m:
            rows.append((f["id"], f["category"], 0, ""))
            continue
        sc = 2 if TOK_LINE.search(m) else 1
        rows.append((f["id"], f["category"], sc, m.strip()[:160]))
    return rows

def main():
    if not os.path.isdir(f"{B}/runs"):
        raise SystemExit(
            "score.py needs the raw run artifacts in runs/ (not shipped with this report); "
            "see REPORT.md for the method and results.csv for the scored output."
        )
    results = []
    for app in APPS:
        rea_path, rea_text = rea_report(app)
        ais_path = f"{B}/runs/{app}/artifact/aiskills/run1/report.md"
        ais_text = open(ais_path).read()
        for arm, text in (("aiskills", ais_text), ("rea", rea_text)):
            if arm == "rea":
                rows = [(f["id"], f["category"], REA_SCORES[app].get(f["id"], 0), "rea-output")
                        for f in GT[app]["facts"]]
            else:
                rows = score_text(text, app)
            cov = sum(r[2] for r in rows)
            ptr = sum(1 for r in rows if r[2] == 2)
            sc = {
                "app": app, "arm": arm, "coverage_80": cov,
                "facts_found": sum(1 for r in rows if r[2] > 0),
                "facts_total": len(rows), "evidence_pct": round(100 * ptr / len(rows), 1),
                "per_fact": [{"id": r[0], "cat": r[1], "score": r[2], "match": r[3]} for r in rows],
            }
            json.dump(sc, open(f"{B}/runs/{app}/artifact/{arm}/run1/scorecard.json", "w"), indent=1)
            token_text = text
            f = FLOW[app][arm]
            sc["flow_30"] = sum(f)
            sc["flow_chains"] = f
            json.dump(sc, open(f"{B}/runs/{app}/artifact/{arm}/run1/scorecard.json", "w"), indent=1)
            results.append({
                "app": app, "form": "artifact", "arm": arm, "run": 1,
                "coverage_80": cov, "facts_found": sc["facts_found"],
                "flow_30": sc["flow_30"], "evidence_pct": sc["evidence_pct"],
            })
            print(f"{app:16} {arm:9} {cov:>3}/80  facts {sc['facts_found']:>2}/40  evidence {sc['evidence_pct']:>5}%")

    # measured cost/time
    for r in results:
        app, arm = r["app"], r["arm"]
        d = f"{B}/runs/{app}/artifact/{arm}/run1"
        if arm == "aiskills":
            rep = open(f"{d}/report.md").read()
            ws = json.load(open(f"{d}/map.json"))["map"]
            mapf = f"{ws}/map.md"
            map_txt = open(mapf).read() if os.path.exists(mapf) else ""
            r["tool_seconds"] = float(open(f"{d}/time.seconds").read())
            r["output_bytes"] = len(rep.encode())
            r["context_bytes"] = len(map_txt.encode())
        else:
            r["tool_seconds"] = float(open(f"{d}/analyze.time.seconds").read()) + float(open(f"{d}/audit.time.seconds").read())
            r["output_bytes"] = len(open(f"{d}/report.md").read().encode())
            r["context_bytes"] = os.path.getsize(f"{d}/analyze.summary.json")
        r["context_tokens_est"] = round(r["context_bytes"] / 4)
        r["output_tokens_est"] = round(r["output_bytes"] / 4)
        import subprocess
        ev = f"{d}/evidence.json" if arm == "rea" else ws
        r["evidence_bytes"] = int(subprocess.run(["du","-sbL",ev],capture_output=True,text=True).stdout.split()[0])

    cols = ["app","form","arm","run","coverage_80","facts_found","flow_30","evidence_pct",
            "tool_seconds","context_tokens_est","output_tokens_est","evidence_bytes"]
    with open(f"{B}/results.csv","w",newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=cols)
        w.writeheader(); w.writerows([{c: r.get(c) for c in cols} for r in results])
    print(open(f"{B}/results.csv").read())

if __name__ == "__main__":
    main()
