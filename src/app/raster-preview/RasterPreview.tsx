"use client";

import { useEffect, useState } from "react";

const layers = [
  ["geo_2k_tif", "Геологийн зураг 1:2 000"],
  ["2_tif", "Геофизик 2"],
  ["4_tif", "Геофизик 4"],
  ["5_tif", "Геофизик 5"],
];

// Fetch the pilot CSV only after the login gate mounts this page.
// All fields are quoted and each sample occupies one line.
function loadSamples(csv: string, tileNames: string[]) {
  const tiles = new Map(tileNames.map((name) => [name.replace(/\.[^.]+$/, ""), name]));
  const [fields, ...rows] = csv.trim().split(/\r?\n/).map((line) => line.slice(1, -1).split('","'));
  const holes = new Map<string, { id: string; lat: string; lon: string; samples: Record<string, Record<string, string>> }>();

  for (const row of rows) {
    const sample = Object.fromEntries(fields.map((field, i) => [field, row[i]]));
    const { hole_id, raster, lod, tile_row, tile_col, latitude_wgs84, longitude_wgs84 } = sample;
    const tile = tiles.get(`${raster}-${lod}-${tile_row}-${tile_col}`);
    if (!tile) throw new Error(`Missing raster tile for ${hole_id} (${raster})`);
    if (!holes.has(hole_id)) {
      holes.set(hole_id, { id: hole_id, lat: latitude_wgs84, lon: longitude_wgs84, samples: {} });
    }
    holes.get(hole_id)!.samples[raster] = { ...sample, tile };
  }
  return [...holes.values()];
}

function RasterSample({ sample, title }: { sample: Record<string, string>; title: string }) {
  const { tile, tile_url, hole_id, raster, pixel_x, pixel_y, rendered_rgb_hex } = sample;
  // Show 25 × 25 source pixels at 3× scale, centering pixel 12 on the collar.
  const offset = (pixel: string) => `${(12 - Number(pixel)) * 3}px`;
  return (
    <td>
      <span className="mb-2 hidden min-h-9 text-sm leading-[18px] font-semibold max-[720px]:grid max-[720px]:place-items-center">{title}</span>
      <a href={tile_url} aria-label={`${hole_id}, ${raster}, эх тайл`} className="inline-block align-top">
        <span
          className="relative grid size-[75px] place-items-center bg-no-repeat outline outline-[#a5b4af] [image-rendering:pixelated]"
          style={{
            backgroundImage: `url(/data/raster-preview/${tile})`,
            backgroundSize: "768px 768px",
            backgroundPosition: `${offset(pixel_x)} ${offset(pixel_y)}`,
          }}
        >
          <span className="box-border size-2.5 rounded-full border border-solid border-white shadow-[0_0_0_1px_#111]" />
        </span>
      </a>
      <code className="mt-1 block text-[13px] whitespace-nowrap">
        <i className="mr-1 inline-block box-border size-2.5 border border-solid border-black/20" style={{ backgroundColor: rendered_rgb_hex }} />
        {rendered_rgb_hex}
      </code>
    </td>
  );
}

export default function RasterPreview({ title, tileNames }: { title: string; tileNames: string[] }) {
  const [holes, setHoles] = useState<ReturnType<typeof loadSamples> | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    fetch("/data/collar_raster_pilot.csv", { signal: controller.signal })
      .then((res) => {
        if (!res.ok) throw new Error("Raster sample download failed");
        return res.text();
      })
      .then((csv) => setHoles(loadSamples(csv, tileNames)))
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [tileNames]);

  if (failed) return <p role="alert">Растерын дээж ачаалахад алдаа гарлаа.</p>;
  if (!holes) return <p role="status">Растерын дээж ачаалж байна…</p>;
  return (
    <main className="h-dvh overflow-auto bg-(--app-bg) font-sans text-base leading-normal text-(--app-text)">
      <article className="mx-auto box-border max-w-[920px] px-3.5 py-6">
        <h1 className="m-0 text-[clamp(22px,4vw,34px)]">{title}</h1>
        <p className="mt-2 mb-4">
          Цагирагийн төвд амсар таарсан пиксел байна. Доорх код нь тэр пикселийн RGB өнгө. Аль нэг зургийг дарж ArcGIS-ийн эх тайлыг нээнэ.
        </p>
        <div className="overflow-x-auto rounded-xl bg-(--app-card) shadow-(--app-shadow)">
          <table className="w-full border-collapse text-center max-[720px]:block [&_td]:p-2.5 [&_th]:p-2.5 [&_tr]:border-0 [&_tr]:border-b [&_tr]:border-solid [&_tr]:border-(--app-border)">
            <thead className="bg-(--app-accent-soft) text-sm max-[720px]:sr-only">
              <tr>
                <th scope="col" className="text-left whitespace-nowrap">Цооног · WGS 84</th>
                {layers.map(([id, title]) => <th scope="col" key={id}>{title}</th>)}
              </tr>
            </thead>
            <tbody className="max-[720px]:block">
              {holes.map(({ id, lat, lon, samples }) => (
                <tr key={id} className="max-[720px]:grid max-[720px]:grid-cols-2 max-[720px]:pb-3">
                  <th scope="row" className="text-left whitespace-nowrap max-[720px]:col-span-full max-[720px]:flex max-[720px]:items-center max-[720px]:justify-between max-[720px]:bg-(--app-accent-soft)">
                    {id}
                    <small className="block font-normal text-(--app-text-2) tabular-nums">
                      {lat}° N<br />{lon}° E
                    </small>
                  </th>
                  {layers.map(([layer, title]) => <RasterSample key={layer} title={title} sample={samples[layer]} />)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 mb-4">
          Багана бүр хамгийн нарийн нийтэлсэн түвшний 25 × 25 пикселийг харуулна. Геологийн зураг 17-р түвшин, геофизикийн зургууд 14-р түвшин тул хамрах газрын хэмжээ өөр. Геологийн нэгж болон геофизикийн хэмжилтийг тайлбарлахад эх өгөгдөл, өнгөний хуваарь хэрэгтэй.
        </p>
        <p className="mt-2 mb-4 [&_a]:text-(--app-accent-text)">
          <a href="/data/collar_raster_pilot.csv" download>CSV хүснэгт</a>
          {" · "}
          <a href="https://services7.arcgis.com/iErGCwr6emXIFjPR/ArcGIS/rest/services/Collar_update/FeatureServer/1">
            Цооногийн координатын эх сурвалж
          </a>
        </p>
      </article>
    </main>
  );
}
