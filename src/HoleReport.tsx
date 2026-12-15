import type { HoleSummary, SummaryInterval } from "./holeSummary";
import { renderInto, unmountFrom } from "./ui";
import { getLang, t } from "./i18n";
import { CU_CLASSES } from "./drillholes";
import { LITH_NAMES } from "./lithNames";
import { cssColor } from "./projects";
import { cuColor, dateText, fmt, lithColor, shortText, statusText, year } from "./holeSummary";
import { HoleLog } from "./HoleLog";

const REPORT_CSS = `
  @page { size: A4 portrait; margin: 12mm; }
  .print-btn { position: fixed; top: 12px; right: 12px; padding: 8px 14px; border: 0; border-radius: 8px; background: #00947d; color: #fff; font: 600 13px "Segoe UI", Arial, sans-serif; cursor: pointer; }
  @media print { .print-btn { display: none; } }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: "Segoe UI", Arial, sans-serif; color: #15302a; font-size: 10.5px; }
  header { display: flex; align-items: center; gap: 14px; padding-bottom: 8px; border-bottom: 3px solid #00947d; }
  header img { height: 46px; }
  header h1 { margin: 0; font-size: 15px; color: #00947d; }
  header p { margin: 2px 0 0; color: #5d736e; }
  header .date { margin-left: auto; text-align: right; color: #5d736e; }
  .title { display: flex; align-items: baseline; gap: 10px; margin: 12px 0 8px; }
  .title h2 { margin: 0; font-size: 20px; }
  .dot { display: inline-block; width: 10px; height: 10px; border-radius: 50%; background: var(--c); margin-right: 5px; }
  .stats { display: grid; grid-template-columns: repeat(5, 1fr); gap: 6px; margin-bottom: 10px; }
  .stat { border: 1px solid #dbe6e2; border-radius: 6px; padding: 6px 8px; background: #f3f8f6; }
  .stat b { display: block; font-size: 14px; }
  .stat span { color: #5d736e; font-size: 9.5px; }
  .grid { display: grid; grid-template-columns: 255px 1fr; gap: 16px; }
  h4 { margin: 10px 0 4px; font-size: 10px; letter-spacing: .08em; text-transform: uppercase; color: #42605a; }
  .kv { display: flex; justify-content: space-between; padding: 3px 0; border-bottom: 1px solid #e6eeeb; }
  .kv span { color: #42605a; }
  table { width: 100%; border-collapse: collapse; }
  td, th { padding: 3px 4px; border-bottom: 1px solid #e6eeeb; text-align: left; }
  th { color: #5d736e; font-weight: 600; font-size: 9.5px; }
  .chip { display: inline-block; width: 18px; height: 10px; border-radius: 2px; background: var(--c); vertical-align: middle; }
  svg { width: 100%; height: auto; }
  svg text { font-family: inherit; font-size: 9px; fill: #7a908b; }
  svg .code { font-size: 10px; font-weight: 700; fill: #15302a; }
  svg .leader { stroke: #7a908b; stroke-dasharray: 2 2; }
  svg .track { fill: #f3f8f6; }
  svg .surface { stroke: #00947d; stroke-dasharray: 4 3; }
  svg .surface-text { fill: #00947d; font-weight: 700; }
  svg .ghost-text { font-style: italic; }
  .legend { display: flex; flex-wrap: wrap; gap: 4px 10px; color: #5d736e; font-size: 9px; }
  footer { margin-top: 12px; padding-top: 6px; border-top: 1px solid #dbe6e2; color: #7a908b; font-size: 9px; }
  * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
`;

function Chip({ color }: { color: number[] }) {
  return <span className="chip" style={{ "--c": cssColor(color) }} />;
}

function Intervals({ rows, lithology = false }: { rows: SummaryInterval[]; lithology?: boolean }) {
  return (
    <table>
      <thead>
        <tr><th /><th>{lithology ? "Код" : "Cu"}</th><th>{lithology ? "Чулуулаг" : "Mo"}</th><th>Гүн</th></tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={i}>
            <td><Chip color={"lith" in r ? lithColor(r.lith) : cuColor(r.cu)} /></td>
            <td><b>{"lith" in r ? (r.lith ?? "?") : `${fmt(r.cu, 3)} %`}</b></td>
            <td>{"lith" in r ? LITH_NAMES[r.lith] ?? shortText(r.remarks) : r.mo == null ? "" : `Mo ${fmt(r.mo, 4)} %`}</td>
            <td>{fmt(r.from)}–{fmt(r.to)} м</td>
          </tr>
        ))}
        {!rows.length && <tr><td colSpan={4}>Мэдээлэл алга</td></tr>}
      </tbody>
    </table>
  );
}

