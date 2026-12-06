export const markdownViews = ["edit", "split", "preview"];

export function restoreMarkdownView(saved) {
  return {
    mode: markdownViews.includes(saved?.mode) ? saved.mode : "split",
    pane: saved?.pane === 0 || saved?.pane === 1 ? saved.pane : undefined,
  };
}

export function effectiveMarkdownView(view, compact) {
  if (!compact) return view.mode;
  if (view.pane !== undefined) return view.pane === 1 ? "preview" : "edit";
  return view.mode === "preview" ? "preview" : "edit";
}

export function chooseMarkdownView(view, mode, compact) {
  if (compact) return mode === "split" ? view : { ...view, pane: mode === "preview" ? 1 : 0 };
  return { mode, pane: undefined };
}
