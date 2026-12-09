const systemMotion = matchMedia("(prefers-reduced-motion: reduce), (forced-colors: active)");
const running = new WeakMap();

function play(element, frames, duration) {
  if (!element?.animate || systemMotion.matches) return;
  running.get(element)?.cancel();
  const easing = getComputedStyle(element).getPropertyValue("--motion-ease").trim();
  const animation = element.animate(frames, { duration, easing });
  running.set(element, animation);
  animation.onfinish = () => { if (running.get(element) === animation) running.delete(element); };
}

export function moveChrome(elements, update) {
  if (systemMotion.matches) { update(); return; }
  const first = elements.map(element => element.getBoundingClientRect());
  for (const element of elements) running.get(element)?.cancel();
  update();
  const last = elements.map(element => element.getBoundingClientRect());
  elements.forEach((element, index) => {
    const before = first[index], after = last[index];
    if (!before.width || !after.width) return;
    const x = before.left - after.left, y = before.top - after.top;
    if (Math.abs(x) + Math.abs(y) < 1) return;
    play(element, [{ translate: x + "px " + y + "px" }, { translate: "0 0" }], 220);
  });
}

export function confirmMotion(element) {
  play(element, [{ opacity: .68, translate: "0 3px" }, { opacity: 1, translate: "0 0" }], 160);
}
