import type { Drill } from "./drillholes";
import { Fragment, useEffect, useState } from "react";

type LocationPromise = ReturnType<Drill["getCollarPoint"]>;
type Catalog = {
  holes: Record<string, { xy: number[]; classes: (number | keyof typeof statuses)[] }>;
  rasters: { title: string; unit: string; labels: string[] }[];
};
type Classes = { message: string; rows?: { title: string; known: boolean; value: string }[] };

// Per-collar surface classifications sampled from published, georeferenced map sheets.
const dataUrl = "/data/collar-raster-classes";
let catalogRequest: Promise<Catalog> | null;

function loadCatalog() {
  catalogRequest ??= fetch(`${dataUrl}.json`)
    .then((response) => {
      if (!response.ok) throw new Error(`Raster catalog: ${response.status}`);
      return response.json();
    })
    .catch((error) => {
      catalogRequest = null;
      throw error;
    });
  return catalogRequest;
}

const statuses = {
  outside: "Зургийн хүрээнээс гадна",
  transparent: "Тунгалаг пиксел",
  partial: "Зургийн зах",
  unavailable: "Зургийн өгөгдөл алга",
  uncertain: "Тэмдгийг баттай ялгах боломжгүй",
};

async function readClasses(holeId: string, location: LocationPromise): Promise<Classes> {
  const [catalog, point] = await Promise.all([loadCatalog(), location]);
  const record = Object.hasOwn(catalog.holes, holeId) && catalog.holes[holeId];
  // A relocated collar or an outdated hole ID must not inherit an old map class.
  if (!record || !point?.spatialReference?.isWebMercator ||
      Math.hypot(point.x! - record.xy[0], point.y! - record.xy[1]) > 0.1) {
    return { message: "Энэ амсрын байршилд дээж бүртгэгдээгүй." };
  }
  const rows = catalog.rasters.map(({ title, unit, labels }, index) => {
    const code = record.classes[index];
    const known = typeof code === "number" && Number.isInteger(code) && labels[code] !== undefined;
    const value = known ? [labels[code], unit].filter(Boolean).join(" ") : typeof code === "string" ? statuses[code] ?? statuses.unavailable : statuses.unavailable;
    return { title, known, value };
  });
  return { rows, message: "Соронзон орны мужийг зургийн өнгөний хуваариас ойролцоолсон." };
}

export function CollarSurface({ holeId, location }: { holeId: string; location: LocationPromise }) {
  const [data, setData] = useState<Classes>({ message: "Ачаалж байна…" });
  useEffect(() => {
    let active = true;
    readClasses(holeId, location).then(
      (result) => { if (active) setData(result); },
      () => { if (active) setData({ message: "Растерын ангиллыг ачаалж чадсангүй." }); },
    );
    return () => { active = false; };
  }, [holeId, location]);

  return (
    <section className="collar-surface">
      <h4 className="section-title">Амсрын зураг дээрх ангилал</h4>
      {data.rows && (
        <dl className="surface-classes">
          {data.rows.map(({ title, known, value }) => (
            <Fragment key={title}>
              <dt>{title}</dt>
              <dd className={known ? undefined : "surface-unknown"}>{value}</dd>
            </Fragment>
          ))}
        </dl>
      )}
      <p className="muted">{data.message}</p>
      {data.rows && <a href={`${dataUrl}.csv`} download="collar-raster-classes.csv">Бүх цооногийн ангилал (CSV)</a>}
    </section>
  );
}
