# MdFlow — Phase 2 Workspace Design Reference

> Companion to the existing `DESIGN.md`. Read both. This file extends the product direction and workspace design; it does not replace the existing visual system or the Taste skill.

## Product identity

**MdFlow — From ideas to finished documents.**

MdFlow is a local-first document creation studio with AI content publishing as its signature workflow. It should feel like a premium, calm desktop writing tool: capable and professional, but never visually heavy.

The product combines four coherent pillars:

1. **AI publishing** — bring in content from ChatGPT, Claude, Gemini and other sources; clean, review and prepare it for publication.
2. **Document creation** — write in Markdown or rich text, with strong support for equations, tables, code and images.
3. **Professional publishing** — produce dependable DOCX, PDF, HTML and other exports.
4. **Document workspace** — organize documents, projects, templates and versions.

Do not turn these pillars into disconnected mini-apps. They should share one document model, one navigation system and one consistent interaction language.

## Visual direction: Quiet Glass

The intended look is Apple-inspired, not an imitation of a specific Apple application.

- Clean, restrained, spacious composition.
- Selective translucent glass for navigation, toolbars, popovers and floating controls.
- Opaque, high-contrast document and editing surfaces.
- Soft depth, fine borders and subtle highlights.
- Neutral surfaces with a restrained blue accent.
- Strong typography and carefully controlled hierarchy.
- Light and dark appearances designed together.
- Purposeful motion, never decorative motion for its own sake.

Use the existing `DESIGN.md` tokens as the source of truth. Do not introduce a competing palette, radius scale, spacing system or typography system.

## Workspace information architecture

The eventual workspace should make three questions easy to answer:

- What am I working on?
- Where are my other documents?
- How do I publish or export this document?

Suggested high-level structure:

```text
MdFlow
├── Workspace navigation
│   ├── All documents
│   ├── Recent
│   ├── Favorites
│   └── Projects
├── Document area
│   ├── Open document tabs
│   ├── Markdown editor
│   ├── Word editor
│   └── Preview / Page View
└── Document actions
    ├── Inspect
    ├── Templates
    ├── Export
    └── Document settings
```

This is a conceptual information architecture, not a requirement to implement every item in one release. Keep Phase 2A focused on the storage foundation. The visible library, tabs and project navigation belong to Phase 2B.

## Future document library

When implemented, the library should feel like a calm document browser rather than a file-manager clone.

### Layout

- A compact, stable navigation sidebar.
- A clear page title and a small set of primary actions.
- Search close to the document collection.
- List and grid views only if both provide real value.
- Useful sorting: recently edited, name and creation date.
- Favorites that are explicit and easy to toggle.
- A restrained empty state with one clear next action.
- Document cards that prioritize title, type and last-edited information.

Avoid giant decorative thumbnails, excessive metadata, dashboard charts and large promotional cards.

### Document tabs

- Tabs should identify the document clearly without consuming too much horizontal space.
- Show an unsaved indicator only when meaningful.
- Closing a dirty tab must provide a safe, clear decision.
- Preserve independent editor state per document where feasible.
- Do not confuse closing a tab with deleting a document.
- Provide a sensible overflow treatment for many open tabs.
- Keyboard navigation and shortcuts must be discoverable.

### Document actions

Keep primary actions predictable:

- New document.
- Open/import.
- Rename.
- Favorite.
- Duplicate.
- Export.
- Close tab.
- Delete, with confirmation and recovery behavior.

Do not put destructive actions beside frequent actions without separation or confirmation.

## Glass and material guidance

Glass is a material for hierarchy and layering—not a background effect to apply to every component.

Good candidates:
- Navigation sidebar.
- Top toolbar.
- Floating command palette.
- Menus, popovers and compact dialogs.
- Small contextual controls over the workspace.

Keep opaque:
- Markdown editing canvas.
- Rich-text editing surface.
- Word page.
- Document preview.
- Dense tables and long-form reading areas.

Material behavior:
- Use backdrop blur only where it improves layer separation.
- Keep text contrast high over every material.
- Use a subtle edge highlight and restrained shadow.
- Provide a solid-surface fallback when transparency is disabled or unsupported.
- Do not depend on transparency for meaning or state.
- Avoid excessive blur, bright glowing outlines and glass-on-glass stacking.

True desktop-background transparency is not required. WebView2 CSS materials should remain stable and performant.

## Motion and interaction

Motion should make state changes easier to understand.

Suggested ranges, subject to testing:
- Hover and pressed feedback: 100–150 ms.
- Small menus and popovers: 140–200 ms.
- Dialogs and panels: 180–260 ms.
- Workspace transitions: 180–240 ms.
- Document-list transitions: 160–220 ms.

Use subtle opacity and small position/scale changes. Avoid long entrances, large parallax, bouncing controls, continuous ambient animation and animations that delay work.

Respect `prefers-reduced-motion` and the application's reduced-motion setting. Every action must remain understandable without animation.

## Typography and density

- Use the existing typography system.
- Prefer readable document typography over novelty display fonts.
- Keep application chrome compact but comfortable.
- Establish hierarchy through weight, spacing and alignment, not oversized headings everywhere.
- Keep long-form document content visually calm.
- Support Windows scaling and narrower windows without clipped controls.

## Accessibility and keyboard behavior

- All important actions must be keyboard accessible.
- Preserve visible focus indicators.
- Use semantic controls and accessible names.
- Do not communicate status using color alone.
- Keep contrast sufficient in light, dark and translucent states.
- Ensure dialogs manage focus and return focus appropriately.
- Respect reduced motion and solid-surface preferences.
- Avoid hover-only actions.

## Product-specific interaction principles

### AI publishing

- Never silently rewrite the user's content.
- Show a reviewable diff for cleanup or transformations.
- Keep the original recoverable until the user accepts changes.
- Clearly distinguish suggestions from applied changes.
- Do not imply that an AI service is built in or that content is sent externally. The core workflow should work locally.

### Document inspection

- Findings should be actionable and traceable to the relevant source.
- Distinguish errors from warnings and estimates.
- Explain uncertainty, especially for heuristic checks such as table width.
- Offer navigation to the affected content.
- Never label a heuristic estimate as a guaranteed export failure.

### Save and recovery

- Use clear, truthful save states.
- Do not show “Saved” before persistence succeeds.
- Keep recovery and destructive actions understandable.
- Never equate closing a tab with deleting a document.

### Export

- Make the primary export action easy to find.
- Show the chosen format and relevant options clearly.
- Surface conversion warnings before or after export in a way that does not interrupt routine successful exports.
- Preserve the existing reliable export paths.

## Design quality bar

A proposed design is ready when:

- It feels like one coherent MdFlow product.
- The document remains the visual focus.
- Glass is selective and readable.
- Light and dark modes both feel intentional.
- Common tasks require few, obvious actions.
- Motion is restrained and useful.
- The UI remains responsive with many documents.
- Keyboard, scaling and reduced-motion behavior are verified.
- No visual polish compromises document fidelity or data safety.

## Instructions to the implementation agent

1. Read the existing `DESIGN.md` first.
2. Use the Taste skill for visual exploration and implementation.
3. Reuse the existing tokens and components where appropriate.
4. Do not redesign the application wholesale just to introduce a document library.
5. Build the data foundation before tabs, library views or project management.
6. Do not add decorative controls that do not work.
7. Test real document content, not just empty-state mockups.
8. Preserve local-first behavior and all existing workflows.
