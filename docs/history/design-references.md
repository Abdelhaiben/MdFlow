# MdFlow — Design References & Visual Research

**Research checked:** 6 December 2026

**Purpose:** Reference material for Taste and the coding agent when designing MdFlow's next workspace iteration.

**Product direction:** A local-first document creation studio, with AI content publishing as its signature workflow.

This document is a research supplement to `DESIGN.md` and `DESIGN-PHASE-2.md`. It does not replace either document, and it does not replace the Taste skill.

## Executive recommendation

Use a **hybrid reference**, not one application's design copied wholesale:

1. **Apple Human Interface Guidelines — Materials** for the principles behind selective glass and clear separation between navigation chrome and content.
2. **Google Material 3 Expressive** for motion principles, expressive but controlled interaction feedback, and adaptive component thinking.
3. **Liquid Glass Components (GitHub)** as a practical web/CSS implementation reference for accessible glass surfaces, tokens, spring-like interaction and fallbacks.
4. **Marklet, MDedit and the Svelte/Tauri Markdown editor** for concrete desktop editor patterns: tabs, document navigation, outlines, focus mode, command palette, recovery and rich Markdown.
5. **Writer (Reddit community discussion)** for recent user feedback around a clean local-first Markdown workflow and keeping files accessible on disk.

For MdFlow, the best combination is:
- Marklet/MDedit-style editing and navigation patterns.
- A calm Writer-like writing experience.
- Apple-style restraint in the material layer.
- Google-inspired motion only where it improves feedback.
- MdFlow's own identity, typography, color tokens and document-first workflows.

Do not make MdFlow look like a direct clone of any reference.

---

## 1. Authoritative visual and motion guidance

### Apple Human Interface Guidelines — Materials

URL: https://developer.apple.com/design/human-interface-guidelines/materials

Use this as the primary authority for the *principles* of the Apple-inspired glass direction.

Important guidance to apply:
- Treat Liquid Glass as a distinct functional layer for navigation and controls.
- Keep the content layer visually separate.
- Use glass sparingly; don't apply it to every panel.
- Prefer a more legible, regular material for sidebars, alerts and popovers containing text.
- Reserve highly transparent treatments for visually rich backgrounds.
- Preserve legibility when the background changes.
- Support accessibility settings that reduce transparency or increase contrast.

**MdFlow translation:**
- Glass may be used for the app toolbar, navigation sidebar, tab strip, floating command palette, popovers and compact inspector controls.
- Keep the Markdown editor, Word page, PDF preview and dense document content opaque.
- Avoid glass-on-glass stacking.
- A solid-surface appearance must remain available and look intentional.
- Do not attempt native desktop-background transparency just to imitate macOS.

Related Apple overview:
https://developer.apple.com/documentation/technologyoverviews/adopting-liquid-glass

### Google Material 3 Expressive

URL: https://m3.material.io/

Official motion overview:
https://m3.material.io/styles/motion/overview/how-it-works

Google announced Material 3 updates at Google I/O on 19 May 2026. The current design direction includes expressive components, flexible typography, adaptive components and a motion-physics approach.

Use it for:
- Consistent motion behavior across controls.
- Clear distinction between standard utility motion and more expressive moments.
- Tactile selection feedback.
- Toolbars, split buttons, segmented controls and progress states.
- Adaptive layout thinking as the app window is resized.

**MdFlow translation:**
- Use restrained spring-like feedback for tab selection, segmented controls, toggles and floating menus.
- Use quiet, short transitions for ordinary document operations.
- Save expressive motion for meaningful state changes, not every hover.
- Do not import Android Compose components or dependencies into the WebView2 application. Translate the motion principles into the existing CSS/JavaScript stack.

---

## 2. Practical glass implementation reference

### Liquid Glass Components — GitHub

Repository:
https://github.com/jcm-developer/liquid-glass-components

Live demo:
https://jcm-developer.github.io/liquid-glass-components/

