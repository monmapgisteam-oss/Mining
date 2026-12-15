/**
 * Filterable legend (top-left card): every legend row is a switch.
 *  - click a row: show / hide that class;
 *  - double-click: only that class (again: all);
 *  - eye in a section header: the whole layer on / off.
 */
import * as reactiveUtils from "@arcgis/core/core/reactiveUtils";
import { PROJECTS, OTHER, cssColor } from "./projects.js";
import { CU_CLASSES, LITH_COLORS } from "./drillholes.js";
import { SHELLS, PRE_MINING, CU_MAX, CU_STEP } from "./gradeShell.js";
import { createGradeCurve } from "./gradeCurve.js";
import { filterState, applyFilters, onFilterChange } from "./filters.js";
import { LITH_NAMES } from "./lithNames.js";


const escapeHtml = (value) =>
  String(value).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/** Toggle `key` in `set`; with `only`, keep just `key` (or all again). */
function toggle(set, key, all, only) {
  if (only) {
    const isOnly = set.size === 1 && set.has(key);
    set.clear();
    (isOnly ? all : [key]).forEach((k) => set.add(k));
  } else if (set.has(key)) set.delete(key);
  else set.add(key);
}

/**
 * @param container element of the legend card body
 * @param layers    { traces, assays, lithology, geology }
 */
export function createLegend(root, { traces, assays, lithology, geology }) {
  // Rows are re-rendered; the cut-off slider below them is not (dragging).
  const container = document.createElement("div");
  const cutoffBox = document.createElement("div");
  cutoffBox.className = "cutoff-box";
  root.replaceChildren(container, cutoffBox);
  setupCutoffSlider(cutoffBox, geology);

  const shellLayers = () => geology.layers.toArray();

  const sections = [
    {
      id: "projects",
      title: "Талбай",
      layer: () => traces,
      rows: () =>
        [...PROJECTS, OTHER].map((p) => ({
          key: p.code,
          label: p.label,
          color: p.color,
          shape: "dot",
          on: filterState.projects.has(p.code),
        })),
      click: (key, only) => {
        toggle(filterState.projects, key, [...PROJECTS, OTHER].map((p) => p.code), only);
        applyFilters();
      },
    },
    {
      id: "cu",
      title: "Cu агуулга (%)",
      layer: () => assays,
      rows: () =>
        CU_CLASSES.map((c, i) => ({ key: i, label: c.label, color: c.color, shape: "bar", on: filterState.cuClasses.has(i) })),
      click: (key, only) => {
        toggle(filterState.cuClasses, Number(key), CU_CLASSES.map((_, i) => i), only);
        applyFilters();
      },
    },
    {
      id: "lith",
      title: "Чулуулаг (литологи)",
      layer: () => lithology,
      collapsed: true,
      rows: () => [
        ...Object.entries(LITH_COLORS).map(([code, color]) => ({
          key: code,
          code,
          label: LITH_NAMES[code] ?? code,
          color,
          shape: "box",
          on: filterState.liths.has(code),
        })),
        { key: "OTHER", code: "", label: "Бусад", color: [120, 120, 120], shape: "box", on: filterState.liths.has("OTHER") },
      ],
      click: (key, only) => {
        toggle(filterState.liths, key, [...Object.keys(LITH_COLORS), "OTHER"], only);
        applyFilters();
      },
    },
    {
      id: "geology",
      title: "Геологийн загвар (биет)",
      layer: () => geology,
      rows: () => [
        ...SHELLS.map((s, i) => ({ key: i, label: shellLayers()[i]?.title, color: s.color, shape: "blob", on: shellLayers()[i]?.visible })),
        { key: SHELLS.length, label: "Уурхайн анхны гадарга", color: PRE_MINING.color, shape: "box", on: shellLayers()[SHELLS.length]?.visible },
      ],
      click: (key, only) => {
        const list = shellLayers();
        if (only) list.forEach((layer, i) => (layer.visible = i === Number(key)));
        else list[key].visible = !list[key].visible;
        render();
      },
      status: () => (geology.title.includes("тооцоолж") ? "Тооцоолж байна…" : geology.title.includes("алдаа") ? "Алдаа гарлаа" : ""),
    },
  ];

  const collapsed = new Set(sections.filter((s) => s.collapsed).map((s) => s.id));

  function render() {
    const count = filterState.count;
    container.innerHTML = `
      <div class="lg-summary">
        <span>${count === null ? "Цооног ачаалж байна…" : `Харагдаж буй цооног: <strong>${count.toLocaleString()}</strong>`}</span>
        <button class="link-button" data-act="reset" type="button">Бүгдийг харуулах</button>
      </div>
      ${sections
        .map((section) => {
          const layer = section.layer();
          const visible = layer.visible;
          const open = !collapsed.has(section.id);
          const status = section.status?.() ?? "";
          return `
          <section class="lg-section ${visible ? "" : "layer-off"}" data-section="${section.id}">
            <header class="lg-head">
              <button class="lg-collapse" data-act="collapse" type="button" aria-expanded="${open}">
                <calcite-icon icon="${open ? "chevron-down" : "chevron-right"}" scale="s"></calcite-icon>
                <span>${escapeHtml(section.title)}</span>
                ${status ? `<em class="lg-status">${status}</em>` : ""}
              </button>
              <calcite-action data-act="eye" scale="s" icon="${visible ? "view-visible" : "view-hide"}"
                text="${visible ? "Нуух" : "Харуулах"}"></calcite-action>
            </header>
            ${
              open
                ? `<div class="lg-rows">${section
                    .rows()
                    .map(
                      (row) => `
              <button class="lg-row ${row.on ? "" : "off"}" data-key="${row.key}" type="button" title="Дарж нуух/харуулах · давхар дарж зөвхөн үүнийг">
                <span class="lg-swatch ${row.shape}" style="--c:${cssColor(row.color)}"></span>
                ${row.code ? `<span class="lg-code">${escapeHtml(row.code)}</span>` : ""}
                <span class="lg-label">${escapeHtml(row.label)}</span>
              </button>`,
                    )
                    .join("")}</div>`
                : ""
            }
          </section>`;
        })
        .join("")}`;
  }

  // Single click toggles; a double click (two clicks within 250 ms) isolates.
  let pending = null;
  container.addEventListener("click", (event) => {
    const target = event.target.closest("[data-act], .lg-row");
    if (!target) return;
    if (target.dataset.act === "reset") {
      filterState.projects = new Set([...PROJECTS, OTHER].map((p) => p.code));
      filterState.cuClasses = new Set(CU_CLASSES.map((_, i) => i));
      filterState.liths = new Set([...Object.keys(LITH_COLORS), "OTHER"]);
      applyFilters();
      return;
    }
    const section = sections.find((s) => s.id === target.closest("[data-section]")?.dataset.section);
    if (!section) return;
    if (target.dataset.act === "collapse") {
      if (collapsed.has(section.id)) collapsed.delete(section.id);
      else collapsed.add(section.id);
      render();
      return;
    }
    if (target.dataset.act === "eye") {
      const layer = section.layer();
      layer.visible = !layer.visible;
      return;
    }
    const key = target.dataset.key;
    // A class of a hidden layer was clicked: show the layer first.
    const layer = section.layer();
    if (!layer.visible) layer.visible = true;
    if (pending && pending.key === key && pending.section === section) {
      clearTimeout(pending.timer);
      pending = null;
      section.click(key, true);
      return;
    }
    if (pending) {
      clearTimeout(pending.timer);
      pending.run();
    }
    const run = () => section.click(key, false);
    pending = { key, section, run, timer: setTimeout(() => ((pending = null), run()), 250) };
  });

  onFilterChange(render);
  for (const section of sections) {
    reactiveUtils.watch(() => section.layer().visible, render);
  }
  reactiveUtils.watch(() => geology.title, render);
  geology.layers.forEach((layer) => {
    reactiveUtils.watch(() => layer.visible, render);
    reactiveUtils.watch(() => layer.title, render);
  });
  render();
  return { render };
}

