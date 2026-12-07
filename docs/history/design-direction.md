# MdFlow — Design Direction

> Product-specific design reference for the coding agent. Use the installed Taste skill for design judgment and execution; use this file to establish MdFlow's visual identity, interaction patterns, and constraints. These are design targets, not a specification of features already implemented.

## 1. North star

**Quiet, precise, translucent.** MdFlow should feel like a polished, native-quality document application inspired by the restraint of Apple macOS, Pages, and Finder: softly layered glass, clean typography, calm motion, and a clear focus on the document. It must still feel appropriate on Windows and retain its own identity.

Design for people writing reports, academic work, technical documents, and AI-assisted content. The document is the hero; the interface should recede around it. Aim for a premium desktop tool, not a marketing site or a generic SaaS dashboard.

- Use translucent materials selectively: toolbars, sidebar, menus, floating inspectors, and dialogs.
- Keep the Markdown editor and document paper readable, stable, and substantially opaque.
- Prefer subtle neutral surfaces, one restrained accent, fine borders, and generous but purposeful spacing.
- Use native-feeling controls and a clear hierarchy. Avoid gratuitous gradients, blobs, rainbow glows, neon accents, oversized headings, decorative cards, and excessive pill shapes.
- Preserve MdFlow branding; do not copy Apple's logos, proprietary assets, or window controls.

## 2. Visual foundation

The following values are starting points; adapt them to the existing theme and validate contrast. Centralize them as CSS custom properties rather than scattering literals through components.

| Token | Light | Dark |
|---|---|---|
| App background | `#EEF1F5` | `#101217` |
| Raised glass | `rgba(255,255,255,.78)` | `rgba(33,37,46,.82)` |
| Subtle glass | `rgba(255,255,255,.54)` | `rgba(26,29,36,.68)` |
| Solid control fallback | `#F8F9FB` | `#242831` |
| Main text | `#18202C` | `#F1F3F7` |
| Secondary text | `#536071` | `#AAB4C3` |
| Quiet divider | `rgba(25,35,50,.12)` | `rgba(255,255,255,.12)` |
| Accent | `#1765D8` | `#77ABFF` |
| Selected surface | `rgba(23,101,216,.10)` | `rgba(119,171,255,.15)` |
| Document paper (default) | `#FFFFFF` | `#FFFFFF` |
| Paper ink (default) | `#20242A` | `#20242A` |

Use a distinct filled-button color if necessary to maintain WCAG contrast; do not assume every token pair is compliant. Preserve meaningful status colors and supplement them with labels/icons.

### Material and depth

- Glass: `backdrop-filter: blur(16px) saturate(115%)` as a starting point for chrome; popovers may use 22–24px. Avoid nested or full-screen stacked blur.
- Give glass a subtle 1px border and restrained top-edge highlight. Use enough surface opacity to keep text legible against any background.
- Shadows: subtle on menus and paper, more pronounced only for dialogs. Avoid heavy shadows on every component.
- Suggested corner radii: controls 7–9px; panels 12–14px; dialogs 16–20px. Keep the actual printed paper rectangular.
- Use a 4px spacing base with 8, 12, 16, 24, 32px increments. Reserve larger spacing for meaningful groups, not individual toolbar actions.
- Aim for 32–36px compact desktop toolbar controls, with generous click hit areas. Make controls bigger where touch or accessibility requires it.
- Use an optional extremely subtle static background tone variation behind glass; no animated background or busy wallpaper.

### Typography and icons

- Reuse the existing locally bundled DM Sans or the system UI stack (`"Segoe UI Variable", "Segoe UI", system-ui, sans-serif`). Do not download proprietary Apple fonts or require external font CDNs.
- UI body: 13–14px; toolbar labels: 12–13px; secondary metadata: 11–12px only if comfortably legible; dialog titles: 17–20px with semibold weight.
- Markdown editing uses a readable monospace font, configurable size, and comfortable line height (approximately 1.5–1.65).
- Retain the user's document font, template typography, paragraph formatting, and print/export choices; application chrome fonts must not leak into exported documents.
- Reuse existing SVG icon infrastructure where possible. Use a consistent outline style, typically 16–18px with 1.5–2px strokes; avoid emoji or random icon libraries in the core interface.

