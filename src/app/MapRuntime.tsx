"use client";

import { useEffect } from "react";

// The root login gate mounts this component only for verified administrators.
export default function MapRuntime() {
  useEffect(() => {
    import("../main").catch((error) => {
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
