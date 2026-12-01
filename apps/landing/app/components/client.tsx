"use client";

import { useEffect, useState } from "react";

import { installCommand } from "../site";
import { CheckIcon, CloseIcon, CopyIcon, HamburgerMenuIcon } from "./icons";

export function CopyButton({ variant }: { variant: "chip" | "button" }) {
  const [label, setLabel] = useState<string | null>(null);

  async function copy() {
    try {
      await navigator.clipboard.writeText(installCommand);
      setLabel("Copied");
    } catch {
      setLabel("Copy failed. Select the command and copy it.");
    }
    window.setTimeout(() => setLabel(null), 2500);
  }

  if (variant === "chip") {
    return (
      <button className="install-chip" type="button" onClick={copy}>
        <span className="prompt" aria-hidden="true">$</span><code>npm install -g <span className="nowrap">@prof-bilal/aiskills@beta</span></code><span className="copy-state" aria-live="polite">{label === "Copied" ? <CheckIcon /> : <CopyIcon />}{label ?? "Copy"}</span>
      </button>
    );
  }

  return (
    <button className="button button-primary" type="button" onClick={copy}>
      {label === "Copied" ? <CheckIcon /> : <CopyIcon />}
      <span aria-live="polite">{label ?? "Copy install command"}</span>
    </button>
  );
}

export function NavMenu({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button className="menu-toggle" type="button" aria-expanded={open} aria-controls="nav-links" onClick={() => setOpen(!open)}>
        <span className="sr-only">Toggle navigation</span>
        {open ? <CloseIcon /> : <HamburgerMenuIcon />}
      </button>
      <div id="nav-links" className={`nav-links ${open ? "nav-links-open" : ""}`} onClick={() => setOpen(false)}>
        {children}
      </div>
    </>
  );
}

export function NpmDownloads() {
  const [downloads, setDownloads] = useState<number | null>(null);

  useEffect(() => {
    let active = true;
    fetch("/api/npm-downloads")
      .then((response) => (response.ok ? response.json() : null))
      .then((data: { downloads?: number } | null) => {
        if (active && typeof data?.downloads === "number") setDownloads(data.downloads);
      })
      .catch(() => undefined);

    return () => {
      active = false;
    };
  }, []);

  return (
    <a className="npm-stat" href="https://www.npmjs.com/package/@prof-bilal/aiskills" target="_blank" rel="noreferrer">
      <span className="npm-badge">npm</span>
      <span><b>{downloads === null ? "—" : new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(downloads)}</b> downloads</span>
    </a>
  );
}