## 3. Workspace layout

Keep the current Markdown, Word editor, and Converter workspaces. Do not remove features or introduce fake controls for future work.

```text
┌──────────────────── MdFlow / current document ────────────┐
│ Sidebar    │ Compact document commands        [Export ▾]  │
│            ├──────────────────────┬───────────────────────┤
│ Markdown   │ Markdown editor      │ Live preview          │
│ Word editor│ Formatting / Find    │ Template / Outline    │
│ Converter  │                      │                       │
│            │ Editable source      │    ┌─────────────┐    │
│            │                      │    │ Clean paper │    │
│            │                      │    │             │    │
│ Settings   │                      │    └─────────────┘    │
├────────────┴──────────────────────┴───────────────────────┤
│ Saved locally / status  ·  Words  ·  Document check  · Zoom│
└───────────────────────────────────────────────────────────┘
```

### Application shell

Use a lightly frosted, compact sidebar and top toolbar. Navigation must have an obvious selected state and readable labels. Keep the primary export button immediately discoverable. Group secondary commands in menus without burying frequently used editing actions. Do not add a second title bar or custom window controls merely for appearance; retain working Windows minimize/maximize/close, resizing, snapping, keyboard behavior, and DPI handling.

### Markdown and preview

Give the source editor a quiet, near-solid reading surface. Preserve resizable split panes, synchronized scrolling, outline, search, syntax highlighting, formatting shortcuts, and template selection. Use an unobtrusive divider with a clear resize affordance. Preview paper has a neutral surrounding canvas and restrained shadow. Do not blur, animate, or tint document content when typing. Keep scroll and selection positions stable through non-destructive UI updates.

### Word editor and Page View

Use compact context-sensitive formatting groups, a stable toolbar, and familiar document canvas. Preserve selection, focus, undo history, images, equations, table controls, navigation, page controls, and layout options. Distinguish the editing surface from Page View; do not imply print-perfect layout where conversion engines differ.

### Converter

Prioritize a clean file queue over a decorative dashboard. Use clear filename, input/output format, state, and error text. The upload target may use a simple dashed border. Show actionable progress, retry, and completion states only for real implemented operations.

### Dialogs and menus

Use restrained floating glass panels with a solid fallback and readable labels. Match the existing app's modal semantics; keep focus trapped in modal dialogs, restore focus on close, and support Escape. Review dialogs must make proposed changes and their consequences clear, with explicit Cancel and Apply actions.

### Document Inspector (when implemented)

Prefer a compact right-side panel or anchored popover, not a separate dashboard. Group issues by blocking errors, warnings, and informational checks. Use location, explanation, and a concrete action (Go to issue, Attach image, Review fix). Keep the editor available and avoid blocking export for merely advisory issues. Never display made-up counts or an issue-free state before checks finish.

### Future document library (not required for Phase 1)

Allow the shell to accommodate document tabs and a collapsible recent-documents list in a later phase. Keep these out of the shipped UI until persistent multi-document behavior exists.

## 4. Motion system

Motion must clarify interaction rather than decorate it. Prefer CSS transitions and keyframes over a new animation dependency. Keep the app responsive when animations are disabled.

| Interaction | Target duration | Treatment |
|---|---:|---|
| Button hover/focus | 100–140ms | Background/border emphasis; no layout movement |
| Button press | 80–100ms | Optional scale to .98, subtle feedback |
| Tab/workspace indicator | 160–220ms | Short position/opacity transition |
| Menu or popover | 150–200ms | Fade + 4px translation, optional scale .98 → 1 |
| Modal | 180–240ms | Fade + slight translation; calm backdrop |
| Inspector/sidebar | 200–260ms | Controlled reveal; do not disrupt editing focus |
| Toast | 180–220ms | Fade/translate, no bouncing |
| Real progress | As operation requires | Smooth progress updates; never delay completion for animation |

