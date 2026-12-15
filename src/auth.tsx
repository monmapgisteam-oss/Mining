import esriId from "@arcgis/core/identity/IdentityManager";
import type Credential from "@arcgis/core/identity/Credential";
import OAuthInfo from "@arcgis/core/identity/OAuthInfo";
import Portal from "@arcgis/core/portal/Portal";
import { updateHeader } from "./headerState";

const appId = process.env.NEXT_PUBLIC_OAUTH_APP_ID?.trim();
const portalUrl = process.env.NEXT_PUBLIC_PORTAL_URL?.trim().replace(/\/+$/, "") || "";
const sharing = portalUrl + "/sharing";

function isPortalAdmin(portal: Portal, host: string) {
  const user = portal.user;
  // A custom role can also report org_admin as its base role.
  if (!user?.username || user.role !== "org_admin" || user.roleId) return false;
  if (user.orgId && user.orgId !== portal.id) return false;
  // Enterprise authenticates against a single portal. ArcGIS Online also
  // accepts accounts from other organizations, so bind it to the requested org.
  if (portal.isPortal) return true;
  return Boolean(portal.id && user.orgId === portal.id && portal.urlKey &&
    host === portal.urlKey.toLowerCase() + ".maps.arcgis.com");
}

export async function setupAuth() {
  if (!portalUrl || !appId) {
    updateHeader({ loginStatus: "unconfigured" });
    return;
  }
  const portalAddress = new URL(portalUrl);
  if (portalAddress.protocol !== "https:" || portalAddress.username || portalAddress.password ||
      portalAddress.search || portalAddress.hash || /^(www\.)?arcgis\.com$/.test(portalAddress.hostname)) {
    updateHeader({ loginStatus: "unavailable" });
    return;
  }
  updateHeader({ portalUrl });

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

  async function verifyAccount(credential: Credential) {
    // Read the current role from the configured portal on every sign-in and restore.
    const portal = new Portal({ url: portalUrl, authMode: "no-prompt" });
    try {
      await portal.load();
      if (!portal.user?.username || esriId.findCredential(sharing) !== credential) {
        throw new Error("ArcGIS profile unavailable");
      }
    } catch {
      esriId.destroyCredentials();
      updateHeader({ user: null, portalName: null, loginStatus: "failed" });
      return;
    }
    if (!isPortalAdmin(portal, portalAddress.hostname)) {
      esriId.destroyCredentials();
      updateHeader({ user: null, portalName: null, loginStatus: "denied" });
      return;
    }

    credential.on("destroy", () => {
      updateHeader({ user: null, portalName: null, loginStatus: "ready" });
      // Discard map layers and in-memory data belonging to the old session.
      window.location.reload();
    });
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
      const credential = await esriId.getCredential(sharing, { oAuthPopupConfirmation: false });
      await verifyAccount(credential);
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

  updateHeader({ signIn, signOut: () => esriId.destroyCredentials() });
  let credential: Credential;
  try {
    credential = await esriId.checkSignInStatus(sharing);
  } catch {
    updateHeader({ loginStatus: "ready" });
    return;
  } finally {
    info.popup = true;
  }
  await verifyAccount(credential);
}
