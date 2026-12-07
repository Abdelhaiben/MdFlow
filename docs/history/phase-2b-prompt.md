# MdFlow Phase 2B — Document Library & Multi-document Workspace

## Product direction

MdFlow is a local-first document creation studio, with AI content publishing as its signature workflow.

Its promise is to take AI-generated content, Markdown, research and everyday writing and turn them into polished, editable, professional documents.

Phase 2A established the document foundation. Phase 2B turns that foundation into a real, usable desktop workspace.

The goal is not to clone Word, Notion, AFFiNE or another Markdown editor. Build an original MdFlow experience that combines:
- A calm, premium document library.
- Fast multi-document editing.
- Strong Markdown and Word workflows.
- Reliable local-first storage and recovery.
- A refined Apple-inspired visual language.

## Required reading before implementation

Read these files if present:
- `docs/DESIGN.md`
- `docs/DESIGN-PHASE-2.md`
- `docs/DESIGN-REFERENCES.md`
- `docs/PHASE-2A-PROMPT.md`
- `docs/PHASE-2B-DESIGN.md`
- `.qa/phase2a/verification.md`

Also inspect the actual Phase 2A implementation and current working tree. The verification report may contain details not captured in the user's summary. Do not rely on old line numbers or assumptions.

Use the installed Taste skill as the primary design workflow. Use the provided moodboard image, if available in the repository or task attachments, as visual inspiration—not as a pixel-perfect specification.

## Mandatory preflight

Before editing:
1. Inspect `git status` and the complete Phase 2A diff.
2. Read the Phase 2A verification report and storage API.
3. Identify the canonical document model, storage service, asset API, migration status and recovery behavior.
4. Map the current editor lifecycle: Markdown editor, Word editor, preview, Page View, Inspector, Converter, import and export.
5. Identify current settings and the exact semantics of Remember Draft.
6. Write a concise implementation plan and identify any risk to existing user data.

If the current storage APIs cannot safely support a requested feature, extend them through tested APIs. Do not bypass the storage service or write directly to IndexedDB from UI components.

Do not rewrite the Phase 2A architecture. Build on it.

## Scope and implementation order

Implement in this order. Complete and test each layer before moving to the next.

### 1. Workspace shell and navigation

Create a cohesive application shell with:
- A compact, resizable or otherwise well-behaved navigation sidebar if appropriate to the existing window constraints.
- Clear navigation for All Documents, Recent and Favorites.
- A clear entry point for creating a Markdown or Word document.
- A central document area.
- A restrained toolbar with contextual actions.
- A useful status area for save state and document information.

Use the existing application architecture and navigation patterns where practical. Avoid introducing an entirely new framework.

The workspace should open to a useful home/library view when there is no active document. Preserve sensible startup behavior for existing users and respect current preferences.

### 2. Document library

Build a real library backed by the Phase 2A document storage service.

Required capabilities:
- List all saved documents.
- Show title, document type and last-edited time.
- Search documents by title; add content search if it can be implemented efficiently and without loading every full document into the UI.
- Sort by recently edited, name and creation date.
- Filter or navigate to Recent and Favorites.
- Switch between a clean list and grid/card view if both are useful at the actual window sizes.
- Create a new Markdown document.
- Create a new Word document.
- Open/import existing supported files through the existing import workflows.
- Rename a document.
- Duplicate a document without sharing mutable document state accidentally.
- Delete a document only with a clear confirmation that accurately explains whether deletion is permanent or recoverable.
- Provide polished empty, loading, no-results and error states.

Use lightweight metadata queries for library rendering. Do not load every document body or every image just to show the list.

Recent should reflect actual document activity, not merely library navigation. Favorites must be persisted per document and remain stable across restarts.

Search and sort should be responsive. Debounce text input appropriately. Do not add a heavy search dependency for a modest local document library.

If the current document model lacks a field required for favorites or other metadata, add a safe versioned migration and tests. Do not create a second source of truth in localStorage.

### 3. Multi-document tabs

Build tabs on stable document IDs from Phase 2A.

Required behavior:
- Open multiple Markdown and Word documents at once.
- Opening a document already open should focus its existing tab, not create a duplicate.
- Each tab must maintain independent document content and editor state.
- Switching tabs must not leak text, cursor, selection, preview, scroll position, Word editor state or save status between documents.
- Keep document type visible.
- Display an unsaved/dirty indicator only when appropriate.
- Closing a tab must never mean deleting its saved document.
- Closing a dirty tab must offer a safe, clear choice: save and close, discard unsaved changes, or cancel.
- “Discard” must revert only unsaved in-memory changes to the last successfully persisted version; it must not delete the stored document.
- If saving fails, do not close and imply success. Explain the failure and allow retry or cancellation.
- Provide tab overflow behavior for narrow windows and many open documents.
- Add sensible keyboard navigation between tabs.
- Restore open tabs and active document after restart if this can be done consistently with Remember Draft and existing privacy preferences.

Use a single canonical document state per document ID. Avoid creating separate, competing copies of content in the library, tab manager and editor.

Coordinate autosaves using Phase 2A revision checks. A slow save for an older revision must never overwrite a newer edit. Switching tabs must not cancel or lose a pending save.

### 4. Session and workspace state

