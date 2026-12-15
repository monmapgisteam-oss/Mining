import type { FeatureLayerProperties } from "@arcgis/core/layers/FeatureLayer";
import GroupLayer from "@arcgis/core/layers/GroupLayer";
import FeatureLayer from "@arcgis/core/layers/FeatureLayer";
import TileLayer from "@arcgis/core/layers/TileLayer";

type LayerDefinition = Pick<FeatureLayerProperties, "id" | "title" | "layerId" | "visible" | "elevationInfo" | "timeInfo"> & {
  type: "feature" | "tile";
  url: string;
  clientSide?: boolean;
};
type GroupDefinition = {
  title: string;
  id?: string;
  disabled?: boolean;
  visible: boolean;
  visibilityMode?: "exclusive";
  layers: LayerDefinition[];
};

const FEATURE_BASE = "https://services7.arcgis.com/iErGCwr6emXIFjPR/arcgis/rest/services";
const TILE_BASE = "https://tiles.arcgis.com/tiles/iErGCwr6emXIFjPR/arcgis/rest/services";
export const GEO_DATA_GROUP_ID = "geo-medeelliin-san";
export const RASTER_GROUP_ID = "raster-preview-group";

/**
 * Mining data layers, grouped as they appear in the layer list.
 * Groups are listed bottom-to-top in drawing order: rasters first, then
 * polygons, lines and points on top.
 *
 * Feature layer titles come from the service when `title` is omitted.
 */
const GROUPS: GroupDefinition[] = [
  {
    id: RASTER_GROUP_ID,
    title: "Растер турших",
    visible: false,
    visibilityMode: "exclusive",
    layers: [
      ["Geology_200k", "Геологийн зураг 1:200 000"],
      ["geo_2k_tif", "Геологийн зураг 1:2 000"],
      ["Турмалин", "Турмалин"],
      ["2_tif", "Соронзон орны ижил утгын зураг"],
      ["5_tif", "Соронзон орны 1-р босоо уламжлалын зураг"],
      ["4_tif", "Соронзон орны үлдэгдэл гажлын зураг"],
    ].map<LayerDefinition>(([id, title], index) => ({
      type: "tile",
      id,
      title,
      url: `${TILE_BASE}/${encodeURIComponent(id)}/MapServer`,
      visible: index === 0,
    })),
  },
  {
    title: "Геологийн зураг",
    disabled: true,
    visible: false,
    layers: [
      { type: "tile", url: `${TILE_BASE}/Улаантолгой1_50_000/MapServer`, title: "Улаантолгой 1:50 000" },
    ],
  },
  {
    id: GEO_DATA_GROUP_ID,
    title: "Гео мэдээллийн сан",
    visible: false, // off at start: only the drillholes are active
    // Layer ids of geo_medeelliin_san_shp/FeatureServer, bottom-to-top.
    layers: [
      ...[32, 31, 30, 29, 28, 27, 26, 25, 24, 23, 22, 21, 20, 19, 18, 17, 13, 12].map<LayerDefinition>((layerId) => ({
        type: "feature",
        url: `${FEATURE_BASE}/geo_medeelliin_san_shp/FeatureServer`,
        layerId,
        visible: false,
      })),
      // Boundaries and license areas are on by default.
      ...[15, 14, 11, 10, 9].map<LayerDefinition>((layerId) => ({
        type: "feature",
        url: `${FEATURE_BASE}/geo_medeelliin_san_shp/FeatureServer`,
        layerId,
        visible: true,
      })),
    ],
  },
  {
    title: "Овоолго",
    visible: false, // off at start: only the drillholes are active
    layers: [{ type: "feature", url: `${FEATURE_BASE}/Owoolgo_medee/FeatureServer`, layerId: 4 }],
  },
  {
    title: "Цооног",
    visible: true,
    layers: [
      {
        type: "feature",
        url: `${FEATURE_BASE}/Profil_1/FeatureServer`,
        layerId: 1,
        title: "Профиль",
        visible: false,
        // Its Z values are ellipsoidal heights, which SceneView rejects (it uses
        // gravity-related heights). Load the features without Z, client-side.
        clientSide: true,
      },
      {
        type: "feature",
        id: "collars",
        url: `${FEATURE_BASE}/Collar_update/FeatureServer`,
        layerId: 1,
        title: "Цооногийн ам (collar)",
        // On today's surface: older holes were collared on the pre-mining
        // surface (RL up to ~300 m above the current pit), now mined out.
        elevationInfo: { mode: "on-the-ground" },
        timeInfo: { startField: "STARTDATE" },
      },
    ],
  },
];

function setTitleAndPopup(layer: FeatureLayer, def: LayerDefinition, sourceName: string | undefined) {
  // Default title is "<service> - <layer>"; keep only the layer name.
  if (!def.title && sourceName) layer.title = sourceName;
  // No popups: drillholes show their details in the side panels instead.
  layer.popupEnabled = false;
}

function createLayer(def: LayerDefinition) {
  if (def.type === "tile") {
    return new TileLayer({ ...(def.id ? { id: def.id } : {}), url: def.url, title: def.title, visible: def.visible ?? true });
  }

  const layer = new FeatureLayer({
    url: def.url,
    layerId: def.layerId,
    outFields: ["*"],
    visible: def.visible ?? true,
    ...(def.id ? { id: def.id } : {}),
    ...(def.title ? { title: def.title } : {}),
    ...(def.elevationInfo ? { elevationInfo: def.elevationInfo } : {}),
  });
  layer.when(() => {
    setTitleAndPopup(layer, def, layer.sourceJSON?.name);
    // Set after load so the service's (empty) time info does not replace it.
    if (def.timeInfo) layer.timeInfo = def.timeInfo;
  });
  return layer;
}

/** Copies a small service layer into a client-side FeatureLayer, without Z/M. */
async function createClientSideLayer(def: LayerDefinition) {
  const service = new FeatureLayer({ url: def.url, layerId: def.layerId });
  await service.load();
  const { features, spatialReference } = await service.queryFeatures({
    where: "1=1",
    outFields: ["*"],
    returnGeometry: true,
    returnZ: false,
    returnM: false,
  });

  const layer = new FeatureLayer({
    title: def.title,
    visible: def.visible ?? true,
    source: features,
    fields: service.fields,
    objectIdField: service.objectIdField,
    geometryType: service.geometryType,
    spatialReference: spatialReference ?? undefined,
    renderer: service.renderer?.clone(),
  });
  await layer.load();
  setTitleAndPopup(layer, def, service.sourceJSON?.name);
  return layer;
}

export function createMiningLayers() {
  return GROUPS.filter((group) => !group.disabled).map((group) => {
    const groupLayer = new GroupLayer({
      ...(group.id ? { id: group.id } : {}),
      ...(group.visibilityMode ? { visibilityMode: group.visibilityMode } : {}),
      title: group.title,
      visible: group.visible,
      layers: group.layers.filter((def) => !def.clientSide).map(createLayer),
    });

    // Client-side layers load asynchronously, then take their place in the group.
    group.layers.forEach((def, index) => {
      if (!def.clientSide) return;
      createClientSideLayer(def)
        .then((layer) => groupLayer.add(layer, index))
        .catch((error) => console.error(`Давхарга ачаалж чадсангүй: ${def.title ?? def.url}`, error));
    });

    return groupLayer;
  });
}
