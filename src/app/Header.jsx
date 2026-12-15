import ThemeToggle from "./ThemeToggle";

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

function HoleSearch() {
  return (
    <div
      id="search"
      className="search relative flex h-[34px] min-w-[140px] basis-60 items-center gap-2 rounded-full border border-solid border-(--app-border) bg-(--app-card-2) px-2.5 text-(--app-text-3) focus-within:border-(--app-accent) focus-within:shadow-[0_0_0_3px_var(--app-accent-soft)] max-[641px]:col-span-full max-[641px]:min-w-0"
    >
      <calcite-icon icon="search" scale="s" />
      <input
        className="min-w-0 flex-1 border-0 bg-transparent [font-family:inherit] text-[0.82rem] text-(--app-text) outline-none max-[641px]:text-[1rem]"
        id="hole-search"
        type="search"
        autoComplete="off"
        spellCheck={false}
        placeholder="Цооног хайх (ж: CEN-10207)"
        aria-label="Цооног хайх"
      />
      <div
        className="search-results absolute inset-x-0 top-11 z-20 max-h-[min(300px,40dvh)] overflow-y-auto rounded-xl border border-solid border-(--app-border) bg-(--app-card) p-1.5 shadow-[0_10px_30px_rgb(0_0_0/18%)]"
        id="search-results"
        role="listbox"
        hidden
      />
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
      <div className="user-box relative" id="user-box">
        <button
          className="user-button inline-flex h-[38px] cursor-pointer items-center gap-2 rounded-full border border-solid border-(--app-accent) bg-(--app-accent) py-0 pr-3.5 pl-2.5 [font-family:inherit] text-[0.8rem] font-semibold whitespace-nowrap text-white hover:brightness-108 max-[1301px]:w-[38px] max-[1301px]:justify-center max-[1301px]:px-0"
          id="user-button"
          type="button"
          aria-haspopup="menu"
          aria-expanded="false"
        >
          <span className="user-avatar hidden" aria-hidden="true" />
          <calcite-icon class="user-icon" icon="user" scale="s" />
          <span className="user-label max-w-[140px] truncate max-[1301px]:hidden">Нэвтрэх</span>
        </button>
        <div
          className="user-menu absolute top-[calc(100%+8px)] right-0 z-40 min-w-60 rounded-xl border border-solid border-(--app-border) bg-(--app-card) p-1.5 text-(--app-text) shadow-[0_8px_28px_rgb(0_0_0/18%)]"
          id="user-menu"
          role="menu"
          hidden
        />
      </div>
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

export function LoginGate() {
  return (
    <div
      className="login-gate fixed inset-0 z-100 grid place-items-center overflow-auto bg-(--app-bg)/82 backdrop-blur-[10px]"
      id="login-gate"
      hidden
    >
      <div className="gate-card box-border w-[min(380px,100%-32px)] rounded-2xl border border-t-4 border-solid border-(--app-border) border-t-(--app-accent) bg-(--app-card) px-7 pt-8 pb-6.5 text-center text-(--app-text) shadow-[0_16px_48px_rgb(0_0_0/20%)]">
        <img src="/erdenet-logo.png" alt="" className="gate-logo h-auto w-[92px]" />
        <h2 className="mx-0 mt-3 mb-0.5 text-[1.05rem] tracking-[0.03em] text-(--app-accent-text)">
          “ЭРДЭНЭТ ҮЙЛДВЭР” ТӨҮГ
        </h2>
        <p className="gate-sub m-0 mb-4.5 text-[0.8rem] text-(--app-text-3)">Геологийн мэдээллийн систем</p>
        <p>Системд нэвтэрч орно уу</p>
        <button
          type="button"
          className="gate-button mx-0 mt-1 mb-2.5 inline-flex h-[42px] w-full cursor-pointer items-center justify-center gap-2 rounded-[10px] border-0 bg-(--app-accent) [font-family:inherit] [font-size:inherit] font-semibold text-white hover:brightness-108"
          data-act="signin"
        >
          <calcite-icon icon="sign-in" scale="s" />
          ArcGIS бүртгэлээр нэвтрэх
        </button>
        <p className="gate-note m-0 text-[0.75rem] text-(--app-text-3)">Байгууллагын ArcGIS бүртгэлээрээ нэвтэрнэ.</p>
        <p className="gate-error m-0 mt-2.5 text-[0.8rem] text-[#c0392b]" hidden>
          Нэвтэрч чадсангүй. Дахин оролдоно уу.
        </p>
      </div>
    </div>
  );
}
