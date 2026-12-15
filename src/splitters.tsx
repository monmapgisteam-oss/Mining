type Side = "left" | "right";
/**
 * Draggable dividers between the side columns and the map: drag to resize,
 * double-click (or Enter) to fold a side away and back, arrow keys step the
 * width. Each page load starts with the responsive defaults.
 */

const MIN = 200; // narrowest open column
const SNAP = 130; // dragged narrower than this: fold the column
const STEP = 16; // arrow key step
const MAX_SHARE = 0.30; // matches the side track limits in style.css

export function setupSplitters() {
  const columns = document.querySelector<HTMLElement>(".columns")!;
  const state: Record<Side, number | null> & Record<`${Side}Folded`, boolean> = { left: null, right: null, leftFolded: false, rightFolded: false };
  const maxWidth = () => columns.clientWidth * MAX_SHARE;

  const apply = () => {
    for (const side of ["left", "right"] as const) {
      const width = state[side];
      const folded = state[`${side}Folded`];
      const variable = side === "left" ? "--lw" : "--rw";
      // Inline wins over the stylesheet, so a fold has to be written here too.
      if (folded) columns.style.setProperty(variable, "0px");
      else if (width) columns.style.setProperty(variable, `${Math.round(width)}px`);
      else columns.style.removeProperty(variable);
      columns.classList.toggle(`${side}-folded`, folded);
      const splitter = columns.querySelector<HTMLElement>(`.splitter[data-side="${side}"]`)!;
      splitter.setAttribute("aria-expanded", String(!folded));
      splitter.title = folded
        ? `Дарж ${side === "left" ? "зүүн" : "баруун"} самбарыг дэлгэх`
        : "Чирж өргөнийг өөрчилнө · давхар дарж хураана";
    }
  };

  const currentWidth = (side: Side) => columns.querySelector(`.side.${side}`)!.getBoundingClientRect().width;

  const setFolded = (side: Side, folded: boolean) => {
    state[`${side}Folded`] = folded;
    apply();
  };

  for (const splitter of columns.querySelectorAll<HTMLElement>(".splitter")) {
    const side = splitter.dataset.side as Side;
    const sign = side === "left" ? 1 : -1;
    let drag: { x: number; width: number; moved: boolean } | null = null;

    splitter.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      splitter.setPointerCapture(event.pointerId);
      const folded = state[`${side}Folded`];
      drag = { x: event.clientX, width: folded ? 0 : currentWidth(side), moved: false };
      document.body.classList.add("resizing");
      splitter.classList.add("dragging");
    });

    splitter.addEventListener("pointermove", (event) => {
      if (!drag) return;
      const dx = (event.clientX - drag.x) * sign;
      if (!drag.moved && Math.abs(dx) < 3) return;
      drag.moved = true;
      const width = drag.width + dx;
      if (width < SNAP) {
        // Folding: reopening brings back the width from before the drag.
        if (drag.width >= MIN) state[side] = drag.width;
        if (!state[`${side}Folded`]) setFolded(side, true);
        return;
      }
      state[`${side}Folded`] = false;
      state[side] = Math.min(maxWidth(), Math.max(MIN, width));
      apply();
    });

    const end = () => {
      if (!drag) return;
      const { moved } = drag;
      drag = null;
      document.body.classList.remove("resizing");
      splitter.classList.remove("dragging");
      // A plain click on a folded side opens it again
      if (!moved && state[`${side}Folded`]) setFolded(side, false);
    };
    splitter.addEventListener("pointerup", end);
    splitter.addEventListener("pointercancel", end);
    splitter.addEventListener("lostpointercapture", end);

    splitter.addEventListener("dblclick", () => setFolded(side, !state[`${side}Folded`]));

    splitter.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        setFolded(side, !state[`${side}Folded`]);
        return;
      }
      const grow = { ArrowRight: sign, ArrowLeft: -sign }[event.key];
      if (!grow) return;
      event.preventDefault();
      const base = state[`${side}Folded`] ? MIN : currentWidth(side);
      state[`${side}Folded`] = false;
      state[side] = Math.min(maxWidth(), Math.max(MIN, base + grow * STEP));
      apply();
    });
  }

  // A hole picked while a side is folded: show its strip log and details.
  document.addEventListener("hole-selected", () => {
    if (!state.leftFolded && !state.rightFolded) return;
    state.leftFolded = false;
    state.rightFolded = false;
    apply();
  });
  document.addEventListener("body-selected", () => {
    if (state.rightFolded) setFolded("right", false);
  });

  apply();
}
