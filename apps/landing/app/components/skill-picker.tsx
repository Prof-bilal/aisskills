"use client";

import { useEffect, useRef, useState } from "react";
import { CheckIcon, DocumentIcon, PauseIcon, PlayIcon } from "./icons";

const task = "review my login flow";
const skills = ["pricing-page", "login-review", "db-migration", "release-notes"];
const match = "login-review";
// Milliseconds on each step: typing, checking, matched. The last step is also the still frame.
const durations = [2200, 1600, 3800];
const last = durations.length - 1;

export function SkillPicker() {
  const [step, setStep] = useState(last);
  const [paused, setPaused] = useState(false);
  const [visible, setVisible] = useState(false);
  const [still, setStill] = useState(true);
  const root = useRef<HTMLElement>(null);

  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    let onScreen = false;
    const update = () => {
      setStill(query.matches);
      if (query.matches) setStep(last);
      setVisible(onScreen && !document.hidden);
    };
    const observer = new IntersectionObserver(([entry]) => { onScreen = entry.isIntersecting; update(); }, { threshold: 0.3 });
    if (root.current) observer.observe(root.current);
    query.addEventListener("change", update);
    document.addEventListener("visibilitychange", update);
    update();
    return () => {
      observer.disconnect();
      query.removeEventListener("change", update);
      document.removeEventListener("visibilitychange", update);
    };
  }, []);

  const playing = visible && !paused && !still;

  useEffect(() => {
    if (!playing) return;
    const timer = window.setTimeout(() => setStep((current) => (current + 1) % durations.length), durations[step]);
    return () => window.clearTimeout(timer);
  }, [playing, step]);

  return (
    <figure className={`picker picker-step-${step}${playing ? "" : " picker-idle"}`} ref={root}>
      <p className="sr-only">Example: for the task &quot;{task}&quot;, AI Skills loads the login-review skill and leaves pricing-page, db-migration and release-notes out.</p>
      <div aria-hidden="true">
        <div className="picker-task"><span>Your task</span><code><span className="picker-typed">{task}</span></code></div>
        <ul className="picker-shelf">
          {skills.map((skill) => (
            <li key={skill} className={skill === match ? "is-match" : undefined}>
              <span className="picker-name"><DocumentIcon /><code>{skill}</code></span>
              {skill === match && <span className="picker-tag"><CheckIcon />Loaded</span>}
            </li>
          ))}
        </ul>
        <p className="picker-status">{["Reading your task", "Comparing words with your skills", "1 matching skill goes to your agent"][step]}</p>
      </div>
      <figcaption>
        <span>Example with four sample skills.</span>
        {!still && <button type="button" onClick={() => setPaused(!paused)}>{paused ? <PlayIcon /> : <PauseIcon />}{paused ? "Play" : "Pause"}<span className="sr-only"> animation</span></button>}
      </figcaption>
    </figure>
  );
}
