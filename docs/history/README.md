# Historical references

These originals record decisions and acceptance criteria for completed phases. Current engineering instructions live in the [root guide](../../AGENTS.md). Old paths, scope, and draft requirements in the originals reflect when they were written.

| Phase | Original documents | Verification |
| --- | --- | --- |
| Phase 1 | [Implementation brief](phase-1-prompt.md), [initial design direction](design-direction.md) | Local `.qa/release-audit-final/phase-1-audit.md` |
| Phase 2A | [Storage brief](phase-2a-prompt.md), [workspace design direction](design-phase-2.md) | Local `.qa/phase2a/verification.md` |
| Phase 2B | [Workspace brief](phase-2b-prompt.md), [design brief](design-phase-2b.md), [reference research](design-references.md), [prototype proposal](phase-2b-design-proposal.md) | Local `.qa/phase2b-verification/verification.md` and approved prototype in `.qa/phase2b-design/` |
| Phase 2B.1 | [Production design](../DESIGN.md), [integration commit](https://github.com/Abdelhaiben/MdFlow/commit/2dad3a2122fd718243f366d2a95f605b64a0c66b) | Local `.qa/phase2b1-verification/verification.md` indexes the ten production states at three WebView2 scales. |
| v2.7.0 | [Release notes and Windows downloads](https://github.com/Abdelhaiben/MdFlow/releases/tag/v2.7.0) | [Branch checks](https://github.com/Abdelhaiben/MdFlow/actions/runs/47672505787) and [Windows packaging and setup checks](https://github.com/Abdelhaiben/MdFlow/actions/runs/47672505722) |

The `.qa/` paths refer to evidence on the original verification machine. Clones have the tracked documents and the linked GitHub evidence. Keep local profiles, packages, and fixture documents outside Git.
