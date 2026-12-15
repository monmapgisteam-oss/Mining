/**
 * Filters in the header: area, Cu grade, rock type and drilling year, plus
 * a reset button. They share filterState with the legend, so either one
 * can be used and both stay in sync.
 */
import { PROJECTS, OTHER } from "./projects.js";
import { CU_CLASSES, LITH_COLORS } from "./drillholes.js";
import { filterState, applyFilters, onFilterChange } from "./filters.js";
import { LITH_NAMES } from "./lithNames.js";

const escapeHtml = (value) =>
  String(value).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const ALL_PROJECTS = [...PROJECTS, OTHER].map((p) => p.code);
const ALL_LITHS = [...Object.keys(LITH_COLORS), "OTHER"];
const MIXED = "__mixed";

function field({ id, icon, label, options }) {
  return `
    <label class="hf-field" for="${id}">
      <span class="hf-label"><calcite-icon icon="${icon}" scale="s"></calcite-icon>${label}</span>
      <span class="hf-select">
        <select id="${id}">
          ${options.map(([value, text]) => `<option value="${escapeHtml(value)}">${escapeHtml(text)}</option>`).join("")}
          <option value="${MIXED}" hidden>Олон сонголт</option>
        </select>
        <calcite-icon icon="chevron-down" scale="s"></calcite-icon>
      </span>
    </label>`;
}

/** Value of a single-select for a set: all, one key, or "mixed". */
function setValue(set, all) {
  if (all.every((k) => set.has(k))) return "all";
  return set.size === 1 ? [...set][0] : MIXED;
}

/**
 * @param root   header element to fill
 * @param drill  drillhole layers ({ lithology, getCollars })
 */
