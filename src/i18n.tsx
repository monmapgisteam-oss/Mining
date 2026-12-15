/**
 * Mongolian / English switch.
 *
 * The app writes its text in Mongolian. In English mode a MutationObserver
 * swaps every Mongolian phrase it meets in the page (text, title,
 * aria-label, placeholder...) for its English entry in EN below, so the
 * modules stay as they are. Phrases are matched whole-word, longest first,
 * which also covers text built from pieces ("378 цооног" -> "378 holes").
 * Going back to Mongolian puts the original text back.
 */

const CYRILLIC = /[А-Яа-яӨөҮүЁё]/;
const LETTER = "A-Za-zА-Яа-яӨөҮүЁё";
const ATTRS = ["title", "aria-label", "placeholder", "label", "heading", "description", "text", "data-tip"];
const SKIP = new Set(["SCRIPT", "STYLE", "TEXTAREA"]);

/* prettier-ignore */
const EN: Record<string, string> = {
  // Header, page
  "Эрдэнэт үйлдвэр — Геологийн 3D систем": "Erdenet Mining — Geological 3D System",
  "Эрдэнэт үйлдвэр": "Erdenet Mining",
  "“ЭРДЭНЭТ ҮЙЛДВЭР” ТӨҮГ": "ERDENET MINING CORPORATION",
  "Геологийн мэдээллийн систем": "Geological Information System",
  "Цооногийн 3D газрын зураг": "3D Drillhole Map",
  "Цооног хайх (ж: CEN-10207)": "Search holes (e.g. CEN-10207)",
  "Цооног хайх": "Search holes",
  "нэртэй цооног олдсонгүй": "— no hole with this name",
  "Өнгөний горим": "Colour theme",
  "Монгол хэл рүү шилжих": "Switch to Mongolian",

  // Header filters
  "Шүүлт": "Filters",
  "Шүүлтийг цэвэрлэх": "Clear filters",
  "Олон сонголт": "Multiple",
  "Бүх талбай": "All areas",
  "Бүх агуулга": "All grades",
  "Бүх чулуулаг": "All rocks",
  "Бүх он": "All years",
  "Өрөмдсөн он": "Year drilled",
  "Зөвхөн": "Only",

  // Left: legend, strip log
  "Цооногийн бүтэц": "Hole log",
  "Чулуулгийн давхарга, Cu агуулга гүнээр": "Rock layers and Cu grade by depth",
  "Нээх / хураах": "Open / fold",
  "Тайлбар": "Legend",
  "Дарж шүүнэ · давхар дарвал зөвхөн тэр": "Click to filter · double-click for only that",
  "Тайлбар ба шүүлт": "Legend and filters",
  "Cu агуулга (%)": "Cu grade (%)",
  "Чулуулаг (литологи)": "Rock (lithology)",
  "Геологийн загвар (биет)": "Geological model (bodies)",
  "Уурхайн анхны гадарга": "Original pit surface",
  "Уурхайн анхны гадарга (хуучин амсруудаас)": "Original pit surface (from old collars)",
  "Тооцоолж байна…": "Computing…",
  "тооцоолж": "computing",
  "Алдаа гарлаа": "Something went wrong",
  "алдаа": "error",
  "Цооног ачаалж байна…": "Loading holes…",
  "Харагдаж буй цооног:": "Holes shown:",
  "Бүгдийг харуулах": "Show all",
  "Нуух": "Hide",
  "Дарж нуух/харуулах · давхар дарж зөвхөн үүнийг": "Click to hide/show · double-click for only this",
  "Биетийн Cu босго": "Body Cu cut-off",
  "Cu босго": "Cu cut-off",
  "Cu босгын нөлөө": "Grade–tonnage curve",
  "Энэ биетийн хүрээнд": "Within this body",
  "Нийт загвар": "Entire model",
  "Шар = бага агуулгат бүрхүүл, улаан = хүдрийн биет. Гулсуулаад тавихад дахин тооцоолно.": "Yellow = low-grade shell, red = ore body. Release the slider to recompute.",

  // "Show" panel
  "Харуулах": "Show",
  "Растер турших": "Preview raster",
  "Дээж": "Samples",
  "Растерын дээжийг шинэ цонхонд нээх": "Open raster samples in a new tab",
  "Амсрын зураг дээрх ангилал": "Mapped conditions at the collar",
  "Соронзон орны ижил утгын зураг": "Total magnetic intensity",
  "Соронзон орны үлдэгдэл гажлын зураг": "Residual magnetic anomaly",
  "Соронзон орны 1-р босоо уламжлалын зураг": "First vertical magnetic derivative",
  "Энэ амсрын байршилд дээж бүртгэгдээгүй.": "No sample is registered at this collar location.",
  "Зургийн хүрээнээс гадна": "Outside map extent",
  "Тунгалаг пиксел": "Transparent pixel",
  "Зургийн зах": "Map edge",
  "Зургийн өгөгдөл алга": "Map data unavailable",
  "Тэмдгийг баттай ялгах боломжгүй": "Ambiguous map symbol",
  "Соронзон орны мужийг зургийн өнгөний хуваариас ойролцоолсон.": "Magnetic intervals are estimated from the printed color scales.",
  "Бүх цооногийн ангилал (CSV)": "All collar classifications (CSV)",
  "Растерын ангиллыг ачаалж чадсангүй.": "Could not load the map classifications.",
  "нТ/м²": "nT/m²",
  "нТ": "nT",
  "Унтраалттай": "Off",
  "Растер ачаалж байна…": "Loading raster…",
  "Растер ачаалж чадсангүй.": "Could not load raster.",
  "Цооногийн зам, Cu агуулга": "Hole traces, Cu grade",
  "Тооцоолсон хүдрийн биет": "Modelled ore bodies",
  "Цооногийн нэр": "Hole names",
  "50 м тутмын гүний тоо": "Depth every 50 m",
  "Гүний тоо": "Depth marks",
  "Газрын гадарга, суурь зургийг нууж зөвхөн цооног, биетийг харуулна": "Hides terrain and basemap, shows only holes and bodies",
  "Газрыг нуух": "Hide ground",
  "Газаргүй": "No ground",
  "Талбай зурж тэр хэсгийн цооногийн нэр, гүн, нөөцийг харах": "Draw an area to see its holes' names, depths and resources",
  "Газрын зүсэлт": "Area cut",
  "Газрын зураг": "Map",

  // Map toolbar
  "Хэрэгслийг хураах": "Fold tools",
  "Хэрэгслийг дэлгэх": "Unfold tools",
  "Харагдац": "View",
  "2D газрын зураг": "2D map",
  "3D харагдац": "3D view",
  "Ойртуулах": "Zoom in",
  "Холдуулах": "Zoom out",
  "Хойд зүг рүү эргүүлэх": "Rotate to north",
  "Хойд зүг": "North",
  "Анхны байрлал": "Home",
  "Бүтэн дэлгэцээс гарах": "Exit full screen",
  "Дэлгэц дүүргэх": "Full screen",
  "Бүтэн дэлгэцийн горим боломжгүй байна": "Full screen is unavailable",
  "Давхарга": "Layers",
  "Суурь зураг": "Basemap",
  "Зурсан талбайгаар шүүх": "Filter by drawn area",
  "Талбайгаар шүүх": "Filter by area",
  "Өрөмдлөгийн он": "Drilling year",
  "3D тохиргоо": "3D settings",
  "Хөндлөн огтлол (3D)": "Slice (3D)",
  "Хөндлөн огтлол": "Slice",
  "Хэмжилт": "Measure",
  "Өндрийн профиль": "Elevation profile",
  "— зөвхөн 3D горимд": "— 3D only",

  // Ground slider, splitters, status
  "Дарж солих: 100 → 50 → 15 %": "Click to cycle: 100 → 50 → 15 %",
  "Газрын гадарга": "Ground",
  "Газрын гадаргын тод байдал": "Ground opacity",
  "«Газаргүй» горимд газар нуугдсан": "The ground is hidden in “No ground” mode",
  "Зүүн самбарын өргөн": "Left panel width",
  "Баруун самбарын өргөн": "Right panel width",
  "Чирж өргөнийг өөрчилнө · давхар дарж хураана": "Drag to resize · double-click to fold",
  "Дарж зүүн самбарыг дэлгэх": "Click to open the left panel",
  "Дарж баруун самбарыг дэлгэх": "Click to open the right panel",
  "Баруун товч + чирэх: эргүүлэх · Цооног дээр дарж мэдээлэл харах": "Right-drag: rotate · Click a hole for details",
  "Цооног дээр дарж мэдээлэл харах": "Click a hole for details",
  "Өндөр": "Elevation",
  "Ачаалж байна": "Loading",
  "✓ Бэлэн": "✓ Ready",
  "Ачаалж байна…": "Loading…",

  // Right: overview and hole details
  "Ерөнхий мэдээлэл": "Overview",
  "Сонголт арилгах": "Clear selection",
  "Цооног дээр дарж дэлгэрэнгүйг харна": "Click a hole for details",
  "Шүүлт идэвхтэй:": "Filter on:",
  "Шүүгдсэн цооног": "Filtered holes",
  "Нийт цооног": "Total holes",
  "Дээд хэсэг нь олборлогдсон": "Top part mined out",
  "Талбайгаар": "By area",
  "Хэрхэн ашиглах вэ?": "How to use",
  "Цооног дээр": "On a hole,",
  "хулгана аваачихад": "hover",
  "товч мэдээлэл гарна.": "for a summary.",
  "дарахад": "click",
  "энд болон зүүн талд бүх мэдээлэл гарна.": "for full details here and on the left.",
  "Дээд мөрний": "The top bar",
  "шүүлтүүдээр": "filters",
  "талбай, Cu, чулуулаг, оноор шүүнэ.": "filter by area, Cu, rock and year.",
  ": талбай зурахад тэр хэсгийн цооногууд нэр, гүн, нөөцийн тооцоотойгоо гарна.": ": draw an area to see its holes with names, depths and resource estimate.",
  "дээр биетийг дарж хэмжээ, агуулга, холбогдох цооногуудыг харна.": "— click a body to see its volume, grade and related drillholes.",
  "Цооногийн сорьцоор тооцоолсон ойролцоо дүн": "Estimated from drillhole samples",
  "Биет сонгох": "Select a body",
  "Бүрхүүл": "Shell",
  "Биет": "Body",
  "Гадаргаас доош": "Below ground",
  "Хүдрийн хэмжээ": "Ore tonnage",
  "Cu металл": "Contained Cu",
  "Тооцооны нягт": "Assumed density",
  "Холбогдох цооногууд": "Related drillholes",
  "Сорьцын дунд цэг биет дотор таарсан цооногууд": "Holes with a sample midpoint inside this body",
  "Холбогдох цооног хайх": "Search related holes",
  "Тохирох цооног алга": "No matching holes",
  "Цааш харуулах": "Show more",
  "Сонгосон цооног": "Selected hole",
  "Мэдээлэл алга": "No data",
  "Үндсэн мэдээлэл": "Key facts",
  "Амсрын өндөр (RL)": "Collar elevation (RL)",
  "Амсрын өндөр": "Collar elevation",
  "Cu өндөр интервалууд": "High-Cu intervals",
  "Өрөмдсөн": "Drilled",
  "Олборлогдсон дээд хэсэг": "Mined-out top",
  "Эхэлсэн огноо": "Start date",
  "Хазайлтын хэмжилт": "Downhole survey",
  "Ёроолын өндөр": "Bottom elevation",
  "Хамгийн их Cu": "Max Cu",
  "Cu ≥ 0.4 % хэсэг": "Cu ≥ 0.4 % length",
  "Сорьцын тоо": "Samples",
  "Чулуулгийн давхарга": "Rock layers",
  "Зонхилох чулуулаг": "Main rocks",
  "Агуулгын мэдээлэл алга.": "No grade data.",
  "Литологийн мэдээлэл алга.": "No lithology data.",
  "Сорьц алга": "No samples",
  "Дундаж Cu": "Mean Cu",
  "Дундаж гүн": "Mean depth",
  "Ойртох": "Zoom to",
  "PDF тайлан": "PDF report",
  "Харьцуулах:": "Compare:",
  "Харьцуулах": "Compare",
  "Сонгогдсон": "Selected",
  "-тэй харьцуулах": "— compare",
  "— өөр цооног сонгоод «харьцуулах» дарна уу": "— pick another hole and press “Compare”",
  "Болих": "Cancel",
  "Цооног харьцуулах": "Compare holes",
  "Ижил гүний масштабтай · чулуулаг урд талд, Cu баруун талд": "Same depth scale · rock in front, Cu on the right",
  "Хэмжсэн гүн": "Measured depth",
  "2D рүү буцах": "Return to 2D",
  "Хаах": "Close",
  "Дарж дэлгэрэнгүйг харах": "Click for details",
  "м олборлогдсон": "m mined out",
  "° · жинхэнэ масштаб": "° · true scale",
  "Налуу ≈": "Dip ≈",
  "Дууссан": "Complete",
  "Төлөвлөсөн": "Planned",
  "Тийм": "Yes",
  "Үгүй (босоо гэж үзсэн)": "No (assumed vertical)",
  "Үгүй": "No",

  // Report
  "— цооногийн тайлан": "— hole report",
  "Геологийн мэдээллийн систем · Цооногийн тайлан": "Geological Information System · Hole report",
  "Хэвлэсэн:": "Printed:",
  "Код": "Code",
  "Эх сурвалж: цооногийн мэдээллийн сан (collar, survey, литологи, assay composite). Гүн нь амсраас хэмжсэн урт (MD).": "Source: drillhole database (collar, survey, lithology, assay composites). Depth is measured from the collar (MD).",
  "Хэвлэх / PDF хадгалах": "Print / save as PDF",

  // Layers, fields
  "Цооногийн ам (collar)": "Collars",
  "Цооногийн байршил": "Hole locations",
  "Цооногийн зам": "Hole traces",
  "Олборлогдсон хэсэг (одоогийн гадаргаас дээш)": "Mined-out part (above today's surface)",
  "Нэр, гүний тэмдэг": "Names, depth marks",
  "Гүний тэмдэг (": "Depth marks (",
  "м тутам)": "m step)",
  "Литологи": "Lithology",
  "Cu агуулга (composite)": "Cu grade (composites)",
  "Геологийн загвар (тооцоолсон)": "Geological model (computed)",
  "Геологийн загвар": "Geological model",
  "Гео мэдээллийн сан": "Geoscience data",
  "Хил, тусгай зөвшөөрөл, геохимийн судалгаа": "Boundaries, licenses and geochemical surveys",
  "Геологийн зураг 1:200 000": "Geological map 1:200 000",
  "Геологийн зураг 1:2 000": "Geological map 1:2 000",
  "Геологийн зураг": "Geological map",
  "Улаантолгой 1:50 000": "Ulaantolgoi 1:50 000",
  "Турмалин": "Tourmaline",
  "Геофизик": "Geophysics",
  "Овоолго": "Stockpiles",
  "Профиль": "Profiles",
  "Олборлогдсон хэсэг (м)": "Mined-out part (m)",
  "Олборлогдсон (м)": "Mined out (m)",
  "Олборлогдсон": "Mined out",
  "Амсрын өндөр (м)": "Collar elevation (m)",
  "Survey-тэй эсэх": "Has survey",
  "Survey-тэй": "Has survey",
  "Хаанаас (м)": "From (m)",
  "Хүртэл (м)": "To (m)",
  "Чулуулгийн код": "Rock code",
  "Гүн (м)": "Depth (m)",
  "Төсөл": "Project",
  "Төлөв": "Status",
  "Эхэлсэн": "Started",
  "Цооногийн тоо": "Hole count",
  "Давхарга ачаалж чадсангүй:": "Could not load layer:",
  "Газрын гадаргын өндөр авч чадсангүй": "Could not read ground elevation",
  "Цооногийн зам үүсгэж чадсангүй": "Could not build hole traces",
  "Литологи ачаалж чадсангүй": "Could not load lithology",
  "Cu агуулга ачаалж чадсангүй": "Could not load Cu grades",
  "Газрын өндөргүйгээр тооцооллоо": "Computed without ground elevation",
  "— тооцоолж байна…": "— computing…",
  "— алдаа": "— error",
  "Геологийн загвар тооцоолж чадсангүй": "Could not compute the geological model",
  "Өрөмдлөгийн огноо уншиж чадсангүй": "Could not read drilling dates",

  // Areas, rocks
  "БАРУУН ХОЙД": "NORTHWEST",
  "ОЮУТ": "OYUT",
  "ТӨВИЙН ХЭСЭГ": "CENTRAL",
  "ШАНД": "SHAND",
  "Бусад": "Other",
  "Биотит-плагиоклаз гранодиорит порфир": "Biotite-plagioclase granodiorite porphyry",
  "Гранодиорит порфир": "Granodiorite porphyry",
  "Гранодиорит": "Granodiorite",
  "Андезит": "Andesite",
  "Диорит": "Diorite",
  "Метаморф чулуулаг": "Metamorphic rock",
  "Хагарлын бүс": "Fault zone",
  "Сапролит (өгөршсөн)": "Saprolite (weathered)",
  "Гранит": "Granite",
  "Шүлтлэгдүү гранит": "Subalkaline granite",
  "Лейкогранит": "Leucogranite",
  "Сиенит порфир": "Syenite porphyry",
  "Голоцены голын аллюви, аллюви-пролювийн хурдас": "Holocene river alluvium and alluvial–proluvial deposits",
  "Дээд плейстоцен–голоцены делюви-пролювийн хурдас": "Upper Pleistocene–Holocene deluvial–proluvial deposits",
  "Монцонит": "Monzonite",
  "Сиенит": "Syenite",
  "Брекчи": "Breccia",
  "Дацит": "Dacite",
  "Риолит": "Rhyolite",
  "Тодорхойгүй": "Unknown",

  // Tools
  "Зурсан талбай": "Drawn area",
  "Зурсан талбайгаар": "By drawn area",
  "Нягт 2.65 т/м³. Cu-г цооногийн сорьцоос интерполяцлан тооцсон ойролцоо дүн — албан ёсны нөөцийн тооцоо биш.": "Density 2.65 t/m³. Cu interpolated from hole samples — an approximation, not an official resource estimate.",
  "Геологийн загвар алга.": "No geological model.",
  "Эзэлхүүн, м³": "Volume, m³",
  "Хүдэр, т": "Ore, t",
  "Cu металл, т": "Cu metal, t",
  "Эзэлхүүн": "Volume",
  "Талбай зурах": "Draw area",
  "Арилгах": "Clear",
  "Газрын зураг дээр дарж цэгүүдийг тавиад, давхар дарж дуусгана. Талбай доторх цооногууд л харагдана. Талбай, Cu, чулуулаг, оноор дээд мөрний шүүлтүүдээр шүүнэ.": "Click on the map to place points, double-click to finish. Only holes inside the area stay. Area, Cu, rock and year filters are in the top bar.",
  "Огнооны мэдээлэл ачаалж байна…": "Loading dates…",
  "Геологийн загвар (биет) харуулах": "Show geological model (bodies)",
  "Геологийн загварын харагдац": "Geological model view",
  "Газрын өндөр (terrain)": "Terrain elevation",
  "Газар доогуур чөлөөтэй шилжих": "Navigate below ground",
  "Зөвхөн цооног (газар, суурь зураггүй)": "Holes only (no ground, no basemap)",
  "Газрын зураг дээр талбай зурахад тэр хэсгийн цооногууд": "Draw an area on the map to show its holes",
  "нэр, гүний тоотойгоо": "with names and depth marks",
  "гарна (зүсэлт байх үед нэр, тоо зөвхөн энэ талбайд).": "(while cut, names and marks show only in this area).",
  "2D-д зурж дуусмагц 3D руу шилжиж": "Drawn in 2D, it switches to 3D",
  "цооногуудыг гүнээр нь харуулна.": "to show the holes in depth.",
  "Полигон": "Polygon",
  "Тэгш өнцөгт": "Rectangle",
  "Зөвхөн энэ талбайн цооног": "Only holes in this area",
  "Зүсэлт арилгах": "Clear cut",
  "Нийт өрөмдсөн": "Total drilled",
  "Хүдрийн биет энэ талбайд (одоогийн гадаргаас доош)": "Ore bodies in this area (below today's surface)",
  "Зай": "Distance",
  "сая": "M",
  "мянга": "k",

  // Sign-in
  "Нэвтрэх": "Sign in",
  "Гарах": "Sign out",
  "ArcGIS бүртгэлээр нэвтрэх": "Sign in with ArcGIS",
  "ArcGIS профайл": "ArcGIS profile",
  "Хэрэглэгчийн цэс": "Account menu",
  "Нэвтэрсэн": "Signed in",
  "Байгууллага": "Organization",
  "ArcGIS нэвтрэлтийг идэвхжүүлээгүй байна.": "ArcGIS sign-in is not configured yet.",
  "Нэвтрэх үйлчилгээнд холбогдож чадсангүй.": "The sign-in service is unavailable.",
  "Нэвтрэх цонхыг браузер хаалаа. Цонх нээхийг зөвшөөрнө үү.": "Your browser blocked the sign-in window. Allow pop-ups and try again.",
  "Нэвтрэлт цуцлагдлаа.": "Sign-in cancelled.",
  "Бүртгэл шалгаж байна…": "Checking your account…",
  "Нэвтэрч байна…": "Signing in…",
  "Өөр бүртгэлээр нэвтрэх": "Sign in with another account",
  "Энэ бүртгэл админ эрхгүй байна. Байгууллагын админ бүртгэлээр нэвтэрнэ үү.": "Access denied. Sign in with your organization's administrator account.",
  "Энэ цонхонд нэвтрэх": "Use this tab instead",
  "Нэвтэрч чадсангүй. Дахин оролдоно уу.": "Sign-in failed. Please try again.",

  // Units and single words (matched last: shortest)
  "Нэр": "Name",
  "Талбай": "Area",
  "Гүн": "Depth",
  "Чулуулаг": "Rock",
  "Cu агуулга": "Cu grade",
  "цооног": "holes",
  "Цооног": "Holes",
  "он": "",
  "км²": "km²",
  "км": "km",
  "м:": "m:",
  "м": "m",
  "т": "t",
};

