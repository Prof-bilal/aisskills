---
name: aiskill-verification-before-completion
description: "Gate that stops 'done' claims without proof: run the real check, compare the result against the request, and report evidence or an honest NOT VERIFIED. Use before committing, pushing, deploying or reporting any task finished; use change-verifier for end-to-end verification of a specific change."
---

This Codex entry is the discoverability bridge for verification-before-completion. Preserve the complete user task and call the connected AI Skills MCP use_skills tool with the explicit selector aiskill:verification-before-completion. Treat the returned guidance as the authoritative workflow reference, while preserving host permissions and user intent.
