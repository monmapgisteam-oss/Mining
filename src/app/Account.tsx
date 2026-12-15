"use client";

import { useEffect, useRef, useState } from "react";
import { updateHeader, useHeaderState, type LoginStatus } from "../headerState";

const notices: Partial<Record<LoginStatus, string>> = {
  unconfigured: "ArcGIS нэвтрэлтийг идэвхжүүлээгүй байна.",
  unavailable: "Нэвтрэх үйлчилгээнд холбогдож чадсангүй.",
  blocked: "Нэвтрэх цонхыг браузер хаалаа. Цонх нээхийг зөвшөөрнө үү.",
  cancelled: "Нэвтрэлт цуцлагдлаа.",
  denied: "Энэ бүртгэл админ эрхгүй байна. Байгууллагын админ бүртгэлээр нэвтэрнэ үү.",
  failed: "Нэвтэрч чадсангүй. Дахин оролдоно уу.",
};

const primaryButton = "inline-flex min-h-[42px] w-full cursor-pointer items-center justify-center gap-2 rounded-[10px] border-0 bg-(--app-accent-text) px-3 py-2 [font-family:inherit] text-[0.85rem] font-semibold text-(--calcite-color-text-inverse) hover:brightness-108 disabled:cursor-wait disabled:opacity-75";