let lang = localStorage.getItem("lang") === "en" ? "en" : "mn";
let pattern: RegExp | null = null;
const textOriginal = new WeakMap<Text, string>(); // Text node -> Mongolian text
const attrOriginal = new WeakMap<Element, Record<string, string>>(); // Element -> { attribute: Mongolian value }

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function buildPattern() {
  const keys = Object.keys(EN).sort((a, b) => b.length - a.length);
  pattern = new RegExp(`(?<![${LETTER}])(?:${keys.map(escape).join("|")})(?![${LETTER}])`, "g");
}

/** English for a Mongolian string (unchanged when already English or in MN mode). */
export function t(text: string) {
  if (lang !== "en" || typeof text !== "string" || !CYRILLIC.test(text)) return text;
  if (!pattern) buildPattern();
  const whole = EN[text.trim()];
  if (whole !== undefined) return text.replace(text.trim(), whole);
  return text.replace(pattern!, (match) => EN[match]).replace(/ {2,}/g, " ");
}

export const getLang = () => lang;

function skipped(node: Text | Element) {
  const parent = node instanceof Text ? node.parentElement : node;
  return !parent || SKIP.has(parent.tagName) || parent.closest("[data-no-i18n]");
}

function translateText(node: Text) {
  const text = node.data;
  if (!CYRILLIC.test(text) || skipped(node)) return;
  const english = t(text);
  if (english === text) return;
  textOriginal.set(node, text);
  node.data = english;
}

