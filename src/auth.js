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
import { updateHeader } from "./headerState.js";

const APP_ID = process.env.NEXT_PUBLIC_OAUTH_APP_ID;
const PORTAL_URL = (process.env.NEXT_PUBLIC_PORTAL_URL || "https://www.arcgis.com").replace(/\/$/, "");
const REQUIRE = process.env.NEXT_PUBLIC_REQUIRE_LOGIN === "true";
const SHARING = `${PORTAL_URL}/sharing`;

export async function setupAuth() {
  function signIn() {
    updateHeader({ loginError: false });
    esriId.getCredential(SHARING).catch(() => updateHeader({ loginError: true }));
  }

  function signOut() {
    esriId.destroyCredentials();
    window.location.reload();
  }

  updateHeader({
    signIn: APP_ID ? signIn : null,
    signOut,
    requireLogin: Boolean(APP_ID && REQUIRE),
    loginError: false,
    user: null,
  });
  if (!APP_ID) return;

  esriId.registerOAuthInfos([new OAuthInfo({ appId: APP_ID, portalUrl: PORTAL_URL, popup: false })]);
  try {
    // Also finishes a sign-in that just came back from the portal.
    await esriId.checkSignInStatus(SHARING);
    const portal = new Portal({ url: PORTAL_URL, authMode: "immediate" });
    await portal.load();
    updateHeader({ user: portal.user, portalName: portal.name });
  } catch {
    // An anonymous visitor can sign in from the header or the login gate.
  }
}