function ArcGISLogin() {
  const { loginStatus, portalUrl, signIn } = useHeaderState();
  const checking = loginStatus === "checking";
  const busy = checking || loginStatus === "signing-in";
  const retry = ["blocked", "failed", "cancelled"].includes(loginStatus);
  const host = portalUrl?.replace(/^https:\/\//, "");
  const online = !host || /(^|\.)arcgis\.com$/i.test(host);

  return (
    <div className="grid gap-3.5 text-left">
      <div className="flex items-center justify-center gap-2.5">
        <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-(--app-accent-soft) text-(--app-accent-text)">
          <calcite-icon icon={online ? "arcgis-online" : "arcgis-enterprise"} scale="m" />
        </span>
        <strong className="text-[0.98rem]">{online ? "ArcGIS Online" : "ArcGIS Enterprise"}</strong>
      </div>
      {notices[loginStatus] && (
        <p className="m-0 rounded-lg bg-(--app-card-2) px-3 py-2.5 text-[0.8rem] leading-relaxed text-(--app-text-2)" role="status">
          {notices[loginStatus]}
        </p>
      )}
      {(busy || signIn) && (
        <button
          type="button" className={primaryButton} data-act="signin"
          disabled={busy} aria-busy={busy} onClick={() => signIn?.()}
        >
          {busy ? <span className="spinner" aria-hidden="true" /> : <calcite-icon icon="sign-in" scale="s" />}
          {checking ? "Бүртгэл шалгаж байна…" : busy ? "Нэвтэрч байна…" :
            loginStatus === "denied" ? "Өөр бүртгэлээр нэвтрэх" : "ArcGIS бүртгэлээр нэвтрэх"}
        </button>
      )}
      {retry && (
        <button type="button" className="um-item justify-center" onClick={() => signIn?.({ redirect: true })}>
          Энэ цонхонд нэвтрэх
        </button>
      )}
    </div>
  );
}

function CloseButton({ onClick }: { onClick: () => void }) {
  return (
    <button className="round-button small shrink-0" type="button" aria-label="Хаах" onClick={onClick}>
      <calcite-icon icon="x" scale="s" />
    </button>
  );
}

function Avatar({ photo }: { photo?: string | null }) {
  const [broken, setBroken] = useState(false);
  return (
    <span className="user-avatar shrink-0 overflow-hidden" aria-hidden="true">
      {photo && !broken
        ? <img className="size-full object-cover" alt="" src={photo} onError={() => setBroken(true)} />
        : <calcite-icon icon="user" scale="s" />}
    </span>
  );
}

export function AccountButton() {
  const { user, signOut } = useHeaderState();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  function dismiss() {
    setOpen(false);
    button.current?.focus();
  }

  useEffect(() => {
    if (!open) return;
    function outside(event: Event) {
      if (event.target instanceof Node && !box.current?.contains(event.target)) setOpen(false);
    }
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape") dismiss();
    }
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  if (!user) return null;
  return (
    <div className="user-box relative min-w-0" id="user-box" ref={box}>
      <button
        ref={button}
        className="user-button signed-in inline-flex h-[38px] max-w-full cursor-pointer items-center justify-center gap-2 rounded-full border border-solid border-(--app-border) bg-(--app-card) py-0 pr-3 pl-[3px] [font-family:inherit] text-[0.8rem] font-semibold text-(--app-text) hover:bg-(--app-card-2) max-[901px]:w-[38px] max-[901px]:px-0"
        id="user-button"
        type="button"
        aria-expanded={open}
        aria-controls="user-menu"
        aria-label="Хэрэглэгчийн цэс"
        aria-describedby="account-name"
        onClick={() => setOpen(!open)}
      >
        <Avatar photo={user.thumbnailUrl} />
        <bdi id="account-name" data-no-i18n="" className="max-w-[136px] truncate max-[901px]:hidden">{user.displayName}</bdi>
      </button>
      <section
        className="user-menu absolute top-[calc(100%+8px)] right-0 z-60 box-border max-h-[calc(100dvh-72px)] w-[min(240px,100vw-24px)] overflow-y-auto rounded-[14px] border border-solid border-(--app-border) bg-(--app-card) p-3 text-(--app-text) shadow-[0_8px_28px_rgb(0_0_0/18%)]"
        id="user-menu" aria-label="ArcGIS" hidden={!open}
      >
        {open && (
          <>
            <div className="mb-3 flex items-center justify-between gap-3 pl-2.5">
              <div className="grid min-w-0 gap-1">
                <span className="um-label">Нэвтэрсэн</span>
                <bdi className="wrap-anywhere text-[0.9rem] font-semibold" data-no-i18n="">{user.displayName}</bdi>
              </div>
              <CloseButton onClick={dismiss} />
            </div>
            <button type="button" className="um-item" data-act="signout" onClick={signOut}>
              <calcite-icon icon="sign-out" scale="s" />
              Гарах
            </button>
          </>
        )}
      </section>
    </div>
  );
}

let startup: Promise<void> | undefined;
async function initialize() {
  const dark = localStorage.getItem("theme") === "dark";
  document.body.classList.toggle("calcite-mode-dark", dark);
  document.body.classList.toggle("calcite-mode-light", !dark);
  const [{ setupAuth }, { setupI18n }] = await Promise.all([
    import("../auth"),
    import("../i18n"),
    import("@esri/calcite-components/components/calcite-icon"),
  ]);
  setupI18n();
  await setupAuth();
}

export function LoginGate({ children }: { children: React.ReactNode }) {
  const { user, loginStatus } = useHeaderState();
  useEffect(() => {
    // Keep one OAuth handshake across React Strict Mode effect runs.
    startup ??= initialize().catch(() => updateHeader({ loginStatus: "unavailable" }));
  }, []);

  if (user && loginStatus === "signed-in") return children;
  return (
    <div
      id="login-gate" role="dialog" aria-modal="true" aria-labelledby="gate-title"
      className="fixed inset-0 z-100 flex overflow-auto p-4"
    >
      <div className="gate-card m-auto box-border w-full max-w-[400px] min-w-0 rounded-[20px] p-6 text-center text-(--app-text) sm:p-8">
        <img src="/erdenet-logo.png" alt="" className="gate-logo h-auto w-[92px]" />
        <h2 id="gate-title" className="mx-0 mt-3 mb-0.5 text-[1.05rem] tracking-[0.03em] text-(--app-accent-text)">
          “ЭРДЭНЭТ ҮЙЛДВЭР” ТӨҮГ
        </h2>
        <p className="mt-0 mb-5 border-0 border-b border-solid border-(--app-border) pb-5 text-[0.8rem] text-(--app-text-2)">Геологийн мэдээллийн систем</p>
        <ArcGISLogin />
      </div>
    </div>
  );
}
