// Serialized and injected only in the main frame of the user-selected tab.
export function captureRendered(mode) {
  const excluded = "script,style,link,meta,iframe,frame,object,embed,template,noscript,svg,canvas,video,audio," +
    "form,input,select,textarea,button,dialog,[contenteditable]:not([contenteditable=false]),[hidden],[inert],[aria-hidden=true]";
  const safe = new Set("h1 h2 h3 h4 h5 h6 p div section article aside span strong b em i del s sub sup code pre blockquote a ul ol li table thead tbody tfoot tr th td br hr math".split(" "));
  const blocks = "h1,h2,h3,h4,h5,h6,p,pre,table,ol,ul,blockquote,math,figure";
  const ai = {
    "chatgpt.com": '[data-message-author-role="assistant"]',
    "claude.ai": '[data-testid="assistant-message"],.font-claude-response',
    "gemini.google.com": "model-response,message-content",
  }[location.hostname];

  function hidden(element) {
    const style = getComputedStyle(element);
    return element.matches(excluded) || style.display === "none" || style.visibility !== "visible" ||
      style.opacity === "0" || style.contentVisibility === "hidden" || style.fontSize === "0px" ||
      /^rect\(0px, 0px, 0px, 0px\)$/u.test(style.clip) || /^inset\((?:50%|100%)\)$/u.test(style.clipPath);
  }

  function visible(element) {
    for (let current = element; current; current = current.parentElement) if (hidden(current)) return false;
    return true;
  }

  function capture(root, range) {
    if (!["http:", "https:"].includes(location.protocol)) return { error: "unsupported_page" };
    if (!root || !visible(root)) return { error: "empty_selection" };
    const inert = document.implementation.createHTMLDocument("");
    const output = inert.createElement("div");
    let images = 0, math = 0, merged = 0, characters = 0, visits = 0;
    function visit(source, parent, depth = 0) {
      if (++visits > 12000 || depth > 48) throw new Error("too_large");
      if (range && !range.intersectsNode(source)) return;
      if (source.nodeType === Node.TEXT_NODE) {
        const start = range?.startContainer === source ? range.startOffset : 0;
        const end = range?.endContainer === source ? range.endOffset : source.length;
        characters += end - start;
        if (characters > 60000) throw new Error("too_large");
        parent.append(inert.createTextNode(source.data.slice(start, end)));
        return;
      }
      if (source.nodeType !== Node.ELEMENT_NODE || hidden(source)) return;
      const tag = source.localName;
      if (tag === "img") {
        images++;
        parent.append(inert.createTextNode(source.alt ? "[Image unavailable: " + source.alt.slice(0, 200) + "]" : "[Image unavailable]"));
        return;
      }
      if (source.matches("math,.katex,[data-latex],[data-math]")) {
        const tex = source.getAttribute("data-latex") || source.getAttribute("data-math") ||
          source.querySelector('annotation[encoding="application/x-tex"]')?.textContent;
        if (tex?.trim() && tex.length <= 4000 && !/\n\s*\n/u.test(tex)) {
          const equation = inert.createElement("span");
          equation.setAttribute("data-latex", tex);
          if (source.closest(".katex-display") || source.getAttribute("display") === "block") equation.setAttribute("display", "block");
          parent.append(equation);
          return;
        }
        math++;
        if (tag === "math" || source.matches(".katex")) {
          parent.append(inert.createTextNode("[Equation source unavailable]"));
          return;
        }
      }
      const target = safe.has(tag) ? inert.createElement(tag === "article" ? "section" : tag) : parent;
      if (target !== parent) {
        if (tag === "a") {
          try {
            const url = new URL(source.getAttribute("href") || "", location.href);
            if (source.hasAttribute("href") && ["http:", "https:"].includes(url.protocol) && !url.username && !url.password &&
              url.href.length <= 2048) {
              url.search = url.hash = "";
              target.setAttribute("href", url.href);
            }
          } catch { /* Keep the link label. */ }
        }
        if (tag === "ol" && source.start >= 1 && source.start <= 9999) target.setAttribute("start", source.start);
        if (tag === "code" && /(?:^|\s)language-([\w+-]{1,25})(?:$|\s)/u.test(source.className))
          target.className = source.className.match(/(?:^|\s)(language-[\w+-]{1,25})(?:$|\s)/u)[1];
        if (["td", "th"].includes(tag) && (source.rowSpan > 1 || source.colSpan > 1)) merged++;
        parent.append(target);
      }
      for (const child of source.childNodes) visit(child, target, depth + 1);
    }
    try { visit(root, output); }
    catch { return { error: "too_large" }; }
    const html = output.innerHTML;
    if (html.length > 90000) return { error: "too_large" };
    const plain = output.textContent;
    if (!plain.trim() && !output.querySelector("[data-latex]")) return { error: "empty_selection" };
    const url = new URL(location.href);
    url.username = url.password = url.search = url.hash = "";
    return { title: document.title.slice(0, 150), url: url.href.slice(0, 2048), capturedAt: Date.now(),
      html, plain, warnings: [images && images + (images === 1 ? " image unavailable." : " images unavailable."),
        math && "Some equations had no usable source.", merged && "Merged table cells were flattened."].filter(Boolean) };
  }

  if (mode === "selection") {
    const selected = getSelection();
    if (!selected?.rangeCount || selected.isCollapsed) return { error: "empty_selection" };
    const range = selected.getRangeAt(0);
    const ancestor = range.commonAncestorContainer;
    let root = ancestor.nodeType === Node.ELEMENT_NODE ? ancestor : ancestor.parentElement;
    root = root.closest("table,ol,ul") || root.closest(blocks) || root;
    return capture(root, range);
  }

  globalThis.__mdflowClipperStop?.();
  const hint = document.createElement("div");
  hint.textContent = "MdFlow · Click a response or block to capture. Esc cancels. Reopen Web Clipper to review.";
  Object.assign(hint.style, { position: "fixed", inset: "12px auto auto 50%", transform: "translateX(-50%)",
    padding: "10px 14px", border: "1px solid #586f90", borderRadius: "8px", font: "14px system-ui",
    background: "#182539", color: "#fff", zIndex: "2147483647", pointerEvents: "none" });
  document.documentElement.append(hint);
  const stop = () => {
    hint.remove();
    window.removeEventListener("click", choose, true);
    window.removeEventListener("keydown", key, true);
    clearTimeout(timer);
    globalThis.__mdflowClipperStop = null;
  };
  const choose = event => {
    if (!event.isTrusted || event.button !== 0) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const element = event.target instanceof Element ? event.target : null;
    const root = element && ((ai && element.closest(ai)) || element.closest(blocks));
    stop();
    void chrome.runtime.sendMessage({ type: "picked", capture: capture(root, null) }).catch(() => {});
  };
  const key = event => {
    if (event.isTrusted && event.key === "Escape") { event.stopImmediatePropagation(); stop(); }
  };
  const timer = setTimeout(stop, 30000);
  globalThis.__mdflowClipperStop = stop;
  window.addEventListener("click", choose, true);
  window.addEventListener("keydown", key, true);
  return { picking: true };
}
