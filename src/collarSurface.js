// Per-collar surface classifications sampled from published, georeferenced map sheets.
const dataUrl = `${import.meta.env.BASE_URL}data/collar-raster-classes`;
let catalogRequest;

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

export async function renderCollarSurface(panel, holeId, location) {
  const heading = document.createElement("h4");
  heading.className = "section-title";
  heading.textContent = "Амсрын зураг дээрх ангилал";
  const message = document.createElement("p");
  message.className = "muted";
  message.textContent = "Ачаалж байна…";
  panel.replaceChildren(heading, message);

  try {
    const [catalog, point] = await Promise.all([loadCatalog(), location]);
    const record = Object.hasOwn(catalog.holes, holeId) && catalog.holes[holeId];
    // A relocated collar or an outdated hole ID must not inherit an old map class.
    if (!record || !point?.spatialReference?.isWebMercator ||
        Math.hypot(point.x - record.xy[0], point.y - record.xy[1]) > 0.1) {
      message.textContent = "Энэ амсрын байршилд дээж бүртгэгдээгүй.";
      return;
    }

    const list = document.createElement("dl");
    list.className = "surface-classes";
    catalog.rasters.forEach((raster, i) => {
      const title = document.createElement("dt");
      title.textContent = raster.title;
      const value = document.createElement("dd");
      const code = record.classes[i];
      if (Number.isInteger(code) && raster.labels[code] !== undefined) {
        value.textContent = raster.unit ? `${raster.labels[code]} ${raster.unit}` : raster.labels[code];
      } else {
        value.className = "surface-unknown";
        value.textContent = statuses[code] ?? statuses.unavailable;
      }
      list.append(title, value);
    });
    const download = document.createElement("a");
    download.href = `${dataUrl}.csv`;
    download.download = "collar-raster-classes.csv";
    download.textContent = "Бүх цооногийн ангилал (CSV)";
    message.textContent = "Соронзон орны мужийг зургийн өнгөний хуваариас ойролцоолсон.";
    panel.replaceChildren(heading, list, message, download);
  } catch {
    message.textContent = "Растерын ангиллыг ачаалж чадсангүй.";
  }
}
