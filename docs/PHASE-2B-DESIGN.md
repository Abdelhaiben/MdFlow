# MdFlow Phase 2B workspace proposal

## Direction

Use the split workspace as the default on wide windows. Preserve the same document tabs and commands when the writer chooses Edit or Preview. In the Edit view, the writing column gets more space and the document preview leaves the canvas. This keeps a Writer-inspired reading and writing mode available without introducing another workspace.

The moodboard’s most useful idea is the contrast between soft, tinted chrome and clean paper. Keep the Windows title bar and MdFlow icon. Use the existing neutral slate system and blue accent across both appearances. The document itself supplies the texture and color through its content, templates, and attachments.

### Reference decisions

| Reference | Application to MdFlow |
| --- | --- |
| [Apple HIG materials](https://developer.apple.com/design/human-interface-guidelines/materials) | Put translucency on the navigation rail, the shared tab and command bar, and compact floating panels. Use opaque editor, preview and library content surfaces. |
| [Material 3 motion](https://m3.material.io/styles/motion) and [Google’s Material 3 Expressive overview](https://blog.google/products-and-platforms/platforms/android/material-3-expressive-android-wearos-launch/) | Use short transitions for selection and press feedback. Give opening a panel one settling movement. Keep the document stationary while writing, switching templates or updating preview. |
| [Liquid Glass Components](https://github.com/jcm-developer/liquid-glass-components#readme) | Use a translucent tint, CSS backdrop blur, a fine rim, and solid fallbacks. The prototype uses original CSS and existing MdFlow assets. |
| [Marklet](https://github.com/jgruber96/marklet#readme) | Keep outline navigation beside the current document and use quick search to avoid overfilling the toolbar. Give dirty tabs a close confirmation. |
| [MDedit](https://github.com/skanga/mdedit#readme) | Let the active document own Edit, Split or Preview, as well as selection, scroll, preview and export. Keep Close Tab independent from deletion. |
| [Writer](https://writer.computer/) | Give the text a readable measure and keep the interface useful offline. Use familiar file terms and make attachment locations explicit when users import or export. |

## Information architecture

| Area | What belongs there |
| --- | --- |
| Navigation rail | Documents, Recent, Starred and explicitly named projects. Converter and Appearance sit below the library destinations. |
| Shared command bar | Project and document context, Search, Open File, and one primary action. Show New Document in the library and Export in the editor. |
| Open documents | One strip for Markdown and Word tabs. Show a type icon and title, a close action, and a dirty indicator only while changes are unsaved. |
| Library | Sortable rows with name, type, last edit and star. The selected document has a small reading sample and an explicit Open action. Compact windows omit the reading sample and keep Open available on each row. |
| Editor | Edit, Split and Preview are modes of the active document. Outline and Inspector use the same anchored panel and provide actions without shrinking the editor. Template selection sits beside the preview it changes. |
| Footer | Local storage or session status, word count and source position when applicable. Leave file conversion warnings intact and announce failures as text. |

## Interaction states

- **Open and switch.** Selecting an already-open document activates its existing tab. Preserve scroll, selection and layout by document ID. Arrow keys move between focused tabs. Ctrl+Tab switches open documents. Ctrl+K opens searchable documents and commands.
- **Close and recover.** A saved tab closes without deleting its document. An unsaved tab offers Keep Open or Save and Close. Keep the tab and its content available after a failed save. In the production integration, preserve the existing update and close handshake through the Phase 2A autosave adapter.
- **Inspect and publish.** Open the outline or Inspector on demand. Escape closes the panel and returns focus. Keep editable Word export and layout fidelity in the existing converter rather than introducing a second rendering path.
- **Narrow windows.** Collapse the detail preview and shorten command labels before collapsing navigation. At 700 CSS pixels and below, use a navigation drawer and switch between Edit and Preview. Retain each document’s split preference for when the window widens again.
- **Local files.** Keep original import and export paths discoverable. Distinguish document drafts stored by MdFlow from source files opened from disk. Preserve linked image context and portability in the production implementation.

## Material and typography

- **Working surfaces.** Light editor near white and dark editor deep slate. Preview paper stays opaque white in both themes so app appearance does not imply a print style.
- **Chrome.** Cool slate fills with a slight background tint, one hairline rim and restrained depth. The rail and command bar are siblings. Use flat fills on controls inside them. Use solid surfaces when requested or under operating-system accessibility overrides.
- **Type.** Reuse local DM Sans for navigation and controls, Consolas for Markdown source, and the existing template type system on the preview page. Use weight and spacing for hierarchy, with the blue accent reserved for selection and primary actions.
- **Motion.** Use approximately 105–150 ms for press and hover, 170–210 ms for floating panels, and a short ease-out with no bounce. Honor reduced motion. No effects run continuously behind the editing area.

## Prototype boundary

The separately staged Windows prototype uses sample documents and its own browser session. It exercises CodeMirror, the local MdFlow preview and export endpoints, Markdown image references, and actual DOCX import. The Word editing surface demonstrates document layout and tab behavior. Production integration should reuse MdFlow’s full Tiptap editor, Phase 2A storage, and existing recovery and updater behavior. The library, navigation, and tab proposal are ready for review before that integration.

## Windows WebView2 verification

| Effective scale | Workspace viewport | Verified views |
| --- | --- | --- |
| 100% | 1244 × 811 CSS pixels | Light and dark editor and library, focused editing |
| 125% | 996 × 650 CSS pixels | Light and dark editor and library, outline, quick search, opening a real DOCX with a matrix and table |
| 150% | 830 × 541 CSS pixels | Light and dark editor and library, compact layout within the native shell |

The test also set 660 px and 390 px viewport widths in WebView2 to check the collapsed rail and Edit/Preview switch. Keyboard checks covered tab switching, search, Escape focus restoration and split resizing. Reduced motion, forced colors and the solid-surface setting were exercised. The preview and source were opaque in both appearances. The native test verified the local Word export response, including its DOCX signature.

Preview materials, screenshots and the launcher are in the local \`.qa/phase2b-design\` directory. Close the regular MdFlow window before running **Start Design Preview.cmd** because both use the same local conversion port.
