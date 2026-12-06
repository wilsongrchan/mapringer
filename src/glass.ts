// Glass never sits on glass: while a dialog is open, whatever it covers (the challenge card, the
// results card, the header's glass buttons, Lock in and zoom out) steps aside, and comes back
// when it closes.
// Also marks a scrolled dialog (.scrolled), so its title bar frosts only once words go under it.

const PANELS = ".challenge.card, .result.card, .topbar .icon-btn, #lock-btn, #globe-btn";
// (a little room round each, for glows and shadows that would show through the glass)
const HALO = 16;
const COVERED = "glass-covered";

function overlaps(a: DOMRect, b: DOMRect): boolean {
  return a.left < b.right + HALO && b.left - HALO < a.right && a.top < b.bottom + HALO && b.top - HALO < a.bottom;
}

function update(): void {
  const open = [...document.querySelectorAll<HTMLDialogElement>("dialog[open]")]
    .map((d) => d.getBoundingClientRect())
    .filter((r) => r.width > 0 && r.height > 0);
  for (const el of document.querySelectorAll<HTMLElement>(PANELS)) {
    // (measured as laid out, so a panel already stepped aside still counts where it would be)
    const r = el.getBoundingClientRect();
    const covered = r.width > 0 && open.some((d) => overlaps(d, r));
    el.classList.toggle(COVERED, covered);
  }
}

let queued = false;
function schedule(): void {
  if (queued) return;
  queued = true;
  requestAnimationFrame(() => {
    queued = false;
    update();
  });
}

export function startGlass(): void {
  const sizes = new ResizeObserver(schedule);
  const watch = (d: HTMLDialogElement) => sizes.observe(d);
  document.querySelectorAll("dialog").forEach(watch);
  // a dialog opening or closing, a new dialog, or a panel showing/hiding or changing size
  new MutationObserver((records) => {
    for (const r of records)
      r.addedNodes.forEach((n) => {
        if (n instanceof HTMLDialogElement) watch(n);
      });
    schedule();
  }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["open", "hidden"] });
  document.querySelectorAll<HTMLElement>(PANELS).forEach((el) => sizes.observe(el));
  addEventListener("resize", schedule);
  // a scrolled dialog's title bar takes the glass's fill (style.css)
  document.addEventListener(
    "scroll",
    (e) => {
      const d = e.target;
      if (d instanceof HTMLDialogElement) d.classList.toggle("scrolled", d.scrollTop > 0);
    },
    { capture: true, passive: true },
  );
  schedule();
}