Persist workspace UI state separately from document content:
- Open document IDs and their order.
- Active document ID.
- Selected library view and sort.
- Sidebar state if appropriate.

Keep editor-specific ephemeral state separate and persist only what is useful and safe:
- Cursor/selection where supported.
- Scroll position.
- Preview mode.
- Word editor view state.

Respect Remember Draft exactly as implemented. Inspect its existing semantics before changing behavior. Do not silently re-enable persistence, restore data a user intentionally chose not to retain, or resurrect forgotten legacy drafts.

Handle missing/deleted document IDs during session restoration gracefully. A bad session record must not prevent the app from opening.

### 5. Command palette

After library and tabs are stable, add a compact command palette accessible by Ctrl+K (and a discoverable menu action).

Include real actions only:
- New Markdown document.
- New Word document.
- Open/import document.
- Search/open a document.
- Switch to next/previous tab.
- Close current tab.
- Save current document.
- Open Inspector.
- Export current document.
- Toggle library/editor navigation where applicable.

Requirements:
- Keyboard-first navigation.
- Search/filter commands.
- Clear shortcuts and accessible labels.
- Escape closes and restores focus.
- Do not show placeholder commands or actions that are not implemented.
- Avoid conflicts with existing editor shortcuts.

If time or architectural risk is high, ship the library and tabs first and defer the command palette to a small follow-up. Do not compromise core document safety to squeeze it into this phase.

## Visual and interaction direction

Read `DESIGN.md`, `DESIGN-PHASE-2.md` and `DESIGN-REFERENCES.md`. Use Taste.

The desired style is premium, restrained, Apple-inspired:
- Selective translucent glass for navigation, toolbars, tabs, menus and floating controls.
- Opaque, high-contrast Markdown, Word and preview surfaces.
- Calm neutral palette and restrained accent color from existing design tokens.
- Beautiful light and dark modes.
- Strong typography and spacing hierarchy.
- Subtle borders, soft depth and controlled shadows.
- Clean icons and compact, purposeful toolbars.
- Smooth, short transitions that communicate state.

Do not:
- Apply glass to every surface.
- Put document text on translucent backgrounds.
- Overuse gradients, glow, blur, decorative animation or oversized cards.
- Copy another product's exact interface or branding.
- Add controls that do nothing.
- sacrifice readability to match a moodboard.

Motion must respect reduced-motion preferences. Keep solid-surface and increased-contrast fallbacks. Verify Windows WebView2 performance at 100%, 125% and 150% scaling where available.

Before a broad visual rewrite, use Taste to explore and settle the workspace hierarchy and main interaction states. Then implement the actual UI, not a static mockup.

## Data safety and failure handling

This is a document application. Data safety is more important than animation or visual polish.

Test and handle:
- Save in progress while switching tabs.
- Save failure while closing a tab.
- Quota exceeded while autosaving.
- App restart during a pending save.
- Duplicate open requests for the same document ID.
- Document renamed while open.
- Document deleted from another view while open.
- Missing or corrupted workspace session state.
- Missing document or asset references.
- Migration or schema upgrade from existing Phase 2A profiles.
- Remember Draft disabled.
- Recovery snapshot restoration.
- Multiple tabs editing different documents rapidly.

Never show “Saved locally” before the storage service confirms persistence.

Avoid silent data loss. Make errors actionable and preserve recoverable content wherever possible.

## Testing requirements

Add automated tests for:
- Library list uses metadata-only queries.
- Search, sorting, Recent and Favorites.
- Create, rename, duplicate and delete.
- Favorites persistence.
- Open same document twice focuses one tab.
- Independent Markdown and Word tabs.
- Tab switching preserves editor state.
- Dirty close: save, discard and cancel.
- Save failure during close.
- Out-of-order save and revision conflict behavior.
- Session restoration after restart.
- Missing document IDs in session state.
- Remember Draft privacy semantics.
- Command palette actions and keyboard handling, if implemented.
- Existing Phase 1 and Phase 2A regression suites.

Run the full Python suite, JavaScript suite, production build and `git diff --check`. Run browser/Chromium and native WebView2 checks where available. Test realistic documents containing headings, nested lists, tables, equations, code, footnotes and images.

Do not claim a test passed unless it was executed.

## Explicitly out of scope

Do not implement these in Phase 2B:
- Cloud sync, accounts, collaboration or telemetry.
- Remote AI APIs or built-in chatbot.
- Cloud asset storage.
- Project archive format (planned separately).
- OCR or browser extension.
- Plugin marketplace.
- Cross-platform rewrite.
- A new editor engine or large framework migration.

Do not bump the version, push commits, publish a release, sign installers or change the license without authorization.

## Completion report

Provide:
1. Workspace architecture and navigation overview.
2. How library queries and metadata are handled.
3. Tab lifecycle and per-document editor-state strategy.
4. Save, dirty-close and session-restoration behavior.
5. Any storage migrations introduced.
6. Files created and modified.
7. Tests actually executed with results.
8. Browser/WebView2 checks and scaling tested.
9. Known limitations and deferred work.
10. A recommendation for the next milestone.

Do not stop after producing a plan. Implement the scope, test it and fix regressions. If a part is unsafe or blocked by a real architectural limitation, explain that clearly and do not fake it.
