import { CopyButton, NavMenu, NpmDownloads } from "./components/client";
import { ArrowRightUpIcon, AddIcon, ArrowUpIcon, ShieldCheckIcon } from "./components/icons";
import { ThemeToggle } from "./components/theme-toggle";
import { SkillPicker } from "./components/skill-picker";
import { installCommand, site } from "./site";

const github = "https://github.com/Prof-bilal/aisskills";

const passed = [
  { label: "Tasks passed", total: 120, without: 89, withSkills: 111 },
  { label: "Right skill loaded, in runs that needed one", total: 96, without: 77, withSkills: 96 },
];

const costs = [
  { label: "Time per task (median)", without: "5.3 s", withSkills: "6.5 s" },
  { label: "Tokens per task (median)", without: "40,342", withSkills: "48,500" },
];

const reStandalone = [
  { label: "Map time", value: "~65 ms", note: "30 ms when cached" },
  { label: "Peak RAM", value: "87.0 MB" },
  { label: "Digest size", value: "~1,794 tokens" },
];

const rePairing = [
  { label: "Analysis time", change: "5.1× faster", was: "11.21 s", now: "2.21 s" },
  { label: "Peak RAM", change: "38% less", was: "433.9 MB", now: "267.7 MB" },
  { label: "Complete Evidence", change: "13.1× smaller", was: "15.78M tokens", now: "1.20M tokens" },
];

const faqs = [
  { q: "Is this another AI agent?", a: "No. It chooses skills for the coding agent you already use." },
  { q: "Which agents work with it?", a: "aiskills run supports Claude Code, Codex, OpenCode and Gemini CLI. aiskills session supports Claude Code and Codex." },
  { q: "What is an agent skill?", a: "A folder with a SKILL.md file: a name, a description and instructions that teach a coding agent one job." },
  { q: "Why is my Claude Code skill not triggering?", a: "Check that the file is at .claude/skills/<name>/SKILL.md in your project or ~/.claude/skills/<name>/SKILL.md, and that its description uses the words you would type. With many skills, Claude Code can drop some descriptions from its list. Ask \"What skills are available?\", or run the skill directly with /skill-name." },
  { q: "How is AI Skills different from a skills folder?", a: "Claude Code chooses from the skills in its folders. AI Skills keeps a separate catalog, matches your task to it on your machine, and passes the matching skills to the agent." },
  { q: "Does it save tokens?", a: "Not always. In our 64-skill test it used more total tokens." },
  { q: "Are skills from GitHub safe?", a: "Not automatically. The scan misses some attacks, so read each skill before you approve it." },
  { q: "What does it cost, and what do I need?", a: "It is free and MIT-licensed. You need Node.js 20 or newer and a supported agent. It is in beta." },
];

const jsonLd = {
  "@context": "https://schema.org",
  "@type": "SoftwareApplication",
  name: site.name,
  description: site.description,
  url: site.url,
  applicationCategory: "DeveloperApplication",
  license: "https://opensource.org/license/mit",
  offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
  author: { "@type": "Person", ...site.author },
  softwareRequirements: "Node.js 20 or newer",
  downloadUrl: "https://www.npmjs.com/package/@prof-bilal/aiskills",
  sameAs: [github, "https://www.npmjs.com/package/@prof-bilal/aiskills"],
  dateModified: site.updated,
};

function Brand() {
  return (
    <a className="brand" href="#top" aria-label="AI Skills home">
      <span className="brand-mark" aria-hidden="true"><span /><span /><span /></span>
      <span>AI SKILLS</span>
    </a>
  );
}

