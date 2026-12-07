# MdFlow — Phase 2B Workspace Design

> Companion to `DESIGN.md`, `DESIGN-PHASE-2.md` and `DESIGN-REFERENCES.md`. Use the Taste skill as the primary design workflow. This document focuses on the actual library and multi-document workspace.

## Product experience

MdFlow should feel like a calm, premium desktop studio for turning ideas and AI-generated content into finished documents.

The workspace should answer three questions immediately:
1. Where are my documents?
2. What am I currently working on?
3. How do I create, edit or publish the next document?

The document remains the hero. The application chrome supports it.

## Core experience map

```text
MdFlow
├── Library
│   ├── All Documents
│   ├── Recent
│   └── Favorites
├── Open document workspace
│   ├── Document tabs
│   ├── Markdown editor
│   ├── Word editor
│   └── Preview / Page View
└── Contextual actions
    ├── New / Import
    ├── Inspect
    ├── Templates
    └── Export
```

Keep navigation compact and predictable. Do not create separate visual systems for Markdown and Word documents.

## 1. Library / home view

### Layout

Use a balanced desktop composition:
- A compact left navigation rail or sidebar.
- A clear page heading such as “Documents”.
- A prominent but restrained New action.
- Search and sort controls close to the document collection.
- A document list or grid with generous whitespace.
- A small, useful Recent section or Recent filter.
- A quiet status/empty-state area.

The library should not look like a marketing dashboard. Avoid hero banners, charts, large illustrations and excessive metadata.

### Document cards or rows

Show only information that helps a user recognize and choose a document:
- Document title.
- Type indicator (Markdown or Word).
- Last edited time.
- Optional favorite state.
- Optional compact preview or type-specific icon.

Avoid giant thumbnails. Do not render document content into expensive preview cards for every item.

The title should dominate. Metadata should remain quiet and secondary.

### List vs grid

A list view is likely the most efficient default for a writing application. A grid can be offered if it looks good at realistic desktop sizes and provides a useful visual scan.

Do not ship two views merely for feature count. Choose a polished default and make any alternate view purposeful.

### Empty and search states

- Empty library: explain how to create or import a first document, with two clear actions.
- No search results: preserve the query and offer a simple clear action.
- Loading: use restrained skeletons only if loading is perceptible.
- Error: explain the issue and provide retry; do not show an empty library as if no documents exist.

## 2. Sidebar and navigation

Use a restrained hierarchy:
- All Documents.
- Recent.
- Favorites.
- Optional separator before workspaces or other future sections.

Use simple consistent icons and clear selected-state contrast. Avoid nested navigation until there is a real need for it.

The sidebar should be compact enough to leave generous space for the document. Support narrow window widths gracefully.

Glass may be used for the sidebar if text contrast remains excellent. Provide a solid material fallback.

## 3. Multi-document tab strip

Tabs are a functional workspace tool, not decorative browser chrome.

Each tab should communicate:
- Document title, truncated gracefully.
- Document type where useful.
- Dirty/unsaved state.
- Active state.
- Close action on hover/focus, without hiding the only way to close it.

Visual guidance:
- Use subtle selected-state fill or contrast.
- Keep tab height and spacing compact.
- Use a restrained translucent material if it does not reduce readability.
- Avoid bright outlines around every tab.
- Avoid large rounded pills that consume excessive width.
- Provide a clear overflow menu or scrolling behavior when tabs exceed available space.

Behavior must remain clear:
- Switching tabs preserves each document's editor state.
- Closing a tab is distinct from deleting a document.
- Dirty close must offer safe choices.
- Reopening a document already open focuses its existing tab.

## 4. Editor workspace

The editor area should remain visually quiet.

### Markdown

- Keep source text readable and high contrast.
- Use a comfortable line length and typography.
- Keep formatting controls compact.
- Preserve the current editor's keyboard-first behavior.
- Make preview mode easy to discover without dominating the interface.

### Word

