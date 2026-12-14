---
name: aiskill-multi-agent-research
description: "Runs research as a team: splits a question into independent sub-questions, gives each fresh worker agent a scoped brief, dispatches them in parallel and merges their findings with duplicate and gap control. Use when a question needs many sources or independent angles and subagents are available; use deep-researcher for a single-thread question."
---

This Codex entry is the discoverability bridge for multi-agent-research. Preserve the complete user task and call the connected AI Skills MCP use_skills tool with the explicit selector aiskill:multi-agent-research. Treat the returned guidance as the authoritative workflow reference, while preserving host permissions and user intent.
