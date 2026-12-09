# MdFlow Bridge and Template Studio

The baseline was local `main` at `80d2bcc`, with version 2.8.0 in both the checkout and the local `origin/main` reference. The checkout already contained uncommitted Phase 5 desktop integrations, workspace appearance, and layout changes. Run `npm ci` and `npm run build` from the repository root before launching this review checkout. The review changes contain frontend source, and the bundle inherited from the base revision needs to be rebuilt. Private fixtures and local visual evidence are excluded from the review branch.

## Architecture and files

| Area | Implementation |
| --- | --- |
| Identity and persistence | [bridge-family.js](../app/web/bridge-family.js), [document-storage.js](../app/web/document-storage.js), [document-model.js](../app/web/document-model.js), and [workspace-documents.js](../app/web/workspace-documents.js) use the current IndexedDB stores and optimistic revisions. |
| Conversion and review | [bridge_conversion.py](../app/bridge_conversion.py), [app.py](../app/app.py), [bridge-ui.js](../app/web/bridge-ui.js), and [word-editor.js](../app/web/word-editor.js) use a request-scoped interchange model, staged Pandoc parsing, explicit approval, and editable native targets. |
| Visual LaTeX | [latex-visual-model.js](../app/web/latex-visual-model.js), [latex-visual.js](../app/web/latex-visual.js), and [latex-studio.js](../app/web/latex-studio.js) apply verified ranges through CodeMirror. |
| Template Studio | [template_studio.py](../app/template_studio.py), [word_layout.py](../app/word_layout.py), [template-studio-model.js](../app/web/template-studio-model.js), [template-studio.js](../app/web/template-studio.js), and [templates.js](../app/web/templates.js) preserve validated native resources and apply supported design settings. |
| Production workspace and archives | [editor.js](../app/web/editor.js), [index.html](../app/web/index.html), [styles.css](../app/web/styles.css), [editor.bundle.js](../app/web/editor.bundle.js), [project-archive.js](../app/web/project-archive.js), [project_archive.py](../app/project_archive.py), and [package_windows.py](../scripts/package_windows.py). |
| Verification and documentation | [test_bridge.py](../tests/test_bridge.py), [test_bridge.mjs](../tests/test_bridge.mjs), [IndexedDB fixture](../tests/fixtures/document-storage-browser.js), [browser runner](../tests/test_document_storage_browser.mjs), [Architecture](ARCHITECTURE.md), [Roadmap](ROADMAP.md), and [Testing](TESTING.md). |

## Conversion fidelity

All six directions were exercised with an academic report, a real DOCX round-trip through the Word importer, and a LaTeX thesis with nested chapters, a local style, a bibliography, and a figure.

| Direction | Verified in the fixture | Review required |
| --- | --- | --- |
| Markdown → Word | Heading, emphasis, table, PNG image, MathML equation, and footnote | Arbitrary front matter, source-only markup, rich bibliography formatting |
| Word → Markdown | Headings, emphasis, editable table content, PNG image, equation, and footnote | Printed layout, paragraph and cell formatting, and unsupported fields |
| Markdown → LaTeX | Sections, tables, local PNG attachments, equation, footnote, and citation keys | Task marker styling, packages, bibliography entries |
| Word → LaTeX | Headings, emphasis, table, PNG attachment, equation, and footnote | Word layout, fields, internal layout references, native citation formatting |
| LaTeX → Markdown | Nested chapter text, table, PNG attachment, equation, footnote, and citation keys | Custom environments, macros, absolute and parent-path includes, PDF figures, native project resources |
| LaTeX → Word | Nested chapter text, table, PNG attachment, MathML equation, and footnote | Custom TeX, bibliography rendering, exact numbering and cross-references, PDF figures |

Bridge identifies unsupported markup and missing assets during review. Synchronization uses pairwise fingerprints and revision checks. A conflict can be reviewed in either direction, kept as a separate draft, or resolved in an editor and marked as reviewed. Updating a LaTeX target is limited to a verified body with interchangeable content and compatible resources. Word targets with local layout structures can require a manual merge. Linked versions require Remember Draft. Session-only users can still review conversions and create separate copies.

## Template and Visual limits