- Keep the page surface opaque and paper-like.
- Preserve familiar document editing affordances.
- Keep surrounding chrome visually consistent with Markdown mode.
- Do not apply glass or blur behind page content in a way that harms contrast.

### Preview and Page View

- Keep document pages visually distinct from the workspace background.
- Preserve accurate layout and page boundaries.
- Avoid decorative backgrounds inside the document.
- Maintain existing zoom and navigation behavior.

## 5. Command palette

If implemented in this phase, the command palette should be a compact floating surface:
- Centered or positioned consistently with the workspace.
- Search field focused on open.
- Keyboard-first result navigation.
- Clear group labels.
- Short, readable command descriptions and shortcuts.
- Escape closes and returns focus.
- No nonfunctional commands.

A subtle glass surface is appropriate, but text and selected rows must remain legible.

## 6. Visual material

Use the existing MdFlow design tokens.

### Appropriate glass surfaces
- Sidebar/navigation.
- Toolbar.
- Tab strip.
- Command palette.
- Popovers and menus.
- Small floating contextual actions.

### Keep opaque
- Markdown editor.
- Word document page.
- PDF/HTML preview.
- Dense tables.
- Long-form reading surfaces.

Use moderate blur and subtle edge highlights. Avoid excessive refraction, chromatic fringes, bright glow and glass-on-glass stacking.

A solid-surface mode must remain attractive and usable.

## 7. Motion

Use motion to explain changes:
- Library to editor: subtle fade and small position transition.
- Tab switch: brief, restrained content transition; do not animate the document itself excessively.
- Tab close: short fade/width collapse, while preserving focus.
- Sidebar collapse: smooth width/opacity transition.
- Command palette: short fade and slight scale.
- Save indicator: quiet state change, not a large toast for every save.

Suggested starting durations:
- Hover/pressed: 100–150 ms.
- Popovers: 140–200 ms.
- Dialogs/panels: 180–260 ms.
- Workspace transitions: 180–240 ms.

Respect reduced motion. Avoid animations that delay input or make frequent tab switching feel slow.

## 8. Light and dark appearances

Both themes must feel intentionally designed:
- Light: soft neutral background, white/near-white document surfaces, restrained blue accent, subtle cool borders.
- Dark: deep neutral canvas, slightly elevated panels, readable text, controlled contrast and restrained accent.

Do not simply invert colors. Check selected tabs, active navigation, glass blur, disabled states, search highlights, focus indicators and error states separately in both themes.

## 9. Responsive and Windows behavior

The target is a Windows desktop app using WebView2.

Test:
- 100%, 125% and 150% display scaling.
- Narrow and wide app windows.
- Long document titles.
- Many open tabs.
- Long library lists.
- Keyboard-only navigation.
- Reduced-motion and solid-surface preferences.

Avoid layouts that assume an unlimited horizontal width. Sidebar, tab strip and toolbar must adapt without clipping primary actions.

## 10. Design acceptance criteria

The workspace is ready when:
- A user can identify and open a document quickly.
- The library feels calm and uncluttered.
- Multiple tabs are visually clear and behaviorally independent.
- The document is always the visual focus.
- Markdown and Word share a coherent application shell.
- Light and dark modes both look finished.
- Glass is selective and readable.
- Motion is subtle and purposeful.
- Keyboard focus and shortcuts are discoverable.
- No decorative or placeholder controls remain.
- No visual change compromises save-state truthfulness or document safety.

## Instructions for Taste and the implementation agent

Read the other MdFlow design references first. Use Taste to explore the workspace, then implement an original MdFlow design.

Do not copy screenshots pixel-for-pixel. Borrow the underlying hierarchy and interaction patterns from the references.

Show the proposed main states during design exploration:
1. Library with documents.
2. Empty library.
3. Markdown document open with multiple tabs.
4. Word document open.
5. Dirty-tab close confirmation.
6. Command palette, if included.

Use real app data and real document content in the implementation and verification—not static mockups.
