import { mapWidth, mapHeight } from './geocode.js';

export const minMapWidth = mapWidth / 96;

// Use full-extent coordinates on the screen, independent of the changing viewBox.
export function mapSurfacePoint(bounds, clientX, clientY) {
  const scale = Math.min(bounds.width / mapWidth, bounds.height / mapHeight);
  if (!scale) return null;
  const left = bounds.left + (bounds.width - mapWidth * scale) / 2;
  const top = bounds.top + (bounds.height - mapHeight * scale) / 2;
  return { x: (clientX - left) / scale, y: (clientY - top) / scale };
}

export function boundedMapView(x, y, width) {
  const height = width * mapHeight / mapWidth;
  return {
    x: Math.max(0, Math.min(mapWidth - width, x)),
    y: Math.max(0, Math.min(mapHeight - height, y)),
    width, height
  };
}

export function createMapGesture() {
  const points = new Map();
  let anchor;

  function contacts() {
    const [a, b] = points.values();
    if (!b) return { ...a, distance: 0 };
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, distance: Math.hypot(a.x - b.x, a.y - b.y) };
  }

  function rebase(view) {
    const { x, y, distance } = contacts();
    const scale = view.width / mapWidth;
    anchor = { x: view.x + x * scale, y: view.y + y * scale, width: view.width, distance };
  }

  return {
    get size() { return points.size; },
    start(id, point, view) {
      points.set(id, point);
      if (points.size <= 2) rebase(view);
    },
    move(id, point) {
      if (!points.has(id)) return null;
      points.set(id, point);
      const [first, second] = points.keys();
      if (id !== first && id !== second) return null;
      const { x, y, distance } = contacts();
      const width = anchor.distance
        ? Math.max(minMapWidth, Math.min(mapWidth, anchor.width * anchor.distance / distance))
        : anchor.width;
      const view = boundedMapView(anchor.x - x * width / mapWidth, anchor.y - y * width / mapWidth, width);
      if (!anchor.distance && distance) rebase(view);
      return view;
    },
    end(id, view) {
      const [first, second] = points.keys();
      if (!points.delete(id)) return false;
      if (points.size && (id === first || id === second)) rebase(view);
      return true;
    }
  };
}
