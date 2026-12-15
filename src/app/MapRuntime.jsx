"use client";

import { useEffect } from "react";

export default function MapRuntime() {
  useEffect(() => {
    // ArcGIS upgrades the map elements in place. Load the single shared map
    // only after React has hydrated the controls and the browser DOM is ready.
    import("../main.js").catch((error) => {
      console.error("Газрын зураг ачаалахад алдаа гарлаа", error);
      const status = document.getElementById("load-status");
      if (status) {
        status.hidden = false;
        status.textContent = "Газрын зураг ачаалахад алдаа гарлаа. Хуудсыг дахин ачаална уу.";
      }
    });
  }, []);

  return null;
}
