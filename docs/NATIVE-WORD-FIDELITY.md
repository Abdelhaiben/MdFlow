# Native Word fidelity

## Editing and package ownership

Open a DOCX to see **Original Word Design** in Edit. Choose a text run to replace its text or change font, size, color, bold, italic, underline, strike, or paragraph alignment. **Save edit** commits the native Word package alongside the semantic draft. **Undo edit** restores the previous native revision and is available after reopening a remembered draft. Word export returns the current DOCX package.

The original bytes and the current revision use the existing document-state record. A patch verifies the package SHA-256, the paragraph and run positions, and the original run text. The native document and its semantic draft share the existing optimistic IndexedDB transaction. Session-only documents keep their packages in memory. Verified earlier imports can open in native Edit. Earlier drafts with independent changes keep their existing editor state.

Pandoc continues to supply the semantic editor and cross-format conversion. Bridge can compare native Word documents and create linked representations or separate copies. Updating an existing native Word target requires a manual merge. Template Studio reviews the selected design and applies it to a separate styled copy when the source uses Original Word Design. The styled copy uses the semantic body and inherits its fidelity limits.

## Formatting support

| Area | Native Edit | Word Page View and DOCX |
| --- | --- | --- |
| Paragraphs and headings | Alignment, outline hierarchy, common style inheritance, direct indents, spacing and line height. Basic decimal and bullet numbering. | Word supplies complete pagination, numbering and paragraph layout for supported packages. |
| Text | Font, mixed sizes, emphasis, underline, strike, RGB color and highlights. Scoped editing changes one mapped run and can update its paragraph alignment. | Changes apply to the native run and paragraph. Other run properties and package parts are retained. |
| Tables | Grid widths, direct borders and shading, basic table style properties, row height, header rows, cell margins, horizontal and vertical spans, and vertical alignment. | Full table definitions and original style resources travel with the DOCX. |
| Figures | Embedded PNG and JPEG, inline sizing, caption text, and simple left or right float wrapping. | Relationships, artwork and positioning remain in the package. Word renders supported anchors and cached legacy equation images. |
| Pages | Section paper size, margins and orientation, explicit page breaks, and basic header and footer previews. The browser lays out content within each section. | Word supplies the printed page breaks, page numbers and placement. |

Native Edit is a browser projection. Line wrapping can differ with installed fonts and Word layout rules. Browser sheets represent explicit sections and breaks. Advanced automatic pagination, repeated headers and footers, first and odd/even page variants, dynamic fields, arbitrary anchoring, multicolumn flow, table conditional styles, list numbering variants, revision markup, embedded objects, charts and equations are handled by the package or Page View. Supported Word fields are evaluated only in the existing safe preview pipeline.

Native Edit covers text and run formatting. Structural table, figure and section edits and protected ranges require Word. Project archives and editable duplicates retain their existing semantic format and exclude the retained native package. Export the DOCX to move its full layout independently.

## Verification

- The synthetic DOCX fixture exercises mixed inline styling, paragraph layout, table borders and merged cells, images, a caption, wrapping, sections, headers, a page-number field and an explicit page break. The tests verify stale edit rejection, signature protection, and package preservation.
- Edge exercised native import, text and format changes, reopening, package export, undo and confirmed template application to a styled copy.
- Windows WebView2 at 100%, 125%, and 150% exercised native Edit and Word-rendered Page View using the supplied academic DOCX. The edited title rendered as part of the four-page A4 document. Package comparison found changes only in `word/document.xml`. The other 27 parts matched byte for byte.
- The production frontend build passed. All 48 Python tests and 45 JavaScript tests passed, including the Chrome and Edge browser fixtures.

Local comparison screenshots are in `.qa/native-word-fidelity/`. The set includes the supplied Word reference, native Edit before and after the change, and Word-rendered Page View.

## Source changes

- Native model and package mutation in [word_native.py](../app/word_native.py), [word_page_edit.py](../app/word_page_edit.py), and [app.py](../app/app.py).
- Native Edit, editor mode, and export in [word-native.js](../app/web/word-native.js), [word-editor.js](../app/web/word-editor.js), [word-original.js](../app/web/word-original.js), [editor.js](../app/web/editor.js), [page-view.js](../app/web/page-view.js), [index.html](../app/web/index.html), and [styles.css](../app/web/styles.css). The local frontend bundle was rebuilt.
- Integration in [template-studio.js](../app/web/template-studio.js), [bridge-ui.js](../app/web/bridge-ui.js), and [package_windows.py](../scripts/package_windows.py).
- Fixtures and checks in [native_word.py](../tests/fixtures/native_word.py), [test_word_native.py](../tests/test_word_native.py), and [document-storage-browser.js](../tests/fixtures/document-storage-browser.js).

No source files were removed.
