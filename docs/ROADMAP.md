# Roadmap

## Shipped in v2.7.0

- Phase 1 improved reliability and conversion diagnostics and introduced Advanced Smart Paste and the Document Inspector.
- Phase 2A established the canonical document store, migration, local image asset handling, and durable recovery.
- Phase 2B added the library, independent Markdown and Word tabs, session restoration, and command palette.
- Phase 2B.1 integrated the approved design into production and added per-document Edit, Split, and Preview modes.

Original phase briefs and verification are indexed in [History](history/README.md). Current behavior is documented in [Architecture](ARCHITECTURE.md) and [Design](DESIGN.md).

## Shipped in v2.8.0

Phase 2C adds projects, portable project archives, and publishing presets. It builds on the existing document library and export pipeline. See [Architecture](ARCHITECTURE.md#projects-and-publishing).

Phase 3 adds LaTeX Studio with multi-file documents, CodeMirror editing, optional Tectonic builds, PDF.js preview, source ZIPs, and Phase 2C project archive integration. Next work includes source-to-PDF navigation backed by SyncTeX. [LaTeX Studio architecture](ARCHITECTURE.md#latex-studio)

Phase 4 adds opt-in AI Studio with provider profiles, text chat, explicit context approval, and reviewable changes in the three editors. The first release limits in-place edits to conservative structural boundaries. [AI Studio architecture](ARCHITECTURE.md#ai-studio)

## Phase 5 release candidate work

Agent integrations add a scoped Windows local API, CLI, MCP over stdio, Chromium Web Clipper, and desktop review and activity. The Assistant adds a resizable dock and response-local errors. Test installed upgrades, the registered browser bridge and compatibility with target MCP clients before distribution. [Integration guide](INTEGRATIONS.md)

## MdFlow Bridge local milestone

1. Family storage, independent content fingerprints, and six local conversion adapters.
2. Linked workspace switching, reviewed updates and conflicts, Template Studio, and version 3 project archives.
3. Source-mapped Visual LaTeX, Word package fidelity checks, and production verification.

Cross-format automatic merges, native Word cover and multisection reproduction, and broader LaTeX macro-aware Visual editing remain follow-on work. See [Bridge architecture](ARCHITECTURE.md#mdflow-bridge) and the [verification report](BRIDGE-VERIFICATION.md).

Native Word Edit projects formatting from the current DOCX into the shared editor and saves supported text and formatting changes back to the package. Page View is the read-only print reference. Fields, equations and other complex Word objects remain protected. [Support and boundaries](UNIFIED-WORD-EDITING.md)

Unified Studio makes common Word controls visible, adds an optional Inspector and connects zoom and navigation to the current Page View. Version 4 project archives and native Word duplicates retain both the current native package and the imported original.

Phase 7 adds a shared navy and light desktop identity, a continuous navigation shell, project collections, document-type filters and a grid view. Editor panes, Word Page View, Template Studio, Converter, settings and reviews use the same surface and control styles.