Why it is relevant:
- Web-native CSS and optional vanilla JavaScript.
- Component examples for surfaces, buttons, toolbars, tabs, segmented controls, sidebars, modals and popovers.
- Design tokens for tint, blur, rim and refraction.
- Spring-like interaction examples.
- Documented reduced-motion, reduced-transparency, increased-contrast and forced-colors fallbacks.
- No framework dependency is required to inspect or learn from the implementation.

**How to use it:**
- Treat it as a reference and selectively borrow ideas or small, reviewed snippets.
- Inspect its token and accessibility guidance before implementation.
- Do not add the entire repository as a runtime dependency by default.
- Do not install its AI skill as a replacement for Taste. Taste remains the design workflow.
- Avoid strong refraction, chromatic fringes and pointer-reactive sheen in the document editor. They are likely too decorative and could distract from writing.
- Keep glass on the chrome layer only.

Repository README:
https://github.com/jcm-developer/liquid-glass-components#readme

This is a small community project, not an Apple-endorsed implementation. Review the code, license and browser behavior before adopting any snippets.

---

## 3. Desktop editor and workspace references

### Marklet — GitHub

Repository:
https://github.com/jgruber96/marklet

Why it is relevant:
- Desktop Markdown editor for Windows and macOS.
- Live preview and rich editing.
- Folder workspace and file tree.
- Tabs with unsaved indicators and close protection.
- Document outline.
- Command palette and quick-open.
- Focus mode.
- Smart editing, drag-and-drop, image paste and crash recovery.
- Light/dark themes and keyboard-driven workflows.

Study:
- How much space the editor receives.
- How tabs and unsaved states are communicated.
- How the folder tree and outline coexist.
- How keyboard actions are exposed without filling the toolbar with buttons.
- How focus mode reduces visual noise.

Do not copy its visual identity or assume its architecture is appropriate for MdFlow. It is a UX-pattern reference.

### MDedit — GitHub

Repository:
https://github.com/skanga/mdedit

Why it is relevant:
- Multi-document tab behavior.
- Per-document editor, preview, selection and scroll state.
- Tab context menus and reopen-closed-tab behavior.
- External file-change handling.
- Table of contents, reader controls and export options.
- Light/dark themes and local-first behavior.

Study its tab lifecycle and per-document state behavior when designing Phase 2B.

### Modern Tauri + Svelte Markdown editor — GitHub

Repository:
https://github.com/ethemdemirkaya/markdown-editor

Why it is relevant:
- Multi-tab and session restore.
- Autosave and crash recovery.
- Command palette and find/replace.
- Outline navigation.
- KaTeX and Mermaid.
- Rich Markdown editing and export.

Study the feature organization and the way editor capabilities fit into a relatively compact desktop app. It is a smaller project, so treat it as an implementation example rather than a proven product benchmark.

### Writer — recent Reddit community discussion

Reddit discussion:
https://www.reddit.com/r/macapps/comments/1xcwx2a/writer_localfirst_desktop_markdown_editor/

Project:
https://writer.computer/

The discussion was posted in October 2026. Participants praised the app's speed and clean interface. The discussion also surfaced a useful local-first expectation: users want to open an existing folder of Markdown files, keep those files usable elsewhere, and understand where images are stored.

Study:
- Its clean writing presentation.
- The balance between editor, preview and toolbar.
- Its local-file-first product philosophy.
- The community's questions about portability, linked images and external file changes.

Treat Reddit comments as qualitative feedback, not representative user research.

### Very recent community project: Jotiva

Reddit post:
https://www.reddit.com/r/SideProject/comments/1yd9zyb/github_lin037jotiva_an_opensource_markdown_editor/

GitHub:
https://github.com/lin037/jotiva

Posted on 5 December 2026. Interesting ideas include window-attached notes, local-first Markdown, offline AI filing, Mermaid diagram handling and multi-column PDF export.

It is too new to treat as a validated visual benchmark. Use it as an emerging product-idea reference only.

