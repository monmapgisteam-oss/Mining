import "@esri/calcite-components/main.css";
import "@arcgis/core/assets/esri/themes/light/main.css";
import "../style.css";

export const metadata = {
  title: "Эрдэнэт үйлдвэр — Геологийн 3D систем",
  icons: { icon: "/erdenet-logo.png" },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="mn">
      <body className="calcite-mode-light">{children}</body>
    </html>
  );
}
