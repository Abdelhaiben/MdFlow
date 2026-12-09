# Production design

MdFlow is a local workspace for writing, organizing and publishing documents on Windows. Use the installed Taste skill for meaningful interface changes. Review the production app alongside the design history and exercise the affected workflow in WebView2. [Design history](history/README.md) · [Testing](TESTING.md#verification-checkpoints)

## Startup and appearance

- Open the native window with the MdFlow document-layer mark and the current startup step. Let the layers settle once, using the final still frame when Windows disables client-area animations. Reveal the workspace as soon as it becomes interactive. Show a retry or exit action if startup fails.
- Keep the Windows caption, window controls and system behavior. Match the caption and renderer background to the last appearance, with a system fallback. Keep startup appearance preferences separate from drafts.
- Use cool slate surfaces, the local UI font and the blue accent. Reserve translucent materials for window chrome and floating controls. Keep document content, paper, settings and reviews opaque. Use short transitions and preserve visible focus, reduced motion, solid surfaces and Windows forced colors.

## Navigation and workspace

- The rail serves Documents, Recent, Favorites, Projects, Converter and Settings. New document and the tab strip’s plus button open the same format chooser. Open file imports existing content. Ctrl+K finds documents and commands, including direct editor entry. Document Find searches the active editor.
- Keep the sidebar compact and collapsible, with a drawer at narrow widths. Sidebar and toolbar density are independent preferences. Focus mode keeps the current editor view and a persistent exit button. Escape dismisses a transient panel first where applicable. Ctrl+Shift+F11 also toggles Focus.
- Settle workspace geometry once when collapsing the rail, entering Focus or docking the Assistant. Animate the affected chrome with translation or opacity. Keep editor contents still. Use approximately 120 ms for controls, 185 ms for dialogs and menus, and 220 ms for chrome movement.
- Show only open documents in tabs. Keep project context visible and support keyboard navigation through overflow. Keep common editing controls visible and put contextual actions near the selection. Preserve document fonts, preview paper and print layout across window widths.
- Markdown uses Edit, Split and Preview. Keep Find and Format within reach and label conversion to Word explicitly. Outline, Inspector and Assistant are on-demand surfaces. Word uses Edit and Page View, with a direct return to Edit from an empty preview. Keep common formatting in the toolbar and table tools contextual.
- Keep the Assistant floating at widths where a dock would squeeze the editor and preview. At wide widths it can dock and be resized by dragging the edge or using the keyboard-operable width control. Keep exact context review, provider and locality, Stop, errors, partial replies and the reviewed edit visible where needed.

## Library and projects

- Rows show type, name, project, last edited time and local save state. On wide layouts, clicking a row previews its local excerpt. Double-click or Enter opens it. Compact rows open directly when selection is inactive. Use the row actions for rename, duplicate, move, favorite and delete.
- Support checkbox selection, Ctrl+click, Shift+range and selecting all visible results. Show the count and batch actions only during selection. Clear selection when the view or filter changes and announce the change.
- Keep closing a tab, deleting a draft and removing a project distinct. Review the exact count and names before a bulk removal. Draft deletion keeps external files and existing recovery versions. Removing a project unassigns its documents. Durable bulk operations validate revisions and apply membership or deletion in a single transaction.
- Explain session-only drafts and offer a direct route to the local storage preference. Never enable Remember draft automatically.

## Publishing and dependencies

- Settings has General, Editor, Publishing, LaTeX, AI Studio, Integrations, and Updates and About categories. Use a category picker on narrow screens and one main scroll region. Save detailed forms and confirmations for specific actions.
- Templates control document styling. Publishing presets combine reusable styling and export settings. Export opens document-specific publishing options. In Converter, keep the file queue, output format, warnings and Convert action connected.
- Template Studio opens imported Word pages in the original print layout when desktop Word can render a safe preview. Keep the design sample separately labeled and show its fallback status. Offer an unchanged Word copy near the preview and keep the editable MdFlow draft action distinct.
- Open a newly imported DOCX in Original Page View. After a content or layout edit, open Page View in Draft and keep Original available in the same control. Offer to attach an original DOCX for older imports and keep Draft within reach when Word cannot render the original.
- In Word Page View, keep Edit text available while the user scrolls native pages. Prefill the selected words and let keyboard users type the words directly. Show the revised Word pages after saving, offer Undo text edit for the last change, and explain when a selection is ambiguous or spans formatting the editor cannot safely change.
- LaTeX opens for editing before a compiler is available. Settings → LaTeX owns detection, executable selection and engine testing. Offer official download instructions and the native executable picker. The engine test verifies the binary and required options. A successful build verifies the required cached resources for that source.
- Compile offline by default, ask before downloading resources for a single build, and retain imported-source trust confirmation. Keep Compile, Cancel, Problems and setup reachable. Distinguish build failures, stale PDFs and preview rendering errors. Keep the last successful PDF available and clearly marked when stale.

## Integrations and reviews

- Settings → Integrations keeps Clients, Requests, Activity and Setup together. Pairing groups explicit read, edit and publish permissions and explains scope and expiry. Keep revocation easy to find and reviews specific about client, operation, target and changes.
- The Web Clipper captures only after a user gesture. Open captures in a formatted, inert preview with optional Markdown editing. Render links and images without loading external resources. Keep source attribution editable, surface omissions and connection recovery, and keep Copy and Download available. Sending a capture always goes through the desktop review.

The workspace shell and styles live in [index.html](../app/web/index.html) and [styles.css](../app/web/styles.css). Published document styling lives in [document.css](../app/web/document.css). The native startup and caption are in [DesktopWindow.cs](../desktop/DesktopWindow.cs), [StartupView.cs](../desktop/StartupView.cs) and [WindowAppearance.cs](../desktop/WindowAppearance.cs).