export function setupHeaderFilters(root, drill) {
  const cuOptions = [
    ["all", "Бүх агуулга"],
    ["2", "Cu ≥ 0.2 %"],
    ["3", "Cu ≥ 0.4 %"],
    ["4", "Cu ≥ 0.7 %"],
    ...CU_CLASSES.slice(0, -1).map((c, i) => [`only:${i}`, `Зөвхөн ${c.label}`]),
  ];
  root.innerHTML = `
    <button class="hf-toggle" id="hf-toggle" type="button" aria-expanded="false" aria-controls="hf-fields">
      <calcite-icon icon="filter" scale="s"></calcite-icon><span>Шүүлт</span><b class="hf-badge" hidden></b>
    </button>
    <div class="hf-fields" id="hf-fields">${[
    field({ id: "hf-area", icon: "map-pin", label: "Талбай", options: [["all", "Бүх талбай"], ...[...PROJECTS, OTHER].map((p) => [p.code, p.label])] }),
    field({ id: "hf-cu", icon: "graph-bar", label: "Cu агуулга", options: cuOptions }),
    field({
      id: "hf-lith",
      icon: "layers",
      label: "Чулуулаг",
      options: [
        ["all", "Бүх чулуулаг"],
        ...Object.keys(LITH_COLORS).map((code) => [code, LITH_NAMES[code] ? `${code} — ${LITH_NAMES[code]}` : code]),
        ["OTHER", "Бусад"],
      ],
    }),
    field({ id: "hf-year", icon: "calendar", label: "Өрөмдсөн он", options: [["all", "Бүх он"]] }),
    `<button class="hf-reset" id="hf-reset" type="button" title="Шүүлтийг цэвэрлэх" aria-label="Шүүлтийг цэвэрлэх">
       <calcite-icon icon="reset" scale="s"></calcite-icon>
     </button>`,
  ].join("")}</div>`;

  const area = root.querySelector("#hf-area");
  const cu = root.querySelector("#hf-cu");
  const lith = root.querySelector("#hf-lith");
  const year = root.querySelector("#hf-year");
  const reset = root.querySelector("#hf-reset");
  const toggle = root.querySelector("#hf-toggle");
  const badge = root.querySelector(".hf-badge");

  // Narrow screens: the fields open as a dropdown under one button
  const setOpen = (open) => {
    root.classList.toggle("open", open);
    toggle.setAttribute("aria-expanded", String(open));
  };
  toggle.addEventListener("click", () => setOpen(!root.classList.contains("open")));
  document.addEventListener("pointerdown", (event) => {
    if (!root.contains(event.target)) setOpen(false);
  });
  root.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && root.classList.contains("open")) {
      setOpen(false);
      toggle.focus();
    }
  });

  // Decades present in the data, newest first
  drill.getCollars().then((collars) => {
    const years = collars.map((c) => c.year).filter(Number.isFinite);
    if (!years.length) return;
    const max = years.reduce((m, y) => Math.max(m, y), -Infinity);
    const min = years.reduce((m, y) => Math.min(m, y), Infinity);
    const options = [];
    for (let d = Math.floor(max / 10) * 10; d >= Math.floor(min / 10) * 10; d -= 10) {
      options.push([`${d}-${d + 9}`, `${d}–${Math.min(d + 9, max)} он`]);
    }
    options.push([`${max}-${max}`, `Зөвхөн ${max} он`]);
    year.insertAdjacentHTML("beforeend", options.map(([v, t]) => `<option value="${v}">${t}</option>`).join(""));
    sync();
  });

  const set = (target, keys) => {
    target.clear();
    keys.forEach((k) => target.add(k));
  };

  area.addEventListener("change", () => {
    set(filterState.projects, area.value === "all" ? ALL_PROJECTS : [area.value]);
    applyFilters();
  });
  cu.addEventListener("change", () => {
    const all = CU_CLASSES.map((_, i) => i);
    if (cu.value === "all") set(filterState.cuClasses, all);
    else if (cu.value.startsWith("only:")) set(filterState.cuClasses, [Number(cu.value.slice(5))]);
    else set(filterState.cuClasses, all.filter((i) => i >= Number(cu.value)));
    applyFilters();
  });
  lith.addEventListener("change", () => {
    set(filterState.liths, lith.value === "all" ? ALL_LITHS : [lith.value]);
    // A rock filter is only visible on the lithology intervals
    if (lith.value !== "all" && drill.lithology) drill.lithology.visible = true;
    applyFilters();
  });
  year.addEventListener("change", () => {
    filterState.years = year.value === "all" ? null : year.value.split("-").map(Number);
    applyFilters();
  });
  reset.addEventListener("click", () => {
    set(filterState.projects, ALL_PROJECTS);
    set(filterState.cuClasses, CU_CLASSES.map((_, i) => i));
    set(filterState.liths, ALL_LITHS);
    filterState.years = null;
    applyFilters();
  });

  function sync() {
    area.value = setValue(filterState.projects, ALL_PROJECTS);
    const cuAll = CU_CLASSES.map((_, i) => i);
    const chosen = [...filterState.cuClasses].sort((a, b) => a - b);
    if (chosen.length === cuAll.length) cu.value = "all";
    else if (chosen.length === 1 && !(chosen[0] === cuAll.length - 1)) cu.value = `only:${chosen[0]}`;
    else if (chosen.length && chosen.every((v, k) => v === chosen[0] + k) && chosen.at(-1) === cuAll.length - 1 && chosen[0] >= 2) cu.value = String(chosen[0]);
    else cu.value = MIXED;
    lith.value = setValue(filterState.liths, ALL_LITHS);
    year.value = filterState.years ? filterState.years.join("-") : "all";
    const active = [area, cu, lith, year].filter((s) => s.value !== "all");
    [area, cu, lith, year].forEach((s) => s.closest(".hf-field").classList.toggle("on", s.value !== "all"));
    reset.disabled = !active.length;
    badge.hidden = !active.length;
    badge.textContent = active.length;
    toggle.classList.toggle("on", active.length > 0);
  }
  onFilterChange(sync);
  sync();
}