Suggested standard easing: `cubic-bezier(.2,.8,.2,1)`; exit easing: `cubic-bezier(.4,0,1,1)`. Use transform and opacity where practical. Keep hover/focus effects on editors and frequent typing interactions lightweight.

- Avoid global `transition: all`, animating blur radius, long chained animations, elastic overshoot, continuous breathing effects, cursor trails, and scroll hijacking.
- Respect `prefers-reduced-motion: reduce`; disable nonessential transitions and movement while preserving meaningful state indicators.
- Do not animate each Markdown preview render, repeatedly remount editors, or run expensive effects during split-pane dragging.
- Provide a reduced-transparency/solid-surface option or automatic fallback if glass reduces legibility or performance.

## 5. Windows / offline implementation constraints

MdFlow uses a Windows WebView2 shell and a browser-based portable mode. CSS glass blurs content within the web view; it does not automatically expose the desktop wallpaper through the native window. Treat real OS-level Mica/Acrylic or transparent-window composition as an optional, separately tested native integration, not a prerequisite for this design.

- Use `@supports` for backdrop filtering and an opaque fallback. Maintain behavior on unsupported GPUs and browsers.
- Honor the app's existing light, dark, and system theme behavior; consider Windows forced-colors support.
- Keep all production assets bundled locally. No CDN fonts, runtime remote assets, mandatory AI APIs, or online design libraries.
- Preserve the current CodeMirror/Tiptap/Pandoc stack, local-server security policies, packaging, update compatibility, and document storage. Do not replace the frontend framework solely for visuals.
- Keep app chrome CSS separate from `document.css`, templates, and PDF/Word export rendering. A redesigned theme must not change exported document layout or colors without explicit document settings.
- Test 1280×720, 1366×768, 1920×1080, narrow windows, and 125%/150% Windows scaling. Keep existing responsive behavior and scrolling usable.

## 6. Accessibility and interaction states

Meet WCAG 2.2 AA contrast targets as applicable: 4.5:1 for normal text, 3:1 for large text and meaningful UI boundaries/indicators. Measure contrast on composited translucent surfaces, not just the nominal colors. Provide visible keyboard focus, semantic controls, accessible icon labels, and adequate hit areas. Do not rely on color or animation alone to express state.

Every new component must account for normal, hover, focus, pressed, selected, disabled, loading, empty, error, and success states where relevant. Preserve keyboard shortcuts and assistive announcements. Handle long filenames and multilingual content without clipping.

## 7. Design acceptance checklist

- Looks like a calm, modern desktop document tool in light and dark modes.
- Glass is selective, consistent, and readable; paper and editing surfaces stay crisp.
- The existing workflows and keyboard navigation remain intact; no dead or placeholder buttons.
- Export, template choice, and primary editing actions remain immediately discoverable.
- Motion is fast, restrained, reduced-motion aware, and does not disrupt typing, resizing, or scrolling.
- Offline operation and solid-surface fallback work.
- No visual redesign of exported documents unless explicitly requested through document settings.
- Validate with real app screenshots for Markdown, Word/Page View, Converter, menus, and dialogs when a browser/Windows environment is available. Record untested platforms rather than claiming visual verification.

## 8. Scope discipline

For Phase 1, establish tokens, chrome materials, and consistent interaction states while improving the current features. Do not perform a full framework migration, add dummy future features, or redesign every screen simultaneously. Ship a cohesive, functioning application rather than a visually attractive prototype. The Taste skill should refine the visual details within this direction; functionality, accessibility, offline operation, and document integrity always take precedence.