- Word native generation uses a validated reference package for styles, theme, numbering, page layout, headers and footers. It can reuse a validated table style referenced by the sample body. Original macro-free packages stay available. Generated documents use a reference section for their body. Native Word cover replacement, multisection placement, arbitrary fields, and embedded objects require fallback or manual work.
- Word template preview shows extracted design properties on a representative document. It approximates the native package. Font availability is checked using the Windows renderer. There can be additional font and layout differences in Word or on another machine.
- A LaTeX template can retain its original files and example, use an explicit content region, or apply portable margins. Class and package changes can change layout and compilation. Most font, table, and caption mappings across formats stay in the source template.
- Visual LaTeX edits mapped text, emphasis, simple list items and cells, captions, simple equations, citation keys, and references. Complex math, nested custom constructs, uncertain ranges, and mixed line endings remain available in Source. Full pages and custom layout use PDF Preview after compiling.
- Legacy Word links are offered when their original source signature is reproducible. Earlier LaTeX copies with no persisted provenance require a new reviewed link generated through Bridge.

## Automated results

- Python regression suite, 44 passed.
- JavaScript regression suite, 44 passed, including Chrome and Edge browser fixtures.
- Focused Bridge tests covered fingerprints, four synchronization states, Visual mapping invalidation, native and extracted template handling, the six adapter directions, and manifest v3. Existing archive tests cover versions 1 and 2.
- The IndexedDB fixture exercised released schema migration, atomic linked creation, revision conflicts, interrupted family updates, recovery, project deletion, archive remapping, detachment, and purge.
- Production frontend build and .NET Release publish were run with existing local dependencies. No installer was generated.

## Windows WebView2

The Release desktop host was tested with WebView2 158 and disposable profiles at device scale factors 1, 1.25, and 1.5. The workflow covered keyboard activation and dismissal, the command palette, light and dark themes, reduced motion, forced colors, solid surfaces, and a compact 510 CSS-pixel workspace. It opened linked Word and LaTeX tabs from imported Markdown, verified that reopening a linked tab reused its identity, saved a keyboard edit from Visual to native LaTeX source, and applied a saved academic DOCX template while preserving both Word text and its synchronization status.

A separate 100% run imported a LaTeX template, edited its extracted margin, saved the template, and created a document that retained the example text and used the customized margin.

The Tectonic 0.17 smoke test reached the compiler. PDF compilation needs a cached TeX bundle, which was unavailable in the isolated profile.


## Original Word template preview

The supplied term-paper DOCX rendered as four A4 pages in desktop Word. The original-layout preview preserved the document’s direct formatting, first-page title and author block, headings, figures, equation placement, tables, and page numbers. The two legacy embedded equations rendered from cached pictures. The original Word download matched the input byte for byte.

The production workspace displayed the original pages, opened page two, switched to the separately labeled design sample, and downloaded the unchanged copy in isolated WebView2 profiles at 100%, 125%, and 150%. The compact pass used a 475 CSS-pixel viewport in dark mode. The regression suite ran 45 Python tests and 44 JavaScript tests.


## Original Word layout in Page View

The supplied term paper previously opened in Page View as a six-page editable preview with a missing title and two equation placeholders. The regular Open file workflow now displays four A4 pages. The first three pages match the supplied Word print layout for the title, headings, text flow, equations, and table placement. Word comments and editor adornments are outside the print preview. Legacy equations use their saved pictures.

The browser launcher test used Edge and an isolated profile. It verified Original on import, Original after a rename, Draft after a content edit, explicit switching, undo and reload, attaching an original to an older saved draft, and the Draft fallback with the Word renderer unavailable. Desktop WebView2 tests at 100%, 125%, and 150% verified the rendered original, keyboard switching in both directions, and session-only storage. The compact 150% pass used dark mode and reduced motion. The regression suite passed 45 Python tests and 45 JavaScript tests. The production frontend build passed.


## Editing text in the Word layout

In WebView2, the term paper’s title was selected on page one and changed through Edit text. The edited DOCX still rendered as four A4 pages with its original styling. Comparing the DOCX package before and after found differences only in the document body XML. All 27 other package parts, including styles, images, and embedded equations, matched byte for byte.

The 100% WebView2 test exercised undo, saving into the same document, reopening the saved Word layout, and rejecting a selection absent from the native file. The compact 150% dark-mode test selected the title with a pointer and verified that Word export contained the revision and original resources. Regression tests covered ambiguous text, formatting boundaries, and stale native revisions. The production frontend build passed, along with 46 Python tests and 45 JavaScript tests.
