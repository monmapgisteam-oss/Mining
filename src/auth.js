/**
 * Sign-in with the organization's ArcGIS account (OAuth 2.0, redirect).
 *
 * .env:
 *   NEXT_PUBLIC_OAUTH_APP_ID   client id of an app registered in the portal
 *   NEXT_PUBLIC_PORTAL_URL     portal, default https://www.arcgis.com
 *   NEXT_PUBLIC_REQUIRE_LOGIN  "true": show a sign-in screen until signed in
 *
 * Without an app id the header button only explains how to set it up.
 * The sign-in screen is a front door, not a lock: what keeps data private
 * is sharing the services only with the organization in the portal (the
 * identity manager then asks for this same sign-in before loading them).
 */
import esriId from "@arcgis/core/identity/IdentityManager";
import OAuthInfo from "@arcgis/core/identity/OAuthInfo";
import Portal from "@arcgis/core/portal/Portal";

const APP_ID = process.env.NEXT_PUBLIC_OAUTH_APP_ID;
const PORTAL_URL = (process.env.NEXT_PUBLIC_PORTAL_URL || "https://www.arcgis.com").replace(/\/$/, "");
const REQUIRE = process.env.NEXT_PUBLIC_REQUIRE_LOGIN === "true";
const SHARING = `${PORTAL_URL}/sharing`;

const escapeHtml = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function initials(name) {
  const parts = String(name || "?").trim().split(/\s+/);
  return (parts[0][0] + (parts[1]?.[0] ?? "")).toUpperCase();
}

export async function setupAuth() {
  const box = document.getElementById("user-box");
  const button = document.getElementById("user-button");
  const menu = document.getElementById("user-menu");
  const gate = document.getElementById("login-gate");
  let user = null;
  let portalName = "";

  const signIn = () => {
    if (!APP_ID) return;
    // Redirects to the portal's sign-in page and back here.
    esriId.getCredential(SHARING).catch(() => showGateError());
  };

  const signOut = () => {
    esriId.destroyCredentials();
    window.location.reload();
  };

  const showGateError = () => {
    const error = gate?.querySelector(".gate-error");
    if (error) error.hidden = false;
  };

  const render = () => {
    const label = button.querySelector(".user-label");
    const avatar = button.querySelector(".user-avatar");
    if (user) {
      label.textContent = user.fullName || user.username;
      avatar.textContent = initials(user.fullName || user.username);
      if (user.thumbnailUrl) avatar.style.backgroundImage = `url("${user.thumbnailUrl}")`;
      avatar.classList.toggle("has-photo", Boolean(user.thumbnailUrl));
      button.classList.add("signed-in");
      menu.innerHTML = `
        <div class="um-head">
          <span class="um-label">Нэвтэрсэн</span>
          <b>${escapeHtml(user.fullName || user.username)}</b>
          <span class="um-sub">${escapeHtml(user.username)}</span>
          ${portalName ? `<span class="um-sub">Байгууллага: ${escapeHtml(portalName)}</span>` : ""}
        </div>
        <button type="button" class="um-item" data-act="signout" role="menuitem">
          <calcite-icon icon="sign-out" scale="s"></calcite-icon>Гарах
        </button>`;
    } else {
      label.textContent = "Нэвтрэх";
      avatar.textContent = "";
      avatar.style.backgroundImage = "";
      button.classList.remove("signed-in");
      menu.innerHTML = APP_ID
        ? ""
        : `<div class="um-head">
            <b>Нэвтрэх тохиргоо хийгдээгүй байна.</b>
            <span class="um-sub">Админ: .env файлд NEXT_PUBLIC_OAUTH_APP_ID-г тохируулна.</span>
          </div>`;
    }
    if (gate) gate.hidden = !(REQUIRE && APP_ID && !user);
  };

  const setMenu = (open) => {
    menu.hidden = !open;
    button.setAttribute("aria-expanded", String(open));
  };

  button.addEventListener("click", () => {
    if (!user && APP_ID) return signIn();
    setMenu(menu.hidden);
  });
  menu.addEventListener("click", (event) => {
    if (event.target.closest('[data-act="signout"]')) signOut();
  });
  document.addEventListener("click", (event) => {
    if (!menu.hidden && !box.contains(event.target)) setMenu(false);
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !menu.hidden) {
      setMenu(false);
      button.focus();
    }
  });
  gate?.querySelector("[data-act='signin']")?.addEventListener("click", signIn);

  render();
  if (!APP_ID) return;

  esriId.registerOAuthInfos([new OAuthInfo({ appId: APP_ID, portalUrl: PORTAL_URL, popup: false })]);
  try {
    // Also finishes a sign-in that just came back from the portal.
    await esriId.checkSignInStatus(SHARING);
    const portal = new Portal({ url: PORTAL_URL, authMode: "immediate" });
    await portal.load();
    user = portal.user;
    portalName = portal.name ?? "";
  } catch {
    user = null; // not signed in
  }
  render();
}
