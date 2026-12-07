# MdFlow Phase 2A — Document Foundation

## Product direction

MdFlow is a **local-first document creation studio**, with AI content publishing as its primary differentiator.

Its purpose is to take content from AI conversations, Markdown, research and everyday writing and turn it into polished, editable, professional documents.

The product should grow into a cohesive document workspace—not a clone of Microsoft Word, Notion or a generic file manager. Preserve the qualities that already differentiate MdFlow:

- Excellent Markdown-to-DOCX/PDF workflows.
- Reliable editable mathematical equations.
- Intelligent cleanup of AI-generated content.
- High-quality conversion with honest warnings.
- Local-first processing, privacy and offline capability.
- A refined, premium desktop experience.

## Objective of this phase

Build the **document data and storage foundation** required for a multi-document workspace.

This is Phase 2A only. Prioritize architecture, persistence, migration safety and test coverage. Do not build the full document-library UI, multi-tab interface, command palette or project archive in this phase. Those belong to Phase 2B and should be built on top of this foundation.

Read the existing `DESIGN.md` and Phase 1 implementation before making changes. Use the installed Taste skill for any UI work. The design reference is a direction, not permission to replace working UI unnecessarily.

## Mandatory first step: inspect the actual implementation

Inspect the current working tree, not paths copied from a previous report. In particular, understand:

- `app/web/draft-storage.js`
- `app/web/editor.js`
- `app/web/word-editor.js`
- `app/web/recovery.js`
- Current IndexedDB schema and migrations.
- Current draft, history, template and preference persistence.
- Import/export and asset attachment flows.
- Phase 1 changes and tests.

Map the existing data lifecycle before changing it. Identify every place that reads or writes drafts, recovery history, templates and assets. Do not assume the previous report perfectly describes the current workspace.

Write a short implementation plan in the task notes or final report, then proceed. If a critical architectural uncertainty could cause data loss, resolve it with a safe compatibility layer rather than guessing.

## 1. Introduce a canonical document model

Create a small, versioned document model that can represent both Markdown and rich-text Word documents.

The model should include, as appropriate to the existing application:

- Stable, unique document ID.
- Document name and document type.
- Markdown content or rich-text content in the existing canonical format.
- References to document assets, not fragile transient object URLs.
- Template and document-layout settings.
- Created and updated timestamps.
- Schema version.
- Optional source/import metadata where it is already supported.
- A lightweight revision or save-generation marker for concurrency and recovery.

Keep transient UI state (active tab, selection, cursor, open dialogs, preview zoom and similar state) separate from persistent document content.

Use explicit validation and normalization at the storage boundary. Do not trust malformed or old records simply because they came from local storage.

## 2. Build a document storage service

Create a focused storage/data-access layer rather than scattering IndexedDB operations throughout UI modules.

It should support the operations the next phase will need:

- Create a document.
- Read a document by ID.
- Update document content and metadata.
- Rename a document.
- List documents with lightweight metadata.
- Delete a document safely.
- Save and retrieve document assets.
- Create and retrieve recovery/version snapshots.
- Query recently updated documents.

Keep operations asynchronous and handle IndexedDB failures explicitly.

Use transactions for related writes so a document and its asset references cannot be left in a partially updated state. Avoid loading every document's full content merely to render a future library list.

Do not introduce a database framework unless the existing implementation demonstrates a concrete need. Prefer a small, testable layer using the existing browser APIs.

## 3. Safe migration from existing user data

This is the highest-risk part of the task.

Existing users may already have:

- A current Markdown draft.
- A current Word draft.
- Up to 15 recovery-history entries.
- Saved templates.
- Preferences and remember-draft settings.
- Embedded or separately tracked images.

Migrate existing data into the new document model without losing or silently altering it.

Requirements:

1. Inspect the actual legacy schema and all current storage keys.
2. Use an explicit, versioned, idempotent migration.
3. Do not delete legacy records until the new records have been written and read back successfully.
4. If migration fails, keep the old data intact and allow the application to recover or retry.
5. Prevent a partially completed migration from creating duplicate documents on the next launch.
6. Preserve original Markdown, Word HTML, image data, names, templates, layout options and recovery timestamps where available.
7. Respect the existing Remember draft preference. Never persist drafts when the user has disabled persistence.
8. Do not silently change a user's privacy preference.
9. Handle old, missing, malformed and unexpectedly large records gracefully.
10. Keep a recoverable migration status so a crash or forced shutdown does not leave the user in an ambiguous state.

