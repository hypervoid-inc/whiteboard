// WHY: one tooltip in the top layer serves every data-tip, placed from the element's box, so it never runs off the screen, never hides inside a scrolling list, and shows above an open sheet
const GAP = 8;
const EDGE = 8;
const DELAY = 400;
const BELOW = ".w-top, .w-pane > header, .w-nav";

export function installTips() {
  // WHY: without the Popover API (Safari before 17) tooltips stay off rather than sitting on the page; every control also has its own name
  if (typeof HTMLElement.prototype.showPopover !== "function") return;
  const tip = document.createElement("div");
  tip.className = "wb w-tip";
  tip.setAttribute("popover", "manual");
  tip.setAttribute("aria-hidden", "true");
  document.body.appendChild(tip);

  let shown: HTMLElement | null = null;
  let pending: HTMLElement | null = null;
  let timer = 0;
  let closedAt = 0;

  const place = (element: HTMLElement) => {
    const text = element.dataset.tip;
    if (!text || !element.isConnected) return hide();
    tip.textContent = text;
    const box = element.getBoundingClientRect();
    const size = tip.getBoundingClientRect();
    let side = element.dataset.side === "left" && box.left - GAP - size.width >= EDGE ? "left" : element.closest(BELOW) ? "below" : "above";
    if (side === "above" && box.top - GAP - size.height < EDGE) side = "below";
    if (side === "below" && box.bottom + GAP + size.height > innerHeight - EDGE) side = "above";
    const x = side === "left" ? box.left - GAP - size.width : box.left + box.width / 2 - size.width / 2;
    const y = side === "left" ? box.top + box.height / 2 - size.height / 2 : side === "below" ? box.bottom + GAP : box.top - GAP - size.height;
    tip.style.left = `${Math.max(EDGE, Math.min(x, innerWidth - size.width - EDGE))}px`;
    tip.style.top = `${Math.max(EDGE, Math.min(y, innerHeight - size.height - EDGE))}px`;
    tip.dataset.side = side;
  };
  const watch = new MutationObserver(() => shown && place(shown));

  const hide = () => {
    clearTimeout(timer);
    pending = null;
    if (!shown) return;
    shown = null;
    closedAt = performance.now();
    watch.disconnect();
    if (tip.matches(":popover-open")) tip.hidePopover();
  };
  const show = (element: HTMLElement, instant: boolean) => {
    pending = null;
    if (!element.isConnected || !element.dataset.tip) return;
    shown = element;
    watch.disconnect();
    watch.observe(element, { attributes: true, attributeFilter: ["data-tip"] });
    tip.classList.toggle("is-instant", instant);
    // WHY: showing again puts the tooltip on top of anything that opened in the top layer since, like a sheet
    if (tip.matches(":popover-open")) tip.hidePopover();
    tip.showPopover();
    place(element);
  };
  // WHY: once one tooltip is up, the next one shows at once, so moving along a toolbar doesn't wait each time
  const want = (element: HTMLElement | null) => {
    if (element === shown || element === pending) return;
    const warm = shown !== null || performance.now() - closedAt < 300;
    hide();
    if (!element) return;
    if (warm) return show(element, true);
    pending = element;
    timer = window.setTimeout(() => show(element, false), DELAY);
  };
  const tipOf = (target: EventTarget | null) => (target instanceof Element ? target.closest<HTMLElement>("[data-tip]") : null);

  document.addEventListener("pointerover", (event) => event.pointerType !== "touch" && want(tipOf(event.target)));
  document.addEventListener("focusin", (event) => {
    const element = tipOf(event.target);
    if (element?.matches(":focus-visible")) want(element);
  });
  document.addEventListener("focusout", hide);
  for (const kind of ["pointerdown", "keydown", "scroll", "wheel"]) document.addEventListener(kind, hide, { capture: true, passive: true });
  addEventListener("resize", hide);
}
