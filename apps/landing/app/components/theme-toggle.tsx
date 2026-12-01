"use client";

import { MoonIcon, SunIcon } from "./icons";

export function ThemeToggle() {
  function toggle() {
    const root = document.documentElement;
    const current = root.dataset.theme ?? (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
    const next = current === "dark" ? "light" : "dark";
    root.dataset.theme = next;
    try {
      localStorage.setItem("theme", next);
    } catch {
      // Storage can be blocked; the choice then lasts until the page is reloaded.
    }
  }

  return (
    <button className="theme-toggle" type="button" onClick={toggle} title="Switch light or dark mode">
      <MoonIcon className="theme-moon" />
      <SunIcon className="theme-sun" />
      <span className="sr-only">Switch light or dark mode</span>
    </button>
  );
}
