import esriId from "@arcgis/core/identity/IdentityManager";
import OAuthInfo from "@arcgis/core/identity/OAuthInfo";
import Portal from "@arcgis/core/portal/Portal";
import { updateHeader } from "./headerState";

const appId = process.env.NEXT_PUBLIC_OAUTH_APP_ID?.trim();
const portalUrl = (process.env.NEXT_PUBLIC_PORTAL_URL?.trim() || "https://www.arcgis.com").replace(/\/+$/, "");
const sharing = portalUrl + "/sharing";

export async function setupAuth() {
  const portalAddress = new URL(portalUrl);
  if (portalAddress.protocol !== "https:" || portalAddress.username || portalAddress.password ||
      portalAddress.search || portalAddress.hash) {
    updateHeader({ loginStatus: "unavailable" });
    return;
  }
  updateHeader({ portalUrl });
  if (!appId) {
    updateHeader({ loginStatus: "unconfigured" });
    return;
  }

  const info = new OAuthInfo({
    appId,
    portalUrl,
    authNamespace: "mining-" + appId,
    flowType: "auto",
    // A same-tab return must redeem its code with the original page URL.
    // Switch to the popup callback after checking for that return.
    popup: false,
    popupCallbackUrl: new URL("/oauth-callback.html", window.location.origin).href,
  });
  esriId.registerOAuthInfos([info]);

  async function showAccount() {
    // The SDK owns the credentials. Loading the profile must never open a second prompt.
    const portal = new Portal({ url: portalUrl, authMode: "no-prompt" });
    await portal.load();
    if (!portal.user?.username) throw new Error("ArcGIS profile unavailable");
    const { username, fullName, thumbnailUrl } = portal.user;
    updateHeader({
      user: { username, fullName, thumbnailUrl },
      portalName: portal.name,
      loginStatus: "signed-in",
    });
  }

  let busy = false;
  async function signIn({ redirect = false } = {}) {
    if (busy) return;
    busy = true;
    updateHeader({ loginStatus: "signing-in" });
    info.popup = !redirect;
    try {
      await esriId.getCredential(sharing, { oAuthPopupConfirmation: false });
      await showAccount();
    } catch (error) {
      const name = error && typeof error === "object" && "name" in error ? error.name : "";
      if (name === "identity-manager:popup-blocked") updateHeader({ loginStatus: "blocked" });
      else if (name === "identity-manager:user-aborted") updateHeader({ loginStatus: "cancelled" });
      else updateHeader({ loginStatus: "failed" });
    } finally {
      info.popup = true;
      busy = false;
    }
  }

  function signOut() {
    esriId.destroyCredentials();
    // Drop any protected feature data still held in the map.
    window.location.reload();
  }

  updateHeader({ signIn, signOut });
  try {
    await esriId.checkSignInStatus(sharing);
  } catch {
    updateHeader({ loginStatus: "ready" });
    // A secured layer can also prompt the visitor through the SDK.
    const handle = esriId.on("credential-create", ({ credential }) => {
      if (credential !== esriId.findCredential(sharing)) return;
      handle.remove();
      if (!busy) showAccount().catch(() => updateHeader({ loginStatus: "failed" }));
    });
    return;
  } finally {
    info.popup = true;
  }
  try {
    await showAccount();
  } catch {
    updateHeader({ loginStatus: "failed" });
  }
}
