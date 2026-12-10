# Unified Word editing

**Edit** uses the shared Tiptap workspace for MdFlow-created and imported Word files. **Page View** is read-only. Imported DOCX exports and Word-rendered Page View use the current package. The Design menu opens Template Studio. Applying a template to a native import still creates a reviewed styled copy. History can restore the imported DOCX and download the native revision displaced by the restore.

## Authority and saves

The editor projects a validated DOCX into the existing Word schema. Projected paragraphs and inline runs carry source identities tied to a package hash. A transaction check rejects changes that cross protected content or require a native operation the writer does not implement. One Tiptap history handles typing, formatting, Undo and Redo. A remembered tab retains its history while open. Reopening reads the saved package and starts a fresh editing history.

The save queue compiles the editor's current state relative to the immutable package used to open the tab. Python verifies the hash, source positions and editable XML boundaries. The patch writer updates affected Word structures, then Pandoc derives the semantic HTML for conversion and legacy clients. The existing IndexedDB revision check commits the native package, semantic draft and assets together. A failed save keeps the editor state available. Export can retrieve the validated current DOCX even when local persistence is unavailable. Remember Draft keeps its existing session-only and purge behavior.

## Supported operations

| Area | Native editing | Preservation boundaries |
| --- | --- | --- |
| Paragraphs and text | Typing, replacing and deleting text across ordinary runs, headings and ordinary paragraph splits/joins, font family and size, emphasis, color, alignment, spacing and indentation | Existing run properties are copied for retained text. Simple outer comments and bookmarks remain anchored. Sections and complex in-paragraph constructs remain protected. |
| Tables | Text editing in supported cells. Row and column changes and width updates on simple, rectangular top-level tables | Complex and merged grids retain their structure. |
| Images | Insert local PNG/JPEG images and resize supported inline images. An ordinary paragraph can serve as a caption | Floating and composite drawings remain protected. The export keeps unrelated media and relationships. |
| Lists, fields and other Word objects | Text in mapped list paragraphs is editable. Existing unsupported wrappers remain in the package | List conversions, arbitrary hyperlinks, footnote bodies, equations, custom sections and objects need Word for structural edits. |

Word print layout and editor line wrapping can differ. Native Page View uses the existing Word renderer. If that renderer is unavailable, the user can choose an explicitly labeled approximate layout. New MdFlow documents and independent legacy drafts keep their existing HTML storage and generated-export path. Legacy semantic history entries can open as recovered copies without replacing a native package.

## Unified Studio

Edit and Page View share a zoom control. Page View enables navigation and reports a page count once it has opened the current PDF. Changing a revision clears its previous PDF while the replacement is prepared. The optional Inspector shows document setup, the current revision, selection styles and existing Design and Bridge actions. Complex native structures stay protected. The toolbar indicates where a command is unavailable.

The Word canvas opens at Fit width. Numeric zoom changes the screen scale without changing document styles or exported dimensions. The toolbar reports mixed fonts, sizes, styles, alignments and inline emphasis for selected text. Page View uses the rendered paper dimensions and loads nearby pages on demand. The fallback renders a semantic projection of the current DOCX and labels its pagination approximate.

Project archives with a native Word attachment use manifest version 4. The saved editor projection, current package and imported original travel together. Identical package bytes are stored once by SHA-256. Import validates both levels of the archive, checks package hashes and assigns new document, family and project IDs in one transaction. Opening an imported document rebuilds its editing map from the current package. Versions 1–3 retain their existing readers. The 32 MiB expanded project limit still applies. Export individual DOCX files when a full-fidelity project exceeds that limit.

Duplicating a native Word document copies its current package, original and matching projection. The copy starts an independent revision and recovery history. Archive and duplicate operations retain the restore-original baseline, while transient Undo history and the separate pre-restore download are specific to the source document.

## Implementation entry points

- [word-editor.js](../app/web/word-editor.js), [word-sync.js](../app/web/word-sync.js) and [word_native.py](../app/word_native.py) define the editing schema, projection and transaction checks.
- [word_page_edit.py](../app/word_page_edit.py) and [app.py](../app/app.py) validate and apply the package batch.
- [editor.js](../app/web/editor.js), [workspace-documents.js](../app/web/workspace-documents.js) and [page-view.js](../app/web/page-view.js) coordinate the editor, save queue, export and render.
- [word-studio.js](../app/web/word-studio.js) connects the inspector, zoom and page navigation to the shared workspace. [project-archive.js](../app/web/project-archive.js) and [project_archive.py](../app/project_archive.py) transport and validate the native attachments. [document-storage.js](../app/web/document-storage.js) keeps the native attachments and editable projections in the same archive and duplicate transactions.
- [test_word_native.py](../tests/test_word_native.py) exercises native patches and package-preservation checks.

## Verification

- Edge exercised shared typing on new and imported Word documents, mixed-run replacement, editing a native table cell, inserting an image, closing and reopening, native export, and approved restoration of the imported DOCX.
- WebView2 exercised the term paper at 100%, 125%, and 150%, including keyboard Undo and Redo, persistence, and Word-rendered Page View. The compact dark-mode run also exercised reduced motion and forced colors.
- The term-paper export changed only `word/document.xml`. The other 27 ZIP parts matched byte for byte. The title's comment start, end, and reference IDs survived the edit.
- The Python suite passed 50 tests. The JavaScript suite passed 46 tests, including the Chrome and Edge fixtures and native save-failure recovery. The production frontend build passed.

Screenshots are local under `.qa/phase6/`. The earlier modal workflow is captured under `.qa/native-word-fidelity/`.

### Unified Studio verification

- The Python suite passed 51 tests. The JavaScript suite passed 46, including Chrome and Edge browser fixtures. The production frontend and Clipper builds passed.
- The staged production Windows host ran with isolated WebView2 profiles at 100%, 125% and 150% using controlled viewport scale. Light, dark, compact layout, keyboard focus, reduced motion and forced colors were exercised. The Word renderer showed four pages for the academic document. A simulated unavailable Word renderer exercised the labeled approximation.
- The academic archive reimported in a fresh profile with the current native revision and Restore Original. The original and current archive packages matched the source bytes. Duplication retained the current package in both remembered and session-only operation. The title edit retained all 27 unrelated ZIP parts and the comment and bookmark anchors.
- The synthetic Word fixture exercised mixed selection indicators, native table text and image insertion. Opening Template Studio from the Inspector and approving a template created an independent styled copy. The original still opened in the native editor.
- A representative 100% run reached the workspace in 3.78 s. Typing reached the next animation frame in 32 ms and reported saved in 1.17 s. An expanded 10,841-word academic fixture reached the next frame in 46 ms and reported saved in 1.34 s. These are individual WebView2 measurements on the local machine. Save timing includes the autosave delay.

Local screenshots and verification artifacts for Unified Studio are under `.qa/phase61/`.
