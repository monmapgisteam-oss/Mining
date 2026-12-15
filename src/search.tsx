"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { projectOf, cssColor } from "./projects";
import { updateHeader, useHeaderState } from "./headerState";

import type { HeaderState } from "./headerState";
import type { Collar, Drill } from "./drillholes";

const MAX_RESULTS = 8;

export function setupSearch(getCollars: Drill["getCollars"], onSelect: HeaderState["onSelect"], onPreview: HeaderState["onPreview"]) {
  getCollars().then((collars) => {
    const holes = collars.filter((c) => c.holeId).sort((a, b) => String(a.holeId).localeCompare(String(b.holeId)));
    updateHeader({ holes, onSelect, onPreview });
  });
}

function findMatches(holes: Collar[], value: string) {
  const query = value.trim().toUpperCase().replace(/\s+/g, "");
  if (!query) return [];
  const normalized = query.replace(/[-_]/g, "");
  const starts = [];
  const contains = [];
  for (const hole of holes) {
    const id = String(hole.holeId).toUpperCase();
    if (id.startsWith(query)) starts.push(hole);
    else if (contains.length < MAX_RESULTS && id.replace(/[-_]/g, "").includes(normalized)) contains.push(hole);
    if (starts.length === MAX_RESULTS) break;
  }
  return [...starts, ...contains].slice(0, MAX_RESULTS);
}

export function HoleSearch() {
  const { holes, onSelect, onPreview } = useHeaderState();
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const blurTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const matches = useMemo(() => findMatches(holes, query), [holes, query]);
  const open = Boolean(query.trim());
  const selected = matches[active];

  useEffect(() => {
    if (open) onPreview?.(selected ?? null);
  }, [open, selected, onPreview]);

  useEffect(() => () => {
    clearTimeout(blurTimer.current);
    onPreview?.(null);
  }, [onPreview]);

  function close() {
    clearTimeout(blurTimer.current);
    setQuery("");
    // Restore the preview's viewpoint before the map flies to a chosen hole.
    onPreview?.(null);
  }

  function search(event: React.SyntheticEvent<HTMLInputElement>) {
    clearTimeout(blurTimer.current);
    const value = event.currentTarget.value;
    if (!value.trim()) return close();
    setQuery(value);
    setActive(0);
  }

  function choose(hole: Collar | undefined) {
    if (!hole || !input.current) return;
    input.current.value = hole.holeId;
    input.current?.blur();
    close();
    onSelect?.(hole.holeId);
  }

  function handleKey(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter") {
      event.preventDefault();
      choose(selected);
    } else if (event.key === "Escape") {
      input.current?.blur();
      close();
    } else if (matches.length && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
      event.preventDefault();
      const next = (active + (event.key === "ArrowDown" ? 1 : -1) + matches.length) % matches.length;
      setActive(next);
      list.current?.children[next]?.scrollIntoView({ block: "nearest" });
    }
  }

  return (
    <div
      id="search"
      className="search relative flex h-[34px] min-w-[140px] basis-60 items-center gap-2 rounded-full border border-solid border-(--app-border) bg-(--app-card-2) px-2.5 text-(--app-text-3) focus-within:border-(--app-accent) focus-within:shadow-[0_0_0_3px_var(--app-accent-soft)] max-[641px]:col-span-full max-[641px]:min-w-0"
    >
      <calcite-icon icon="search" scale="s" />
      <input
        ref={input}
        className="min-w-0 flex-1 border-0 bg-transparent [font-family:inherit] text-[0.82rem] text-(--app-text) outline-none max-[641px]:text-[1rem]"
        id="hole-search"
        type="search"
        autoComplete="off"
        spellCheck={false}
        placeholder="Цооног хайх (ж: CEN-10207)"
        aria-label="Цооног хайх"
        role="combobox"
        aria-controls="search-results"
        aria-expanded={open}
        aria-autocomplete="list"
        aria-activedescendant={selected ? `search-option-${active}` : undefined}
        onInput={search}
        onFocus={search}
        onKeyDown={handleKey}
        onBlur={() => { blurTimer.current = setTimeout(close, 150); }}
      />
      <div
        ref={list}
        className="search-results absolute inset-x-0 top-11 z-20 max-h-[min(300px,40dvh)] overflow-y-auto rounded-xl border border-solid border-(--app-border) bg-(--app-card) p-1.5 shadow-[0_10px_30px_rgb(0_0_0/18%)]"
        id="search-results"
        role="listbox"
        hidden={!open}
      >
        {open && !matches.length && <div className="search-empty break-words">"{query}" нэртэй цооног олдсонгүй</div>}
        {matches.map((hole, index) => {
          const project = projectOf(hole.project);
          return (
            <button
              key={`${hole.holeId}-${index}`}
              type="button"
              className={index === active ? "search-item active" : "search-item"}
              id={`search-option-${index}`}
              data-index={index}
              role="option"
              aria-selected={index === active}
              tabIndex={-1}
              onPointerEnter={() => setActive(index)}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => choose(hole)}
            >
              <i className="dot shrink-0" style={{ "--c": cssColor(project.color) }} />
              <b className="truncate">{hole.holeId}</b>
              <span className="text-right">{project.label}{hole.year ? ` · ${hole.year}` : ""}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