function translateAttr(element: Element, name: string) {
  const value = element.getAttribute(name);
  if (!value || !CYRILLIC.test(value) || skipped(element)) return;
  const english = t(value);
  if (english === value) return;
  const saved = attrOriginal.get(element) ?? {};
  saved[name] = value;
  attrOriginal.set(element, saved);
  element.setAttribute(name, english);
}

function translateTree(root: Node) {
  if (root instanceof Text) return translateText(root);
  if (!(root instanceof Element)) return;
  for (const name of ATTRS) if (root.hasAttribute(name)) translateAttr(root, name);
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node instanceof Text) translateText(node);
    else if (node instanceof Element) for (const name of ATTRS) if (node.hasAttribute(name)) translateAttr(node, name);
  }
}

function restoreTree(root: Element) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node instanceof Text) {
      if (textOriginal.has(node)) node.data = textOriginal.get(node)!;
      textOriginal.delete(node);
    } else if (node instanceof Element && attrOriginal.has(node)) {
      for (const [name, value] of Object.entries(attrOriginal.get(node)!)) node.setAttribute(name, value);
      attrOriginal.delete(node);
    }
  }
}

const observer = new MutationObserver((records) => {
  if (lang !== "en") return;
  for (const record of records) {
    if (record.type === "characterData" && record.target instanceof Text) translateText(record.target);
    else if (record.type === "attributes" && record.target instanceof Element && record.attributeName) translateAttr(record.target, record.attributeName);
    else record.addedNodes.forEach(translateTree);
  }
});

const titleOriginal = document.title;

function apply() {
  document.documentElement.lang = lang;
  document.title = lang === "en" ? t(titleOriginal) : titleOriginal;
  if (lang === "en") translateTree(document.body);
  else restoreTree(document.body);
  const button = document.getElementById("lang-toggle");
  if (button) {
    // Shows the language you switch TO
    button.querySelector(".lang-code")!.textContent = lang === "en" ? "МН" : "EN";
    button.dataset.noI18n = "";
    button.title = lang === "en" ? "Монгол хэл рүү шилжих" : "Switch to English";
    button.setAttribute("aria-label", button.title);
  }
}

export function setLang(next: "mn" | "en") {
  if (next === lang) return;
  lang = next;
  localStorage.setItem("lang", lang);
  apply();
  // Modules that render into shadow DOM (tool panel heading, layer list)
  document.dispatchEvent(new CustomEvent("langchange", { detail: lang }));
}

export function setupI18n() {
  observer.observe(document.body, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: ATTRS,
  });
  apply();
}

// The header is mounted only after the administrator check.
export function setupLanguageToggle() {
  document.getElementById("lang-toggle")?.addEventListener("click", () => setLang(lang === "en" ? "mn" : "en"));
  apply();
}
