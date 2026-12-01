// node benchmarks/skill-levels/x-card.mjs  →  benchmarks/results/x-benchmarks.png (1600x900, for a social post)
// Numbers are the means in the benchmark reports; update them here after a new run.
import { writeFile, mkdtemp } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const groups = [
  { name: 'Backend', sub: '11 tasks · 5 runs', without: 89, with: 99, cost: '1.4×', best: 'Webhook handling 57 → 100%' },
  { name: 'Research & ideas', sub: '6 tasks · 3 runs · process checks', without: 36, with: 97, cost: '1.9×', best: 'Sourced lead list 0 → 100%' },
  { name: 'Open source & Linux memory', sub: '23 tasks · 3 runs', without: 87, with: 98, cost: '1.9×', best: 'Pull request pre-flight 56 → 94%' },
  { name: 'Same area, harder tasks', sub: '13 tasks · 3 runs', without: 84, with: 96, cost: '1.9×', best: 'Feature research 73 → 100%' },
];
const bar = (v, cls) => `<div class="line"><div class="track"><div class="bar ${cls}" style="width:${v}%"></div></div><div class="val ${cls}">${v}%</div></div>`;
const html = `<!doctype html><meta charset="utf-8"><style>
*{margin:0;padding:0;box-sizing:border-box}
body{width:1600px;height:900px;background:#fcfcfb;color:#0b0b0b;font-family:"Liberation Sans","DejaVu Sans",Arial,sans-serif;padding:52px 64px;overflow:hidden}
h1{font-size:46px;letter-spacing:-.8px}
.lede{font-size:23px;color:#52514e;margin-top:8px}
.legend{display:flex;gap:32px;margin:22px 0 8px;font-size:20px;color:#52514e}
.key{display:inline-block;width:18px;height:18px;border-radius:4px;margin-right:10px;vertical-align:-3px}
.row{display:grid;grid-template-columns:390px 1fr 330px;gap:32px;align-items:center;padding:34px 0;border-top:1px solid #e4e3df}
.name{font-size:27px;font-weight:650}
.sub{font-size:18px;color:#73726c;margin-top:6px}
.line{display:flex;align-items:center;gap:14px;height:34px}
.line+.line{margin-top:4px}
.track{width:620px}
.bar{height:30px;border-radius:0 4px 4px 0}
.bar.off{background:#b9b7b0}.bar.on{background:#2a78d6}
.val{font-size:23px;min-width:66px;font-variant-numeric:tabular-nums}
.val.off{color:#52514e}.val.on{font-weight:700}
.side{font-size:19px;color:#52514e;line-height:1.55}
.side b{color:#0b0b0b;font-size:23px}
footer{border-top:1px solid #e4e3df;padding-top:18px;font-size:18px;color:#52514e;line-height:1.55}
</style>
<h1>Do agent skills help? My own benchmarks</h1>
<div class="lede">Share of hidden checks passed by the same model, without and with the skill</div>
<div class="legend"><span><span class="key" style="background:#b9b7b0"></span>Without skill</span><span><span class="key" style="background:#2a78d6"></span>With skill</span></div>
${groups.map((g) => `<div class="row"><div><div class="name">${g.name}</div><div class="sub">${g.sub}</div></div><div>${bar(g.without, 'off')}${bar(g.with, 'on')}</div><div class="side"><b>${g.cost} cost</b><br>${g.best}</div></div>`).join('')}
<footer>Small planted-problem tasks I wrote, claude-haiku-5-5 at low effort. Some checks ask for what only the skill requests, so they favour it; research checks mostly measure process (sources, saved files).<br>Not an independent study. Several tasks showed no gain. Scripts and reports: github.com/Prof-bilal/aisskills</footer>`;

const dir = await mkdtemp(join(tmpdir(), 'card-'));
await writeFile(join(dir, 'card.html'), html);
const out = fileURLToPath(new URL('../results/x-benchmarks.png', import.meta.url));
execFileSync('chromium', ['--headless', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1', '--window-size=1600,900', `--user-data-dir=${join(dir, 'profile')}`, `--screenshot=${out}`, `file://${join(dir, 'card.html')}`], { stdio: 'ignore', timeout: 60000 });
console.log(out);
