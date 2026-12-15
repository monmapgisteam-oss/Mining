import { CU_STEP, shellTitle } from "./gradeShell.js";

const metrics = [
  { key: "tonnes", label: "Хүдрийн хэмжээ" },
  { key: "meanCu", label: "Дундаж Cu" },
  { key: "copper", label: "Cu металл" },
];
const tonnes = new Intl.NumberFormat("mn-MN", { maximumFractionDigits: 0 });

function formatValue(key, value) {
  if (value === null) return "—";
  if (key === "meanCu") return `${value.toFixed(2)} %`;
  return `${tonnes.format(value)} т`;
}

// Each series starts at zero on its own vertical scale. All three share
// the same horizontal cut-off scale. Mean grade ends at the last nonempty bin.
function series(curve, key) {
  const peak = Math.max(...curve.map((point) => point[key])) || 1;
  const heights = curve.map((point) => point[key] === null ? null : 100 * (1 - point[key] / peak));
  const coords = [];
  const step = 100 / (curve.length - 1);
  for (const height of heights) {
    if (height === null) break;
    coords.push(`${coords.length * step},${height}`);
  }
  const end = (coords.length - 1) * step;
  const path = coords.length ? `M${coords.join(" L")}` : "";
  return { heights, path, fill: path ? `${path} L${end},100 L0,100 Z` : "", single: coords.length === 1 };
}

/** Inspect thresholds within a fixed set of cells without rebuilding the scene. */
export function createGradeCurve(host, curve, scope, initialCutoff) {
  if (curve.length < 2) return null;
  const min = curve[0].cutoff;
  const max = curve.at(-1).cutoff;
  const lines = metrics.map(({ key, label }) => ({ key, label, ...series(curve, key) }));
  host.innerHTML = `
    <details class="grade-curve" open>
      <summary>Cu босгын нөлөө<calcite-icon icon="chevron-down" scale="s"></calcite-icon></summary>
      <div class="curve-head"><span>${scope}</span><output></output></div>
      <div class="curve-plot">
        ${lines.map(({ key, label, path, fill, single }) => `
          <div class="curve-row" data-metric="${key}">
            <div class="curve-label"><span>${label}</span><b></b></div>
            <div class="curve-track" aria-hidden="true">
              <svg viewBox="0 0 100 100" preserveAspectRatio="none">
                <path d="${fill}" fill="currentColor" fill-opacity="0.12"/>
                <path d="${path}" fill="none" stroke="currentColor" vector-effect="non-scaling-stroke"
                      stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
              </svg>
              ${single ? '<span class="curve-single"></span>' : ""}
              <i></i>
            </div>
          </div>`).join("")}
      </div>
      <input class="curve-slider" type="range" min="${min}" max="${max}" step="${CU_STEP}"
        aria-label="${scope} · Cu босго">
      <div class="curve-axis" aria-hidden="true">
        <span>${min.toFixed(2)} %</span><span>${max.toFixed(2)} %</span>
      </div>
    </details>`;

  const plot = host.querySelector(".curve-plot");
  const output = host.querySelector("output");
  const slider = host.querySelector(".curve-slider");
  const rows = [...host.querySelectorAll(".curve-row")];
  let displayed = -1;
  function render(index) {
    if (index === displayed) return;
    displayed = index;
    const point = curve[index];
    output.textContent = shellTitle(point.cutoff);
    plot.style.setProperty("--curve-x", `${100 * index / (curve.length - 1)}%`);
    rows.forEach((row, i) => {
      const { key, heights } = lines[i];
      const value = point[key];
      const marker = row.querySelector("i");
      marker.hidden = value === null;
      if (value !== null) marker.style.top = `${heights[index]}%`;
      row.querySelector("b").textContent = formatValue(key, value);
    });
  }

  function setCutoff(cutoff) {
    slider.value = cutoff;
    slider.setAttribute("aria-valuetext", shellTitle(slider.valueAsNumber));
    render(Math.round((slider.valueAsNumber - min) / CU_STEP));
  }
  const inspect = (event) => {
    const bounds = plot.getBoundingClientRect();
    const fraction = Math.min(1, Math.max(0, (event.clientX - bounds.left) / bounds.width));
    const index = Math.round(fraction * (curve.length - 1));
    if (plot.hasPointerCapture(event.pointerId)) setCutoff(curve[index].cutoff);
    else if (event.pointerType === "mouse") render(index);
  };
  plot.addEventListener("pointerdown", (event) => {
    if (!event.isPrimary || event.button !== 0) return;
    plot.setPointerCapture(event.pointerId);
    inspect(event);
  });
  plot.addEventListener("pointermove", inspect);
  plot.addEventListener("pointerleave", () => setCutoff(slider.valueAsNumber));
  slider.addEventListener("input", () => setCutoff(slider.valueAsNumber));
  setCutoff(initialCutoff);
  return { setCutoff };
}
