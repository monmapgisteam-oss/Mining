/**
 * Hole search in the header: type part of a name, pick from the list (or
 * Enter for the first match) to select the hole and fly to it.
 */
import { projectOf, cssColor } from "./projects.js";

const MAX_RESULTS = 8;

const escapeHtml = (value) =>
  String(value).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/**
 * @param getCollars () => Promise<[{holeId, project, year}]>
 * @param onSelect   (holeId) => void
 * @param onPreview  (hole or null) => void
 */
export function setupSearch(getCollars, onSelect, onPreview) {
  const input = document.getElementById("hole-search");
  const list = document.getElementById("search-results");
  let holes = [];
  let matches = [];
  let active = 0;
  let blurTimer;
  getCollars().then((collars) => {
    holes = collars.filter((c) => c.holeId).sort((x, y) => String(x.holeId).localeCompare(String(y.holeId)));
    if (document.activeElement === input) render();
  });

  const close = () => {
    clearTimeout(blurTimer);
    list.hidden = true;
    matches = [];
    input.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-activedescendant");
    onPreview(null);
  };

  const preview = (index) => {
    active = index;
    list.querySelectorAll(".search-item").forEach((el, i) => {
      el.classList.toggle("active", i === active);
      el.setAttribute("aria-selected", String(i === active));
      if (i === active) input.setAttribute("aria-activedescendant", el.id);
    });
    if (matches[index]) onPreview(matches[index]);
    else {
      input.removeAttribute("aria-activedescendant");
      onPreview(null);
    }
  };
  input.setAttribute("role", "combobox");
  input.setAttribute("aria-controls", list.id);
  input.setAttribute("aria-expanded", "false");
  input.setAttribute("aria-autocomplete", "list");

  const render = () => {
    clearTimeout(blurTimer);
    const query = input.value.trim().toUpperCase().replace(/\s+/g, "");
    if (!query) return close();
    const starts = [];
    const contains = [];
    for (const h of holes) {
      const id = String(h.holeId).toUpperCase();
      if (id.startsWith(query)) starts.push(h);
      else if (id.replace(/[-_]/g, "").includes(query.replace(/[-_]/g, ""))) contains.push(h);
      if (starts.length >= MAX_RESULTS) break;
    }
    matches = [...starts, ...contains].slice(0, MAX_RESULTS);
    active = 0;
    list.hidden = false;
    input.setAttribute("aria-expanded", "true");
    list.innerHTML = matches.length
      ? matches
          .map((h, i) => {
            const p = projectOf(h.project);
            return `<button type="button" class="search-item" id="search-option-${i}" data-index="${i}" role="option" tabindex="-1">
              <i class="dot" style="--c:${cssColor(p.color)}"></i><b>${escapeHtml(h.holeId)}</b>
              <span>${escapeHtml(p.label)}${h.year ? ` · ${h.year}` : ""}</span></button>`;
          })
          .join("")
      : `<div class="search-empty">"${escapeHtml(input.value)}" нэртэй цооног олдсонгүй</div>`;
    preview(0);
  };

  const choose = (index) => {
    const hole = matches[index];
    if (!hole) return;
    input.value = hole.holeId;
    close();
    input.blur();
    onSelect(hole.holeId);
  };

  input.addEventListener("input", render);
  input.addEventListener("focus", render);
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      choose(active);
    } else if (event.key === "Escape") {
      close();
      input.blur();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (!matches.length) return;
      event.preventDefault();
      preview((active + (event.key === "ArrowDown" ? 1 : -1) + matches.length) % matches.length);
      document.getElementById(`search-option-${active}`)?.scrollIntoView({ block: "nearest" });
    }
  });
  list.addEventListener("pointerover", (event) => {
    const item = event.target.closest(".search-item");
    if (item && !item.contains(event.relatedTarget)) preview(Number(item.dataset.index));
  });
  list.addEventListener("mousedown", (event) => {
    if (event.target.closest(".search-item")) event.preventDefault();
  });
  list.addEventListener("click", (event) => {
    const item = event.target.closest(".search-item");
    if (item) choose(Number(item.dataset.index));
  });
  input.addEventListener("blur", () => { blurTimer = setTimeout(close, 150); });
}