function HoleReport({ hole: h }: { hole: HoleSummary }) {
  const a = h.attributes;
  const stats = [
    ["Гүн", `${fmt(h.depth, 0)} м`],
    ["Дундаж Cu", h.cu.mean === null ? "—" : `${fmt(h.cu.mean, 2)} %`],
    ["Хамгийн их Cu", h.maxCu ? `${fmt(h.maxCu, 2)} %` : "—"],
    ["Cu ≥ 0.4 % хэсэг", h.ore.length ? `${fmt(h.ore.length, 0)} м` : "—"],
    ["Өрөмдсөн он", year(a.STARTDATE)],
  ];
  const facts = [
    ["Амсрын өндөр (RL)", `${fmt(a.RL)} м`],
    ["Ёроолын өндөр", h.bottomZ === null ? "—" : `${fmt(h.bottomZ, 0)} м`],
    ["Олборлогдсон дээд хэсэг", `${fmt(h.surfaceMd, 0)} м`],
    ["Эхэлсэн огноо", dateText(a.STARTDATE)],
    ["Хазайлтын хэмжилт", h.surveyed ? "Тийм" : "Үгүй"],
    ["Сорьцын тоо", fmt(h.details.assays.length, 0)],
    ["Зонхилох чулуулаг", h.rock],
  ];
  return (
    <>
      <header>
        <img src={`${location.origin}/erdenet-logo.png`} alt="" />
        <div><h1>“ЭРДЭНЭТ ҮЙЛДВЭР” ТӨҮГ</h1><p>Геологийн мэдээллийн систем · Цооногийн тайлан</p></div>
        <div className="date">Хэвлэсэн: {new Date().toLocaleDateString("mn-MN")}</div>
      </header>
      <div className="title">
        <h2>{h.holeId}</h2>
        <span>
          <i className="dot" style={{ "--c": cssColor(h.project.color) }} />
          {h.project.label}{a.HOLE_STATUS ? ` · ${statusText(a.HOLE_STATUS)}` : ""}
        </span>
      </div>
      <div className="stats">
        {stats.map(([label, value]) => <div className="stat" key={label}><b>{value}</b><span>{label}</span></div>)}
      </div>
      <div className="grid">
        <div>
          <h4>Цооногийн бүтэц</h4>
          <HoleLog summary={h} />
          <div className="legend">
            <b>Cu %</b>
            {CU_CLASSES.map((c) => <span key={c.label}><Chip color={c.color} /> {c.label}</span>)}
          </div>
        </div>
        <div>
          <h4>Үндсэн мэдээлэл</h4>
          {facts.map(([label, value]) => <div key={label} className="kv"><span>{label}</span><b>{value}</b></div>)}
          <h4>Чулуулгийн давхарга</h4>
          <Intervals rows={h.lith} lithology />
          <h4>Cu өндөр интервалууд</h4>
          <Intervals rows={h.topCu} />
        </div>
      </div>
      <footer>Эх сурвалж: цооногийн мэдээллийн сан (collar, survey, литологи, assay composite). Гүн нь амсраас хэмжсэн урт (MD).</footer>
      <button className="print-btn">Хэвлэх / PDF хадгалах</button>
    </>
  );
}

// Snapshot the React report in its own document. Printing in a separate tab
// keeps the map's WebGL scene alive while the system print dialog is open.
export function printReport(hole: HoleSummary) {
  const doc = document.implementation.createHTMLDocument(`${hole.holeId} — цооногийн тайлан`);
  doc.documentElement.lang = getLang();
  const style = doc.createElement("style");
  style.textContent = REPORT_CSS;
  doc.head.append(style);
  renderInto(doc.body, <HoleReport hole={hole} />);
  doc.querySelector(".print-btn")!.setAttribute("onclick", "window.print()");
  const snapshot = doc.documentElement.outerHTML;
  unmountFrom(doc.body);
  const url = URL.createObjectURL(new Blob(["<!doctype html>", t(snapshot)], { type: "text/html;charset=utf-8" }));
  const link = Object.assign(document.createElement("a"), { href: url, target: "_blank", rel: "noopener" });
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
