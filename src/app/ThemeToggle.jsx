"use client";

import { useEffect, useState } from "react";

export default function ThemeToggle() {
  const [dark, setDark] = useState(false);

  useEffect(() => {
    setDark(localStorage.getItem("theme") === "dark");
  }, []);

  useEffect(() => {
    document.body.classList.toggle("calcite-mode-dark", dark);
    document.body.classList.toggle("calcite-mode-light", !dark);
  }, [dark]);

  function toggleTheme() {
    setDark(!dark);
    localStorage.setItem("theme", dark ? "light" : "dark");
  }

  return (
    <button
      className="round-button"
      id="theme-toggle"
      type="button"
      title="Өнгөний горим"
      aria-pressed={dark}
      onClick={toggleTheme}
    >
      <calcite-icon icon={dark ? "brightness" : "moon"} scale="s" />
    </button>
  );
}