---

## 4. What MdFlow should borrow

| MdFlow area | Reference | What to learn |
|---|---|---|
| Glass material | Apple HIG + Liquid Glass Components | Selective glass, material hierarchy, legibility and fallbacks |
| Motion | Google Material 3 Expressive | Consistent, purposeful, tactile feedback |
| Main editor | Marklet + Writer | Calm writing surface and low visual noise |
| Document tabs | MDedit + Marklet | Independent state, dirty indicators and close behavior |
| Navigation | Marklet + AppFlowy | Clear sidebar hierarchy and document discovery |
| Command palette | Marklet + MDedit | Keyboard-first access to commands and open documents |
| Rich Markdown | Craft Markdown + modern Tauri editor | WYSIWYG, outline, equations and diagrams |
| Local-first expectations | Writer Reddit discussion | File portability, linked-asset clarity and external-change handling |

Additional references:
- Craft Markdown: https://github.com/Felictycf/craft-markdown-editor
- AppFlowy: https://github.com/AppFlowy-IO/AppFlowy
- Google Material 3: https://m3.material.io/

## 5. MdFlow-specific design rules

### Keep the document as the hero
The page, Markdown source or rich-text content must remain the most readable and visually stable area. Application chrome should support the document, not compete with it.

### Use glass with restraint
Good candidates:
- Sidebar.
- Top toolbar.
- Tab strip.
- Command palette.
- Menus and popovers.
- Compact contextual inspector controls.

Keep opaque:
- Markdown editor.
- Word page.
- Document preview.
- Dense tables and long-form content.

### Keep motion purposeful
Suggested starting ranges:
- Hover/pressed feedback: 100–150 ms.
- Small popovers: 140–200 ms.
- Dialogs and panels: 180–260 ms.
- Workspace transitions: 180–240 ms.

Use subtle opacity, small movement and controlled spring feedback. Respect reduced-motion settings.

### Preserve accessibility
- Maintain readable contrast over all backgrounds.
- Provide a solid-surface fallback.
- Respect reduced transparency, increased contrast, forced colors and reduced motion where supported.
- Keep keyboard focus visible.
- Never make hover the only way to discover an action.
- Do not use animation as the only status indicator.

### Preserve MdFlow's product identity
Do not copy another application's exact layout, icons, colors, typography, wording or brand assets. Use references to learn patterns, then apply the existing MdFlow tokens and Taste-led visual direction.

---

## 6. Prompt for the coding agent

Use this when preparing Phase 2B or any future UI work:

> Before designing, read `DESIGN.md`, `DESIGN-PHASE-2.md` and `DESIGN-REFERENCES.md`.
>
> Use the Taste skill as the primary design workflow.
>
> Use Apple Human Interface Guidelines Materials for the principles of selective glass, Google Material 3 Expressive for purposeful motion and interaction feedback, Liquid Glass Components as a practical web implementation reference, and Marklet/MDedit/Writer for desktop Markdown workspace patterns.
>
> Do not clone any reference. Create an original MdFlow interface using the existing design tokens and product architecture.
>
> Keep glass on navigation and control chrome; keep document editing and preview surfaces opaque and readable. Use restrained motion, support reduced-motion and solid-surface fallbacks, and verify keyboard accessibility and Windows WebView2 performance.
>
> Before implementing a large UI change, present the proposed information architecture and key interaction states. Then implement functional UI—not static mockups—and test it with real Markdown, Word documents, equations, tables and images.

## 7. Research caveats

- “Recent” is based on the publication/update dates visible during this research, checked on 6 December 2026.
- A recent GitHub commit or Reddit post does not prove product quality or long-term maintenance.
- The GitHub Liquid Glass project is a practical community reference, not an official Apple implementation.
- Google's motion documentation includes platform-specific implementation guidance; use its principles, not Android-specific dependencies.
- Review third-party licenses before copying code or assets into MdFlow.
