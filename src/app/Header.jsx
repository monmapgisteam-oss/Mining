import { HoleSearch } from "../search.jsx";
import { AccountButton } from "./Account";
import ThemeToggle from "./ThemeToggle";

export { LoginGate } from "./Account";

function Brand() {
  return (
    <div className="brand flex flex-none items-center gap-3.5">
      <div
        id="app-logo"
        className="brand-logo grid h-12 w-[78px] box-border place-items-center overflow-hidden rounded-[10px] border border-solid border-(--app-border) bg-(--app-card) px-1.5 py-1 max-[1001px]:h-[42px] max-[1001px]:w-16 max-[361px]:w-[52px]"
      >
        <img className="size-full object-contain" src="/erdenet-logo.png" alt="Эрдэнэт үйлдвэр" />
      </div>
      <div className="brand-text max-[1001px]:hidden">
        <h1 className="m-0 text-[1.08rem] font-extrabold tracking-[0.02em] whitespace-nowrap text-(--app-accent-text)">
          “ЭРДЭНЭТ ҮЙЛДВЭР” ТӨҮГ
        </h1>
        <nav className="crumbs mt-0.5 flex items-center gap-1.5 text-[0.78rem] text-(--app-text-3) max-[1651px]:hidden">
          <span>Геологийн мэдээллийн систем</span>
          <calcite-icon icon="chevron-right" scale="s" />
          <span id="crumb-mode">Цооногийн 3D газрын зураг</span>
        </nav>
      </div>
    </div>
  );
}

function HeaderActions() {
  return (
    <div className="topbar-end flex items-center gap-2.5 max-[641px]:col-start-3 max-[641px]:row-start-1 max-[641px]:gap-1.5">
      <ThemeToggle />
      <button
        className="round-button lang-button"
        id="lang-toggle"
        type="button"
        data-no-i18n=""
        title="Switch to English"
        aria-label="Switch to English"
      >
        <span className="lang-code text-[0.72rem] font-bold tracking-[0.04em]">EN</span>
      </button>
      <AccountButton />
    </div>
  );
}

export function Header() {
  return (
    <header className="topbar flex items-center justify-between gap-4 bg-(--app-card) px-3 py-1.5 max-[1001px]:relative max-[1001px]:gap-2.5 max-[1001px]:py-2 max-[641px]:grid max-[641px]:grid-cols-[auto_minmax(0,1fr)_auto] max-[641px]:gap-x-2 max-[641px]:gap-y-1.5">
      <Brand />
      <div
        className="header-filters relative ml-auto flex min-w-0 flex-none items-end gap-2.5 max-[1001px]:static max-[641px]:col-start-2 max-[641px]:ml-0"
        id="header-filters"
      />
      <HoleSearch />
      <HeaderActions />
    </header>
  );
}