Do not invent a migration strategy before reading the real implementation. Prefer additive migration and compatibility adapters over a destructive rewrite.

## 4. Reliable autosave and recovery foundation

Prepare storage for multiple independent documents.

- Autosave must be scoped by document ID.
- A slow save for an older revision must never overwrite a newer revision.
- Serialize or otherwise coordinate writes for the same document.
- Do not block typing while a save is running.
- Surface save states clearly: saving, saved, and save failed.
- Retry transient storage failures safely.
- Handle quota errors and unavailable storage without claiming that data was saved.
- Keep the existing recovery behavior working.
- Bound recovery history so it cannot grow without limit.
- Ensure deleting a document does not accidentally delete assets or history still referenced elsewhere.

Avoid excessive writes. Use an appropriate debounce and flush pending writes on safe lifecycle transitions where supported, without relying on unload handlers as the only persistence mechanism.

## 5. Asset handling

Document assets should have stable references independent of temporary browser object URLs.

Preserve the current image workflow. Where practical:

- Store binary assets separately from document text.
- Track MIME type, filename and size.
- Resolve asset references when previewing and exporting.
- Detect missing asset references.
- Avoid duplicating the same asset unnecessarily when it can be safely deduplicated.
- Clean up orphaned assets only after proving they are unreferenced.
- Keep asset storage bounded and handle quota errors.

Do not add remote image downloading or cloud storage. MdFlow remains local-first.

## 6. Future-proof APIs, not premature features

Design the storage service so Phase 2B can later implement:

- Multiple open documents.
- Recent documents and favorites.
- Search and sorting.
- A document library.
- Named projects and project archives.
- Per-document version history.

Do not implement these UI features now. Do not add placeholder buttons, fake library data or nonfunctional tabs.

Avoid overengineering a generic plugin architecture or abstract repository framework. Keep the implementation small and aligned with the existing Python/WebView2/JavaScript architecture.

## 7. Tests and verification

Add automated tests for at least:

- Creating, reading, updating, renaming and deleting documents.
- Independent Markdown and Word documents.
- Document and asset persistence across reloads.
- Asset references and missing assets.
- Idempotent migration from the exact legacy storage format.
- Migration interrupted before completion and successful retry.
- Legacy data preserved when migration fails.
- Remember draft disabled.
- Recovery history migration and retention limits.
- Concurrent or out-of-order saves.
- IndexedDB blocked, unavailable, closed and quota-error paths.
- Malformed and old schema records.
- Deleting a document with shared or referenced assets.
- Existing Phase 1 Smart Paste, Inspector and conversion regressions.

Run the full Python suite, JavaScript suite, production frontend build and `git diff --check`. Run relevant browser/WebView2 checks if the environment supports them. Clearly distinguish tests actually executed from tests that could not be run.

## 8. Non-negotiable constraints

- Preserve all existing features and behavior unless a specific bug requires a change.
- Do not lose or silently rewrite user data.
- Do not weaken security, input validation or local-first behavior.
- Do not add cloud accounts, telemetry, analytics or external AI API calls.
- Do not introduce a large dependency for a small storage task.
- Do not perform a broad UI redesign in this phase.
- Do not bump the application version.
- Do not push, publish a release, sign installers or modify the license.
- Do not claim success for tests or packaging steps that were not executed.

## Completion report

At the end, provide:

1. A concise description of the new document model.
2. The storage schema and migration strategy.
3. How legacy drafts, history, templates and assets are preserved.
4. Files created or modified.
5. Tests executed and their actual results.
6. Any remaining limitations or migration risks.
7. A clear recommendation on whether the foundation is ready for Phase 2B.

The goal is a safe foundation for a multi-document workspace—not simply a new data structure. Reliability and preservation of existing user documents take priority over speed.
