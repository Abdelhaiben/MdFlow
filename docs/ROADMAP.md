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
