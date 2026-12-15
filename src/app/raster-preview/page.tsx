import { readdirSync } from "node:fs";
import { join } from "node:path";
import RasterPreview from "./RasterPreview";

export const metadata = { title: "Цооногийн амсрын растерын дээж" };

export default function RasterPreviewPage() {
  const tileNames = readdirSync(join(process.cwd(), "public", "data", "raster-preview"));
  return <RasterPreview title={metadata.title} tileNames={tileNames} />;
}
