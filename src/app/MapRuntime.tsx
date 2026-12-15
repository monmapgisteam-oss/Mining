"use client";

import { useEffect } from "react";
import { updateHeader, useHeaderState } from "../headerState";

// Register OAuth before a secured layer can prompt, even in guest mode.
// The login screen also needs icons and translations before the map starts.
let startup: Promise<void> | undefined;
async function initialize() {
  const [{ setupAuth }, { setupI18n }] = await Promise.all([
    import("../auth"),
    import("../i18n"),
    import("@esri/calcite-components/components/calcite-icon"),
  ]);
  setupI18n();
  await setupAuth();
}

export default function MapRuntime() {
  const { user, requireLogin } = useHeaderState();
  const canLoad = !requireLogin || Boolean(user);

  useEffect(() => {
    // Keep a single SDK session across React Strict Mode effect runs.
    startup ??= initialize().catch(() => updateHeader({ loginStatus: "unavailable" }));
    if (!canLoad) return;
    startup.then(() => import("../main")).catch((error) => {
      console.error("Газрын зураг ачаалахад алдаа гарлаа", error);
      const status = document.getElementById("load-status");
      if (status) {
        status.hidden = false;
        status.textContent = "Газрын зураг ачаалахад алдаа гарлаа. Хуудсыг дахин ачаална уу.";
      }
    });
  }, [canLoad]);

  return null;
}