export default function Home() {
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }} />
      <a className="skip-link" href="#main-content">Skip to content</a>
      <nav className="nav shell" aria-label="Primary navigation">
        <Brand />
        <NpmDownloads />
        <NavMenu>
          <a href="#how">How it works</a>
          <a href="#results">Results</a>
          <a href="#reverse-engineering">Reverse engineering</a>
          <a href="#faq">FAQ</a>
          <a href={github} target="_blank" rel="noreferrer">GitHub <ArrowRightUpIcon /></a>
          <a className="nav-cta" href="#how">Install</a>
        </NavMenu>
        <ThemeToggle />
      </nav>

      <main id="main-content">
        <div id="top" className="hero shell">
          <div className="hero-copy">
            <h1>Your agent gets the right skill for each task</h1>
            <p className="hero-lede">A skill is a short file that teaches your coding agent one job. Agents can miss the one you need, so AI Skills picks it for each task. No skills yet? Add one from GitHub.</p>
            <div className="hero-actions"><CopyButton variant="chip" /></div>
            <p className="hero-proof">In our test, 111 of 120 tasks passed with AI Skills and 89 without it, using about 20% more time and tokens. <a className="inline-link" href="#results">See the test</a></p>
            <p className="hero-note">Free and open source. Works with Claude Code, Codex, OpenCode and Gemini CLI. Needs Node.js 20 or newer.</p>
          </div>
          <SkillPicker />
        </div>

        <section className="section shell" id="what">
          <div className="section-heading">
            <h2>What is AI Skills?</h2>
            <p>AI Skills is a free, open-source command-line tool that picks agent skills for each task. It is for developers who use Claude Code, Codex, OpenCode or Gemini CLI. You keep your skills in one catalog and approve each one, and your agent gets the ones that match.</p>
          </div>
        </section>

        <section className="section shell" id="how">
          <div className="section-heading"><h2>How do you set up AI Skills?</h2><p>In three steps. You need Node.js 20 or newer and a supported agent. Run these in your project folder.</p></div>
          <ol className="steps">
            <li className="step">
              <div><h3>Install it</h3><p>Install once, then set up your project.</p></div>
              <pre className="step-code"><code>{`${installCommand}\naiskills init --project`}</code></pre>
            </li>
            <li className="step">
              <div><h3>Add a skill</h3><p>This adds a public design skill from GitHub. review runs twice on purpose: first it shows the details and scan results so you can check the skill, then --yes approves it. For your own skill, start with aiskills add ./my-skill.</p></div>
              <pre className="step-code"><code>{"aiskills install anthropics/skills --path=skills/frontend-design\naiskills skills review frontend-design\naiskills skills review frontend-design --yes\naiskills skills enable frontend-design"}</code></pre>
            </li>
            <li className="step">
              <div><h3>Describe your task</h3><p>This starts Claude Code with the matching skills. For Codex, use --agent=codex.</p></div>
              <pre className="step-code"><code>{'aiskills session --agent=claude "design a pricing page"'}</code></pre>
            </li>
          </ol>
        </section>

        <section className="section shell" id="matching">
          <div className="section-heading"><h2>How does AI Skills pick a skill?</h2><p>A skill is a short file of instructions that teaches your agent one job.</p></div>
          <div className="split">
            <div>
              <p>AI Skills compares the words in your task with each skill&apos;s name, triggers, abilities and description. This matching runs on your machine, with no AI call.</p>
              <p>Clear names and descriptions match better.</p>
              <h3>Daily use</h3>
              <p><code>aiskills session</code> starts Claude Code or Codex with the matching skills. You can also <a className="inline-link" href={`${github}#use-with-your-agent-directly`} target="_blank" rel="noreferrer">connect AI Skills to your agent</a> and start the agent as usual.</p>
            </div>
            <figure className="skill-file">
              <figcaption>Example: login-review/SKILL.md</figcaption>
              <pre><code>{"---\nname: login-review\ndescription: Review a login flow for\n  password, session and reset problems.\n---\n\n## Check\n- How passwords and tokens are stored\n- Session expiry and logout\n- Password reset can't be abused"}</code></pre>
            </figure>
          </div>
        </section>

        <section className="section shell" id="results">
          <div className="section-heading"><h2>Does it help? A test with 64 skills</h2><p>With AI Skills, more tasks passed. Each one also took more time and tokens.</p></div>
          <div className="split">
            <div className="bars">
              {passed.map((item) => (
                <div key={item.label}>
                  <h3>{item.label}</h3>
                  {([["Without", item.without], ["With AI Skills", item.withSkills]] as const).map(([name, value]) => (
                    <div className="bar" key={name}>
                      <span>{name}</span>
                      <i aria-hidden="true"><b style={{ width: `${(value / item.total) * 100}%` }} /></i>
                      <span>{value} of {item.total}</span>
                    </div>
                  ))}
                </div>
              ))}
            </div>
            <div className="costs">
              <h3>What it cost</h3>
              <dl>{costs.map((item) => <div key={item.label}><dt>{item.label}</dt><dd>{item.withSkills} with AI Skills, {item.without} without</dd></div>)}</dl>
            </div>
          </div>
          <p className="bench-note">Our own test with Claude Code: 40 tasks, 3 runs each. One model was used (Claude Haiku 5.5, low effort) and the skills were mostly generated text, so your results may differ. <a className="inline-link" href={`${github}/blob/main/benchmarks/results/REPORT-skills64.md`} target="_blank" rel="noreferrer">Read the full report</a>.</p>
        </section>

        <section className="section shell" id="reverse-engineering">
          <div className="section-heading">
            <h2>Reverse engineering: map first, analyze less</h2>
            <p><code>aiskills re map</code> builds a fast, syntax-level inventory of an app. Use it alone, or as a pre-filter that sends only the files that matter to a deeper analyzer.</p>
          </div>
          <div className="split">
            <div className="re-card">
              <h3>Standalone</h3>
              <p>On a 155-file Electron app (201 KB, including a 120 KB minified bundle), <code>re map</code> runs in process and writes a compact digest you can read or pass on.</p>
              <dl className="re-stats">
                {reStandalone.map((item) => (
                  <div key={item.label}><dt>{item.label}</dt><dd>{item.value}{item.note && <span>{item.note}</span>}</dd></div>
                ))}
              </dl>
            </div>
            <div className="re-card re-pair">
              <h3>Paired with REA 7.1.0</h3>
              <p>Run <code>re map</code> before <code>rea analyze-javascript-application --source-path</code>. Pass <code>package.json</code> and only the flagged files, such as <code>main.js</code> and <code>preload.js</code>.</p>
              <dl className="re-stats">
                {rePairing.map((item) => (
                  <div key={item.label}><dt>{item.change}</dt><dd>{item.now}<span>was {item.was}</span></dd></div>
                ))}
              </dl>
              <p className="re-note">Electron IPC and <code>contextBridge</code> recovery stay intact.</p>
            </div>
          </div>
          <p className="bench-note">Same app and host for every run. <code>re map</code> finds app entries, IPC channels and bridge APIs on bundled Electron, then narrows the file set before REA parses it. <a className="inline-link" href={`${github}#benchmarks`} target="_blank" rel="noreferrer">Read the benchmark notes</a>.</p>
        </section>

        <section className="section shell" aria-labelledby="safety-title">
          <div className="safety">
            <h2 id="safety-title"><ShieldCheckIcon className="heading-icon" />Your files and safety</h2>
            <ul>
              <li>Setup saves settings in your user config folder and in <code>.ai/config.json</code>. Enabling a skill records it in <code>aiskills.lock</code>.</li>
              <li><code>install</code> downloads from GitHub. A downloaded skill stays off until you approve and enable it.</li>
              <li>A session runs without your other agent plugins and hooks. Your settings are not changed, so they work as before when you start your agent normally.</li>
              <li>The scan misses some attacks. Read a skill before you approve it.</li>
              <li>Your agent still sends your work to its AI provider, as it normally does.</li>
            </ul>
            <a className="inline-link" href={`${github}#readme`} target="_blank" rel="noreferrer">Read the full guide</a>
          </div>
        </section>

        <section className="section shell" id="faq">
          <div className="section-heading"><h2>Common questions</h2><p>Still unsure? <a className="inline-link" href={`${github}/issues`} target="_blank" rel="noreferrer">Ask on GitHub</a>.</p></div>
          <div className="faq-list">
            {faqs.map((item) => (
              <details className="faq-item" key={item.q}>
                <summary>{item.q}<AddIcon /></summary>
                <p>{item.a}</p>
              </details>
            ))}
          </div>
        </section>

        <section className="final-cta shell">
          <h2>Give your agent the right skill</h2>
          <p>Free, open source, and runs on your machine.</p>
          <div className="hero-actions"><CopyButton variant="button" /><a className="button button-quiet" href={github} target="_blank" rel="noreferrer">View on GitHub <ArrowRightUpIcon /></a></div>
        </section>
      </main>

      <footer className="footer shell"><Brand /><span>Built by <a className="inline-link" href={site.author.url}>{site.author.name}</a>. Updated <time dateTime={site.updated}>December 2026</time>.</span><div><a href={github} target="_blank" rel="noreferrer">GitHub</a><a href="https://www.npmjs.com/package/@prof-bilal/aiskills" target="_blank" rel="noreferrer">npm</a><a href="#top">Back to top <ArrowUpIcon /></a></div><p className="credit">Icons from <a className="inline-link" href="https://icons.devigner.cc">Devigner Icons</a>, derived from <a className="inline-link" href="https://www.figma.com/community/file/1166831539721848736">Solar Icon Set</a> by 480 Design (<a className="inline-link" href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>) and <a className="inline-link" href="https://iconsax.io">Iconsax</a> by Vuesax. Modified.</p></footer>
    </>
  );
}