/** Two-handle slider: outer (yellow) and inner (red) body cut-offs. */
function setupCutoffSlider(box, geology) {
  const [low, high] = geology.getCutoffs();
  box.innerHTML = `
    <div class="cutoff-head">
      <span>Биетийн Cu босго</span>
      <b data-role="value">${low.toFixed(2)} – ${high.toFixed(2)} %</b>
    </div>
    <calcite-slider min="${CU_STEP}" max="${CU_MAX}" step="${CU_STEP}" min-value="${low}" max-value="${high}" scale="m"
      label="Cu босго" ticks="0.25"></calcite-slider>
    <p class="cutoff-hint">Шар = бага агуулгат бүрхүүл, улаан = хүдрийн биет. Гулсуулаад тавихад дахин тооцоолно.</p>
    <div class="model-curve" hidden></div>`;
  const slider = box.querySelector("calcite-slider");
  const value = box.querySelector('[data-role="value"]');
  const host = box.querySelector(".model-curve");
  let chart = null;
  let preview = high;
  let previous = [low, high];
  const previewCutoffs = () => {
    // Keep the two thresholds one step apart, including at the upper limit.
    const a = Number(Math.min(slider.minValue, CU_MAX - CU_STEP).toFixed(2));
    const b = Number(Math.max(slider.maxValue, a + CU_STEP).toFixed(2));
    if (a !== previous[0]) preview = a;
    else if (b !== previous[1]) preview = b;
    previous = [a, b];
    value.textContent = `${a.toFixed(2)} – ${b.toFixed(2)} %`;
    chart?.setCutoff(preview);
    return previous;
  };
  slider.addEventListener("calciteSliderInput", previewCutoffs);
  slider.addEventListener("calciteSliderChange", () => {
    const [a, b] = previewCutoffs();
    slider.minValue = a;
    slider.maxValue = b;
    if (!geology.visible) geology.visible = true;
    geology
      .setCutoffs([a, b])
      .then(() => document.dispatchEvent(new CustomEvent("cutoffs-changed")))
      .catch((error) => console.error("Cu босго", error));
  });

  reactiveUtils.watch(() => geology.visible, async (visible) => {
    host.hidden = !visible;
    if (!visible || chart) return;
    const curve = await geology.getGradeCurve();
    if (curve.length) chart = createGradeCurve(host, curve, "Нийт загвар", preview);
    else host.textContent = "Геологийн загвар алга.";
  }, { initial: true });
}
