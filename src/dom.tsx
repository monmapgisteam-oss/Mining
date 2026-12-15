// Only use for elements rendered unconditionally by the map page.
export function byId<T extends HTMLElement = HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Missing map element #${id}`);
  return element as T;
}

export type MapElement = HTMLArcgisMapElement | HTMLArcgisSceneElement;
export type MapView = MapElement["view"];

declare global {
  interface DocumentEventMap {
    "ground-opacity": CustomEvent<number>;
  }
}
