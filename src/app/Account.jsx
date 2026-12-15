"use client";

import { useEffect, useRef, useState } from "react";
import { useHeaderState } from "../headerState.js";

function initials(name) {
  const parts = String(name || "?").trim().split(/\s+/);
  return ((parts[0][0] ?? "?") + (parts[1]?.[0] ?? "")).toUpperCase();
}

export function AccountButton() {
  const { user, portalName, signIn, signOut } = useHeaderState();
  const [open, setOpen] = useState(false);
  const box = useRef(null);
  const button = useRef(null);
  const name = user ? user.fullName || user.username : "Нэвтрэх";
  const photo = user?.thumbnailUrl;

  useEffect(() => {
    if (!open) return;
    function outside(event) {
      if (!box.current.contains(event.target)) setOpen(false);
    }
    function escape(event) {
      if (event.key === "Escape") {
        setOpen(false);
        button.current.focus();
      }
    }
    document.addEventListener("click", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("click", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  return (
    <div className="user-box relative" id="user-box" ref={box}>
      <button
        ref={button}
        className={`user-button inline-flex h-[38px] cursor-pointer items-center gap-2 rounded-full border border-solid border-(--app-accent) bg-(--app-accent) py-0 pr-3.5 pl-2.5 [font-family:inherit] text-[0.8rem] font-semibold whitespace-nowrap text-white hover:brightness-108 max-[1301px]:w-[38px] max-[1301px]:justify-center max-[1301px]:px-0${user ? " signed-in" : ""}`}
        id="user-button"
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls="user-menu"
        aria-label={name}
        onClick={() => !user && signIn ? signIn() : setOpen(!open)}
      >
        <span
          className={photo ? "user-avatar hidden has-photo" : "user-avatar hidden"}
          aria-hidden="true"
          style={photo ? { backgroundImage: `url("${photo}")` } : undefined}
        >
          {user && initials(name)}
        </span>
        <calcite-icon class="user-icon" icon="user" scale="s" />
        <span className="user-label max-w-[140px] truncate max-[1301px]:hidden">{name}</span>
      </button>
      <div
        className="user-menu absolute top-[calc(100%+8px)] right-0 z-40 min-w-60 rounded-xl border border-solid border-(--app-border) bg-(--app-card) p-1.5 text-(--app-text) shadow-[0_8px_28px_rgb(0_0_0/18%)]"
        id="user-menu"
        role="menu"
        hidden={!open}
      >
        {user ? (
          <>
            <div className="um-head max-w-72 wrap-anywhere">
              <span className="um-label">Нэвтэрсэн</span>
              <b>{name}</b>
              <span className="um-sub">{user.username}</span>
              {portalName && <span className="um-sub">Байгууллага: {portalName}</span>}
            </div>
            <button type="button" className="um-item" data-act="signout" role="menuitem" onClick={signOut}>
              <calcite-icon icon="sign-out" scale="s" />
              Гарах
            </button>
          </>
        ) : !signIn && (
          <div className="um-head wrap-anywhere">
            <b>Нэвтрэх тохиргоо хийгдээгүй байна.</b>
            <span className="um-sub">Админ: .env файлд NEXT_PUBLIC_OAUTH_APP_ID-г тохируулна.</span>
          </div>
        )}
      </div>
    </div>
  );
}

export function LoginGate() {
  const { user, requireLogin, loginError, signIn } = useHeaderState();
  return (
    <div
      className="login-gate fixed inset-0 z-100 grid place-items-center overflow-auto bg-(--app-bg)/82 backdrop-blur-[10px]"
      id="login-gate"
      hidden={!requireLogin || Boolean(user)}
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
          onClick={signIn}
        >
          <calcite-icon icon="sign-in" scale="s" />
          ArcGIS бүртгэлээр нэвтрэх
        </button>
        <p className="gate-note m-0 text-[0.75rem] text-(--app-text-3)">Байгууллагын ArcGIS бүртгэлээрээ нэвтэрнэ.</p>
        <p className="gate-error m-0 mt-2.5 text-[0.8rem] text-[#c0392b]" hidden={!loginError}>
          Нэвтэрч чадсангүй. Дахин оролдоно уу.
        </p>
      </div>
    </div>
  );
}
