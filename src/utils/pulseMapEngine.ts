// Full interactive vector floorplan parser & multi-floor Dijkstra router
// Compatible with Pulse MIREA (`rtu_tc.map.api.MapService/GetCampus`) floorplan JSON.

export interface MapPoint {
  x: number;
  y: number;
}

export interface MapBBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  height: number;
}

export interface MapIconDef {
  id: string;
  title: string;
  aliases: string[];
  box: [number, number, number, number];
  parts: { d: string; mode?: 'fill' | 'stroke'; rule?: 'evenodd' | 'nonzero' }[];
}

export interface ParsedRoom {
  id: string;
  dbId?: string;
  name: string;
  aliases: string[];
  layerId: string;
  floorNumber: number;
  floorTitle: string;
  shortFloorTitle: string;
  mainEntrance: boolean;
  iconId?: string;
  isNamed: boolean;
  polygon: MapPoint[];
  holes: MapPoint[][];
  pathD: string;
  center: MapPoint;
  labelRadius: number;
  bbox: MapBBox;
  skeletonNodes: MapPoint[];
  skeletonAdj: number[][];
  nestingDepth: number;
}

export interface ParsedDoor {
  id: string;
  position: MapPoint;
  angle: number;
  width: number;
  closed: boolean;
}

export interface ParsedPortal {
  id: string;
  transitionId: string;
  staircaseId: string | null;
  position: MapPoint;
  rotation: number;
  width: number;
  layerId: string;
  floorNumber: number;
  targetLayerId: string;
  targetFloorNumber: number;
  targetFloorTitle: string;
  targetShortTitle: string;
  roomId: string | null;
}

export interface FloorAdjacencyEdge {
  to: string;
  position: MapPoint;
  doorId: string;
  closed: boolean;
  isOpenPass: boolean;
}

export interface ParsedFloor {
  layerId: string;
  number: number;
  title: string;
  shortTitle: string;
  isMain: boolean;
  rooms: ParsedRoom[];
  roomsById: Record<string, ParsedRoom>;
  doors: ParsedDoor[];
  portals: ParsedPortal[];
  adjacency: Record<string, FloorAdjacencyEdge[]>;
  bbox: MapBBox;
}

export interface ParsedTransition {
  id: string;
  staircaseId: string | null;
  fromLayer: string;
  toLayer: string;
  fromFloor: number;
  toFloor: number;
  fromPos: MapPoint;
  toPos: MapPoint;
  fromRoomId: string | null;
  toRoomId: string | null;
}

export interface ParsedCampus {
  id: string;
  uuid: string;
  title: string;
  defaultLayerId: string;
  floors: ParsedFloor[];
  floorsByLayerId: Record<string, ParsedFloor>;
  allNamedRooms: ParsedRoom[];
  allRoomsByKey: Record<string, ParsedRoom>; // `${layerId}:${roomId}`
  transitions: ParsedTransition[];
  icons: Record<string, MapIconDef>;
  mainEntrance: ParsedRoom | null;
  campusBBox: MapBBox;
}

export interface RouteLeg {
  floorLayerId: string;
  floorNumber: number;
  floorTitle: string;
  shortFloorTitle: string;
  waypoints: MapPoint[];
  roomIds: string[];
  summaryLabels: string[];
  transitionAfter?: {
    direction: 'up' | 'down' | 'same';
    portalId?: string;
    targetLayerId: string;
    targetFloorTitle: string;
    targetShortTitle: string;
    badgeLabel: string;
    instruction: string;
    position: MapPoint;
  };
}

export interface ComputedCampusRoute {
  fromRoom: ParsedRoom;
  toRoom: ParsedRoom;
  legs: RouteLeg[];
  totalDistanceUnits: number;
  estimatedMinutes: number;
}

export interface CampusRegistryItem {
  id: 'v78' | 'v86' | 'mp1' | 's20';
  uuid: string;
  title: string;
  defaultLayerId: string;
  floorsCount: number;
}

export const PULSE_CAMPUSES: CampusRegistryItem[] = [
  {
    id: 'v78',
    uuid: '019f9340-d2cc-7c8a-8472-2cbcc2dd3de3',
    title: 'Вернадского 78',
    defaultLayerId: 'floor-2',
    floorsCount: 5,
  },
  {
    id: 'v86',
    uuid: '01a023a4-e394-7f10-a979-16f396473e1e',
    title: 'Вернадского 86',
    defaultLayerId: 'floor-3',
    floorsCount: 8,
  },
  {
    id: 'mp1',
    uuid: '01a03908-99bd-767f-b170-aa2c1a650d61',
    title: 'Малая Пироговская 1',
    defaultLayerId: 'floor-2',
    floorsCount: 6,
  },
  {
    id: 's20',
    uuid: '01a038f2-df0e-7324-9c5a-73b1766851af',
    title: 'Стромынка 20',
    defaultLayerId: 'floor-0',
    floorsCount: 4,
  },
];

export type QuickPoiType = 'Главный вход' | 'Туалет' | 'Столовая' | 'Буфет' | 'Гардеробная' | 'Медпункт';

export const QUICK_POI_ITEMS: { id: QuickPoiType; label: string; keywords: string[] }[] = [
  { id: 'Главный вход', label: 'Главный вход', keywords: ['главный вход', 'вход'] },
  { id: 'Туалет', label: 'Туалет', keywords: ['туалет', 'wc', 'mdwc', 'mdman', 'mdwoman'] },
  { id: 'Столовая', label: 'Столовая', keywords: ['столовая', 'кафе', 'mdrestaurant'] },
  { id: 'Буфет', label: 'Буфет', keywords: ['буфет', 'кофе', 'mdfastfood'] },
  { id: 'Гардеробная', label: 'Гардеробная', keywords: ['гардероб', 'mdcheckroom'] },
  { id: 'Медпункт', label: 'Медпункт', keywords: ['медпункт', 'медиц', 'mdmedical'] },
];

export const MAIN_ENTRANCE_ICON: MapIconDef = {
  id: 'main-entrance',
  title: 'Главный вход',
  aliases: ['Вход'],
  box: [0, 0, 24, 24],
  parts: [
    {
      d: 'M11 7 9.6 8.4l2.6 2.6H2v2h10.2l-2.6 2.6L11 17l5-5-5-5zm9 12h-8v2h8c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2h-8v2h8v14z',
      mode: 'fill',
    },
  ],
};

// Raw Pulse JSON types
interface RawVertex {
  x: number;
  y: number;
}
interface RawLine {
  vertices: [string, string];
  properties?: {
    thickness?: { length?: number };
    isBezier?: boolean;
    bezierX1?: number;
    bezierY1?: number;
    bezierX2?: number;
    bezierY2?: number;
  };
}
interface RawHole {
  line: string;
  offset: number;
  properties?: {
    width?: { length?: number };
    closed?: boolean;
  };
}
interface RawArea {
  vertices: string[];
  holes?: string[];
  properties?: {
    name?: string;
    dbId?: string;
    mainEntrance?: boolean;
    aliases?: string[];
    icon?: string;
    void?: boolean;
    isVoid?: boolean;
  };
}
interface RawItem {
  type: string;
  x: number;
  y: number;
  rotation?: number;
  properties?: {
    width?: number;
    transitionId?: string;
    staircaseId?: string | null;
    connectorId?: string;
    endpoint?: 'from' | 'to';
    fromFloor?: number;
    toFloor?: number;
  };
}
interface RawLayer {
  id?: string;
  name?: string;
  altitude?: number;
  order?: number;
  vertices: Record<string, RawVertex>;
  lines: Record<string, RawLine>;
  holes: Record<string, RawHole>;
  areas: Record<string, RawArea>;
  items?: Record<string, RawItem>;
}
interface RawTransition {
  id: string;
  staircaseId?: string | null;
  kind?: string;
  fromLayer: string;
  toLayer: string;
  fromFloor: number;
  toFloor: number;
  from: RawVertex;
  to: RawVertex;
}
interface RawFloorMeta {
  layerId: string;
  number: number;
  title?: string;
  shortTitle?: string;
}
interface RawPrecomputedRoom {
  c?: [number, number, number];
  n?: number[];
  e?: number[];
}
interface RawPrecomputedFloor {
  d?: [string, string, string][];
  w?: [string, string, number, number, number, number, number][];
}
export interface RawCampusFile {
  id: string;
  uuid: string;
  title: string;
  plan: {
    unit?: string;
    selectedLayer?: string;
    layers: Record<string, RawLayer>;
    meta?: {
      building?: {
        mainFloor?: number;
        mainFloorLayerId?: string;
        floors?: RawFloorMeta[];
        transitions?: RawTransition[];
      };
      icons?: Record<
        string,
        {
          title?: string;
          aliases?: string[];
          box?: [number, number, number, number];
          parts?: { d: string; mode?: 'fill' | 'stroke'; rule?: 'evenodd' | 'nonzero' }[];
        }
      >;
      precomputed?: {
        version?: string;
        rooms?: Record<string, RawPrecomputedRoom>;
        floors?: Record<string, RawPrecomputedFloor>;
      };
    };
  };
}

export function resolveCampusId(raw?: string | null): CampusRegistryItem['id'] {
  if (!raw) return 'v78';
  const norm = raw.trim().toLowerCase();
  const bySlug = PULSE_CAMPUSES.find((c) => c.id === norm);
  if (bySlug) return bySlug.id;
  const byUuid = PULSE_CAMPUSES.find((c) => c.uuid.toLowerCase() === norm);
  if (byUuid) return byUuid.id;
  if (norm.includes('86')) return 'v86';
  if (norm.includes('пирогов') || norm.includes('мп') || norm === 'mp1') return 'mp1';
  if (norm.includes('стромын') || norm === 's20') return 's20';
  return 'v78';
}

function dist(a: MapPoint, b: MapPoint): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

function computeBBox(pts: MapPoint[]): MapBBox {
  if (pts.length === 0) {
    return { minX: 0, minY: 0, maxX: 100, maxY: 100, width: 100, height: 100 };
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of pts) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return {
    minX,
    minY,
    maxX,
    maxY,
    width: Math.max(1, maxX - minX),
    height: Math.max(1, maxY - minY),
  };
}

function mergeBBoxes(boxes: MapBBox[]): MapBBox {
  if (boxes.length === 0) {
    return { minX: 0, minY: 0, maxX: 1000, maxY: 1000, width: 1000, height: 1000 };
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const b of boxes) {
    if (b.minX < minX) minX = b.minX;
    if (b.minY < minY) minY = b.minY;
    if (b.maxX > maxX) maxX = b.maxX;
    if (b.maxY > maxY) maxY = b.maxY;
  }
  return {
    minX,
    minY,
    maxX,
    maxY,
    width: Math.max(1, maxX - minX),
    height: Math.max(1, maxY - minY),
  };
}

function polygonCentroid(poly: MapPoint[]): MapPoint {
  if (poly.length === 0) return { x: 0, y: 0 };
  let area2 = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const cross = a.x * b.y - b.x * a.y;
    area2 += cross;
    cx += (a.x + b.x) * cross;
    cy += (a.y + b.y) * cross;
  }
  if (Math.abs(area2) < 1e-3) {
    const sx = poly.reduce((acc, p) => acc + p.x, 0);
    const sy = poly.reduce((acc, p) => acc + p.y, 0);
    return { x: sx / poly.length, y: sy / poly.length };
  }
  return { x: cx / (3 * area2), y: cy / (3 * area2) };
}

function pointInRing(pt: MapPoint, ring: MapPoint[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i].x;
    const yi = ring[i].y;
    const xj = ring[j].x;
    const yj = ring[j].y;
    const intersect =
      yi > pt.y !== yj > pt.y && pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function pointInRoom(pt: MapPoint, room: ParsedRoom): boolean {
  if (
    pt.x < room.bbox.minX ||
    pt.x > room.bbox.maxX ||
    pt.y < room.bbox.minY ||
    pt.y > room.bbox.maxY
  ) {
    return false;
  }
  if (!pointInRing(pt, room.polygon)) return false;
  for (const h of room.holes) {
    if (pointInRing(pt, h)) return false;
  }
  return true;
}

function findRoomAtPoint(floor: ParsedFloor, pt: MapPoint): ParsedRoom | null {
  for (const r of floor.rooms) {
    if (pointInRoom(pt, r)) return r;
  }
  // Fallback: nearest room center within reasonable threshold
  let best: ParsedRoom | null = null;
  let bestD = Infinity;
  for (const r of floor.rooms) {
    const d = dist(pt, r.center);
    if (d < bestD) {
      bestD = d;
      best = r;
    }
  }
  return best;
}

function cubicPoint(p0: MapPoint, c1: MapPoint, c2: MapPoint, p3: MapPoint, t: number): MapPoint {
  const mt = 1 - t;
  const mt2 = mt * mt;
  const t2 = t * t;
  return {
    x: mt2 * mt * p0.x + 3 * mt2 * t * c1.x + 3 * mt * t2 * c2.x + t2 * t * p3.x,
    y: mt2 * mt * p0.y + 3 * mt2 * t * c1.y + 3 * mt * t2 * c2.y + t2 * t * p3.y,
  };
}

function buildRingPath(ring: MapPoint[]): string {
  if (ring.length === 0) return '';
  let d = `M${Math.round(ring[0].x * 10) / 10},${Math.round(ring[0].y * 10) / 10}`;
  for (let i = 1; i < ring.length; i++) {
    d += `L${Math.round(ring[i].x * 10) / 10},${Math.round(ring[i].y * 10) / 10}`;
  }
  return `${d}Z`;
}

export function parseCampusFile(raw: RawCampusFile): ParsedCampus {
  const plan = raw.plan;
  const bldg = plan.meta?.building;
  const precomputed = plan.meta?.precomputed;

  // Icons registry
  const icons: Record<string, MapIconDef> = {
    'main-entrance': MAIN_ENTRANCE_ICON,
  };
  for (const [iconId, iconRaw] of Object.entries(plan.meta?.icons || {})) {
    if (!iconRaw || !iconRaw.box || !iconRaw.parts?.length) continue;
    icons[iconId] = {
      id: iconId,
      title: iconRaw.title?.trim() || iconId,
      aliases: iconRaw.aliases || [],
      box: iconRaw.box,
      parts: iconRaw.parts,
    };
  }

  const floorMetas = [...(bldg?.floors || [])].sort((a, b) => a.number - b.number);
  const floorMetaByLayer = new Map(floorMetas.map((f) => [f.layerId, f]));
  const defaultLayerId =
    bldg?.mainFloorLayerId ||
    floorMetas.find((f) => f.number === bldg?.mainFloor)?.layerId ||
    floorMetas[0]?.layerId ||
    Object.keys(plan.layers)[0];

  const floors: ParsedFloor[] = [];
  const floorsByLayerId: Record<string, ParsedFloor> = {};
  const allRoomsByKey: Record<string, ParsedRoom> = {};
  const allNamedRooms: ParsedRoom[] = [];
  let mainEntrance: ParsedRoom | null = null;

  for (const fm of floorMetas) {
    const layer = plan.layers[fm.layerId];
    if (!layer) continue;

    const floorTitle = fm.title || `Этаж ${fm.number}`;
    const shortFloorTitle = fm.shortTitle || String(fm.number);

    const getPt = (vid: string): MapPoint | null => {
      const v = layer.vertices?.[vid];
      if (!v) return null;
      return { x: v.x, y: -v.y };
    };

    // Build bezier map for curved lines (e.g., Vernadskogo 78 ring road)
    const bezierMap = new Map<string, { c1: MapPoint; c2: MapPoint }>();
    for (const line of Object.values(layer.lines || {})) {
      const [va, vb] = line.vertices || [];
      if (!va || !vb || !line.properties?.isBezier) continue;
      const i = layer.vertices?.[va];
      const a = layer.vertices?.[vb];
      if (!i || !a) continue;
      const swapped = i.x > a.x || (i.x === a.x && i.y > a.y);
      const s = swapped ? a : i;
      const c = swapped ? i : a;
      const len = Math.hypot(c.x - s.x, c.y - s.y) || 1;
      const u = (c.x - s.x) / len;
      const d = (c.y - s.y) / len;
      const f = -d;
      const p = u;
      const toSvg = (lx: number, ly: number): MapPoint => ({
        x: s.x + u * lx + f * ly,
        y: -(s.y + d * lx + p * ly),
      });
      const h = Math.max(20, Math.min(100, len / 3));
      const g = Math.max(len - h, h);
      const props = line.properties;
      const noSecond = (props.bezierX2 ?? 0) === 0 && (props.bezierY2 ?? 0) === 0;
      const v1 = toSvg(props.bezierX1 || h, props.bezierY1 ?? 0);
      const v2 = noSecond ? toSvg(g, 0) : toSvg(props.bezierX2 || g, props.bezierY2 ?? 0);
      const fwd = swapped ? { c1: v2, c2: v1 } : { c1: v1, c2: v2 };
      bezierMap.set(`${va}|${vb}`, fwd);
      bezierMap.set(`${vb}|${va}`, { c1: fwd.c2, c2: fwd.c1 });
    }

    const traceVertices = (vids: string[]): MapPoint[] => {
      const pts: MapPoint[] = [];
      for (let idx = 0; idx < vids.length; idx++) {
        const curId = vids[idx];
        const nextId = vids[(idx + 1) % vids.length];
        const p0 = getPt(curId);
        const p3 = getPt(nextId);
        if (!p0) continue;
        pts.push(p0);
        const ctrl = p3 ? bezierMap.get(`${curId}|${nextId}`) : undefined;
        if (ctrl && p3) {
          const steps = 10;
          for (let s = 1; s < steps; s++) {
            pts.push(cubicPoint(p0, ctrl.c1, ctrl.c2, p3, s / steps));
          }
        }
      }
      return pts;
    };

    // Doors
    const doors: ParsedDoor[] = [];
    const doorsById = new Map<string, ParsedDoor>();
    for (const [holeId, hole] of Object.entries(layer.holes || {})) {
      const line = layer.lines?.[hole.line];
      const [va, vb] = line?.vertices || [];
      const pa = va ? getPt(va) : null;
      const pb = vb ? getPt(vb) : null;
      if (!pa || !pb) continue;
      const t = hole.offset ?? 0.5;
      const door: ParsedDoor = {
        id: holeId,
        position: { x: pa.x + (pb.x - pa.x) * t, y: pa.y + (pb.y - pa.y) * t },
        angle: Math.atan2(pb.y - pa.y, pb.x - pa.x),
        width: hole.properties?.width?.length ?? 20,
        closed: Boolean(hole.properties?.closed),
      };
      doors.push(door);
      doorsById.set(holeId, door);
    }

    // Areas -> Rooms
    const rooms: ParsedRoom[] = [];
    const roomsById: Record<string, ParsedRoom> = {};
    const areaMap = layer.areas || {};

    for (const [areaId, area] of Object.entries(areaMap)) {
      const props = area.properties || {};
      if (props.void || props.isVoid) continue;
      const polygon = traceVertices(area.vertices || []);
      if (polygon.length < 3) continue;

      const holes: MapPoint[][] = [];
      for (const holeAreaId of area.holes || []) {
        const holeArea = areaMap[holeAreaId];
        if (!holeArea) continue;
        const ring = traceVertices(holeArea.vertices || []);
        if (ring.length >= 3) holes.push(ring);
      }

      const pathD = [buildRingPath(polygon), ...holes.map(buildRingPath)].join(' ');
      const bbox = computeBBox(polygon);

      const preRoom = precomputed?.rooms?.[areaId];
      let center: MapPoint;
      let labelRadius: number;
      if (preRoom?.c && preRoom.c.length >= 3) {
        center = { x: preRoom.c[0], y: preRoom.c[1] };
        labelRadius = preRoom.c[2];
      } else {
        center = polygonCentroid(polygon);
        labelRadius = Math.min(bbox.width, bbox.height) * 0.35;
      }

      const skeletonNodes: MapPoint[] = [];
      const skeletonAdj: number[][] = [];
      if (preRoom?.n && preRoom.n.length >= 2) {
        for (let i = 0; i + 1 < preRoom.n.length; i += 2) {
          skeletonNodes.push({ x: preRoom.n[i], y: preRoom.n[i + 1] });
          skeletonAdj.push([]);
        }
        if (preRoom.e) {
          for (let i = 0; i + 1 < preRoom.e.length; i += 2) {
            const u = preRoom.e[i];
            const v = preRoom.e[i + 1];
            if (skeletonAdj[u] && skeletonAdj[v]) {
              skeletonAdj[u].push(v);
              skeletonAdj[v].push(u);
            }
          }
        }
      }
      if (skeletonNodes.length === 0) {
        skeletonNodes.push(center);
        skeletonAdj.push([]);
      }

      const rawName = (props.name || '').trim();
      const isMainEntrance = Boolean(props.mainEntrance);
      const iconId = isMainEntrance ? 'main-entrance' : props.icon;
      const iconTitle = iconId && icons[iconId] ? icons[iconId].title : '';
      const displayName = rawName || (isMainEntrance ? 'Главный вход' : iconTitle);
      const isNamed = Boolean(displayName);

      const room: ParsedRoom = {
        id: areaId,
        dbId: props.dbId,
        name: displayName,
        aliases: props.aliases || (iconId && icons[iconId]?.aliases) || [],
        layerId: fm.layerId,
        floorNumber: fm.number,
        floorTitle,
        shortFloorTitle,
        mainEntrance: isMainEntrance,
        iconId,
        isNamed,
        polygon,
        holes,
        pathD,
        center,
        labelRadius,
        bbox,
        skeletonNodes,
        skeletonAdj,
        nestingDepth: 0,
      };

      rooms.push(room);
      roomsById[areaId] = room;
      allRoomsByKey[`${fm.layerId}:${areaId}`] = room;
      if (isNamed) allNamedRooms.push(room);
      if (isMainEntrance && !mainEntrance) mainEntrance = room;
    }

    // Adjacency from precomputed floor topology (doors + open corridor passes)
    const adjacency: Record<string, FloorAdjacencyEdge[]> = {};
    for (const r of rooms) adjacency[r.id] = [];

    const preFloor = precomputed?.floors?.[fm.layerId];
    if (preFloor) {
      for (const [rA, rB, doorId] of preFloor.d || []) {
        const door = doorsById.get(doorId);
        if (!door || !roomsById[rA] || !roomsById[rB]) continue;
        adjacency[rA].push({
          to: rB,
          position: door.position,
          doorId,
          closed: door.closed,
          isOpenPass: false,
        });
        adjacency[rB].push({
          to: rA,
          position: door.position,
          doorId,
          closed: door.closed,
          isOpenPass: false,
        });
      }
      for (const entry of preFloor.w || []) {
        const [rA, rB, wx, wy] = entry;
        if (!roomsById[rA] || !roomsById[rB]) continue;
        const pos = { x: wx, y: wy };
        const id = `wall:${rA}-${rB}`;
        adjacency[rA].push({
          to: rB,
          position: pos,
          doorId: id,
          closed: false,
          isOpenPass: true,
        });
        adjacency[rB].push({
          to: rA,
          position: pos,
          doorId: id,
          closed: false,
          isOpenPass: true,
        });
      }
    }

    // Compute polygon nesting depth (oit algorithm) so inner rooms render above enclosing halls
    for (let i = 0; i < rooms.length; i++) {
      const inner = rooms[i];
      const bi = inner.bbox;
      const areaInner = bi.width * bi.height;
      for (let j = 0; j < rooms.length; j++) {
        if (i === j) continue;
        const outer = rooms[j];
        const bo = outer.bbox;
        // outer must be strictly larger and its bbox must overlap inner's center
        if (bo.width * bo.height <= areaInner * 1.05) continue;
        if (
          inner.center.x < bo.minX ||
          inner.center.x > bo.maxX ||
          inner.center.y < bo.minY ||
          inner.center.y > bo.maxY
        ) {
          continue;
        }
        if (pointInRoom(inner.center, outer)) {
          inner.nestingDepth = Math.max(inner.nestingDepth, outer.nestingDepth + 1);
        }
      }
    }

    const floorBBox = mergeBBoxes(rooms.map((r) => r.bbox));
    const parsedFloor: ParsedFloor = {
      layerId: fm.layerId,
      number: fm.number,
      title: floorTitle,
      shortTitle: shortFloorTitle,
      isMain: fm.layerId === defaultLayerId,
      rooms,
      roomsById,
      doors,
      portals: [],
      adjacency,
      bbox: floorBBox,
    };

    // Portals (stairs)
    const rawTransitionsById = new Map((bldg?.transitions || []).map((t) => [t.id, t]));
    for (const [itemId, item] of Object.entries(layer.items || {})) {
      if (!item.type?.endsWith('-portal')) continue;
      const trId = item.properties?.transitionId || item.properties?.connectorId;
      const tr = trId ? rawTransitionsById.get(trId) : undefined;
      if (!trId || !tr) continue;
      const targetLayerId = fm.layerId === tr.fromLayer ? tr.toLayer : tr.fromLayer;
      const targetMeta = floorMetaByLayer.get(targetLayerId);
      const position = { x: item.x, y: -item.y };
      const hostRoom = findRoomAtPoint(parsedFloor, position);
      parsedFloor.portals.push({
        id: itemId,
        transitionId: trId,
        staircaseId: tr.staircaseId ?? null,
        position,
        rotation: item.rotation ?? 0,
        width: item.properties?.width ?? 110,
        layerId: fm.layerId,
        floorNumber: fm.number,
        targetLayerId,
        targetFloorNumber: targetMeta?.number ?? 0,
        targetFloorTitle: targetMeta?.title || `Этаж ${targetMeta?.number ?? 0}`,
        targetShortTitle: targetMeta?.shortTitle || String(targetMeta?.number ?? 0),
        roomId: hostRoom?.id ?? null,
      });
    }

    floors.push(parsedFloor);
    floorsByLayerId[fm.layerId] = parsedFloor;
  }

  // Build inter-floor transitions anchored to exact rooms on each floor
  const transitions: ParsedTransition[] = [];
  for (const tr of bldg?.transitions || []) {
    const fromFl = floorsByLayerId[tr.fromLayer];
    const toFl = floorsByLayerId[tr.toLayer];
    if (!fromFl || !toFl) continue;
    const fromPos = { x: tr.from.x, y: -tr.from.y };
    const toPos = { x: tr.to.x, y: -tr.to.y };
    const fromRoom = findRoomAtPoint(fromFl, fromPos);
    const toRoom = findRoomAtPoint(toFl, toPos);
    transitions.push({
      id: tr.id,
      staircaseId: tr.staircaseId ?? null,
      fromLayer: tr.fromLayer,
      toLayer: tr.toLayer,
      fromFloor: fromFl.number,
      toFloor: toFl.number,
      fromPos,
      toPos,
      fromRoomId: fromRoom?.id ?? null,
      toRoomId: toRoom?.id ?? null,
    });
  }

  // Sort named rooms cleanly: Main entrance first, then natural alphanumeric
  allNamedRooms.sort((a, b) => {
    if (a.mainEntrance !== b.mainEntrance) return a.mainEntrance ? -1 : 1;
    return a.name.localeCompare(b.name, 'ru', { numeric: true });
  });

  const campusBBox = mergeBBoxes(floors.map((f) => f.bbox));

  return {
    id: raw.id,
    uuid: raw.uuid,
    title: raw.title,
    defaultLayerId,
    floors,
    floorsByLayerId,
    allNamedRooms,
    allRoomsByKey,
    transitions,
    icons,
    mainEntrance,
    campusBBox,
  };
}

// ============================================================================
// Room Search & POI Matching
// ============================================================================

function normalizeQuery(s: string): string {
  return s
    .trim()
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/\s+/g, ' ');
}

export function searchCampusRooms(campus: ParsedCampus, query: string, limit = 18): ParsedRoom[] {
  const q = normalizeQuery(query);
  if (!q) {
    // Show main entrance + iconic POI + first few classrooms
    const featured: ParsedRoom[] = [];
    if (campus.mainEntrance) featured.push(campus.mainEntrance);
    for (const r of campus.allNamedRooms) {
      if (featured.length >= limit) break;
      if (r === campus.mainEntrance) continue;
      if (r.iconId || /столов|буфет|гардероб|туалет/i.test(r.name)) {
        featured.push(r);
      }
    }
    for (const r of campus.allNamedRooms) {
      if (featured.length >= limit) break;
      if (!featured.includes(r)) featured.push(r);
    }
    return featured;
  }

  const exact: ParsedRoom[] = [];
  const prefix: ParsedRoom[] = [];
  const contains: ParsedRoom[] = [];

  for (const r of campus.allNamedRooms) {
    const n = normalizeQuery(r.name);
    const dbMatch = r.dbId && r.dbId.toLowerCase() === q;
    const idMatch = r.id.toLowerCase() === q;
    if (dbMatch || idMatch || n === q) {
      exact.push(r);
      continue;
    }
    if (n.startsWith(q)) {
      prefix.push(r);
      continue;
    }
    const aliasMatch = r.aliases.some((al) => normalizeQuery(al).includes(q));
    if (n.includes(q) || aliasMatch) {
      contains.push(r);
    }
  }

  return [...exact, ...prefix, ...contains].slice(0, limit);
}

export function findRoomByDeepLink(campus: ParsedCampus, ref?: string | null): ParsedRoom | null {
  if (!ref) return null;
  const q = normalizeQuery(ref);
  if (!q) return null;

  // 1. Exact dbId (UUID) match
  for (const fl of campus.floors) {
    for (const r of fl.rooms) {
      if (r.dbId?.toLowerCase() === q) return r;
    }
  }
  // 2. Exact room name match (ignore spaces/dashes variation)
  const compactQ = q.replace(/[\s-]+/g, '');
  for (const r of campus.allNamedRooms) {
    const n = normalizeQuery(r.name);
    if (n === q || n.replace(/[\s-]+/g, '') === compactQ) return r;
  }
  // 3. Exact areaId match (fallback for internal IDs)
  for (const fl of campus.floors) {
    const r = fl.roomsById[ref] || fl.roomsById[q];
    if (r) return r;
  }
  // 4. Partial search match
  const hits = searchCampusRooms(campus, ref, 1);
  return hits[0] || null;
}

export function findNearestPoiRoom(
  campus: ParsedCampus,
  origin: ParsedRoom,
  poiType: QuickPoiType
): ParsedRoom | null {
  if (poiType === 'Главный вход' && campus.mainEntrance) {
    return campus.mainEntrance;
  }
  const def = QUICK_POI_ITEMS.find((p) => p.id === poiType);
  const kws = def?.keywords || [normalizeQuery(poiType)];

  const candidates = campus.allNamedRooms.filter((r) => {
    if (r.id === origin.id && r.layerId === origin.layerId) return false;
    const hay = `${normalizeQuery(r.name)} ${r.aliases.map(normalizeQuery).join(' ')} ${(r.iconId || '').toLowerCase()}`;
    return kws.some((k) => hay.includes(k));
  });
  if (candidates.length === 0) return null;

  let best: ParsedRoom | null = null;
  let bestScore = Infinity;
  for (const cand of candidates) {
    const floorPenalty = Math.abs(cand.floorNumber - origin.floorNumber) * 2600;
    const score = floorPenalty + dist(origin.center, cand.center);
    if (score < bestScore) {
      bestScore = score;
      best = cand;
    }
  }
  return best;
}

// ============================================================================
// Multi-Floor Dijkstra Pathfinding (Room-Graph + Intra-Room Walkable Skeleton)
// ============================================================================

interface GraphEdge {
  toKey: string; // `${layerId}:${roomId}`
  cost: number;
  exitPos: MapPoint; // point in current room
  enterPos: MapPoint; // point in next room
  isTransition: boolean;
  transition?: ParsedTransition;
}

function shortestSkeletonPath(room: ParsedRoom, startPt: MapPoint, endPt: MapPoint): MapPoint[] {
  const nodes = room.skeletonNodes;
  if (nodes.length <= 1) {
    return [startPt, endPt];
  }

  let sIdx = 0;
  let eIdx = 0;
  let bestS = Infinity;
  let bestE = Infinity;
  for (let i = 0; i < nodes.length; i++) {
    const ds = dist(startPt, nodes[i]);
    if (ds < bestS) {
      bestS = ds;
      sIdx = i;
    }
    const de = dist(endPt, nodes[i]);
    if (de < bestE) {
      bestE = de;
      eIdx = i;
    }
  }

  if (sIdx === eIdx) {
    return [startPt, nodes[sIdx], endPt];
  }

  // Small Dijkstra inside room skeleton
  const n = nodes.length;
  const dArr = new Float64Array(n).fill(Infinity);
  const prev = new Int32Array(n).fill(-1);
  const visited = new Uint8Array(n);
  dArr[sIdx] = 0;

  for (let iter = 0; iter < n; iter++) {
    let u = -1;
    let best = Infinity;
    for (let i = 0; i < n; i++) {
      if (!visited[i] && dArr[i] < best) {
        best = dArr[i];
        u = i;
      }
    }
    if (u === -1 || u === eIdx) break;
    visited[u] = 1;
    for (const v of room.skeletonAdj[u] || []) {
      if (visited[v]) continue;
      const nd = dArr[u] + dist(nodes[u], nodes[v]);
      if (nd < dArr[v]) {
        dArr[v] = nd;
        prev[v] = u;
      }
    }
  }

  if (!Number.isFinite(dArr[eIdx])) {
    return [startPt, room.center, endPt];
  }

  const chain: MapPoint[] = [];
  let cur = eIdx;
  while (cur !== -1) {
    chain.push(nodes[cur]);
    cur = prev[cur];
  }
  chain.reverse();
  return [startPt, ...chain, endPt];
}

function segmentInsideRoom(a: MapPoint, b: MapPoint, room: ParsedRoom): boolean {
  const len = dist(a, b);
  const steps = Math.max(4, Math.ceil(len / 30));
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const pt = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
    if (!pointInRoom(pt, room)) return false;
  }
  return true;
}

function stringPullInRoom(pts: MapPoint[], room: ParsedRoom): MapPoint[] {
  if (pts.length <= 2) return pts;
  const out: MapPoint[] = [pts[0]];
  let i = 0;
  while (i < pts.length - 1) {
    let farthest = i + 1;
    for (let j = pts.length - 1; j > i + 1; j--) {
      if (segmentInsideRoom(pts[i], pts[j], room)) {
        farthest = j;
        break;
      }
    }
    out.push(pts[farthest]);
    i = farthest;
  }
  return out;
}

export function buildRoundedRoutePath(pts: MapPoint[], cornerRadius = 70): string {
  if (pts.length === 0) return '';
  if (pts.length === 1) return `M ${pts[0].x} ${pts[0].y}`;
  if (pts.length === 2) return `M ${pts[0].x} ${pts[0].y} L ${pts[1].x} ${pts[1].y}`;

  let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const prev = pts[i - 1];
    const cur = pts[i];
    const next = pts[i + 1];
    const d1 = dist(prev, cur);
    const d2 = dist(cur, next);
    if (d1 < 1 || d2 < 1) {
      d += ` L ${cur.x.toFixed(1)} ${cur.y.toFixed(1)}`;
      continue;
    }
    const r1 = Math.min(cornerRadius, d1 * 0.45);
    const r2 = Math.min(cornerRadius, d2 * 0.45);
    const t1 = r1 / d1;
    const t2 = r2 / d2;
    const pIn = { x: cur.x + (prev.x - cur.x) * t1, y: cur.y + (prev.y - cur.y) * t1 };
    const pOut = { x: cur.x + (next.x - cur.x) * t2, y: cur.y + (next.y - cur.y) * t2 };
    d += ` L ${pIn.x.toFixed(1)} ${pIn.y.toFixed(1)} Q ${cur.x.toFixed(1)} ${cur.y.toFixed(1)} ${pOut.x.toFixed(1)} ${pOut.y.toFixed(1)}`;
  }
  const last = pts[pts.length - 1];
  d += ` L ${last.x.toFixed(1)} ${last.y.toFixed(1)}`;
  return d;
}

function dedupeWaypoints(pts: MapPoint[]): MapPoint[] {
  const out: MapPoint[] = [];
  for (const p of pts) {
    const last = out[out.length - 1];
    if (!last || dist(last, p) > 6) {
      out.push(p);
    }
  }
  // Remove near-collinear intermediate points
  if (out.length <= 2) return out;
  const cleaned: MapPoint[] = [out[0]];
  for (let i = 1; i < out.length - 1; i++) {
    const a = cleaned[cleaned.length - 1];
    const b = out[i];
    const c = out[i + 1];
    const v1x = b.x - a.x;
    const v1y = b.y - a.y;
    const v2x = c.x - b.x;
    const v2y = c.y - b.y;
    const l1 = Math.hypot(v1x, v1y);
    const l2 = Math.hypot(v2x, v2y);
    if (l1 > 0 && l2 > 0) {
      const cos = (v1x * v2x + v1y * v2y) / (l1 * l2);
      if (cos > 0.996) continue;
    }
    cleaned.push(b);
  }
  cleaned.push(out[out.length - 1]);
  return cleaned;
}

export function computeCampusRoute(
  campus: ParsedCampus,
  fromRoom: ParsedRoom,
  toRoom: ParsedRoom
): ComputedCampusRoute | null {
  const startKey = `${fromRoom.layerId}:${fromRoom.id}`;
  const endKey = `${toRoom.layerId}:${toRoom.id}`;

  if (startKey === endKey) {
    return {
      fromRoom,
      toRoom,
      legs: [
        {
          floorLayerId: fromRoom.layerId,
          floorNumber: fromRoom.floorNumber,
          floorTitle: fromRoom.floorTitle,
          shortFloorTitle: fromRoom.shortFloorTitle,
          waypoints: [fromRoom.center],
          roomIds: [fromRoom.id],
          summaryLabels: [fromRoom.name || 'Помещение'],
        },
      ],
      totalDistanceUnits: 0,
      estimatedMinutes: 1,
    };
  }

  // Build room-level graph across all floors
  const adj = new Map<string, GraphEdge[]>();
  const addEdge = (fromKey: string, edge: GraphEdge) => {
    let list = adj.get(fromKey);
    if (!list) {
      list = [];
      adj.set(fromKey, list);
    }
    list.push(edge);
  };

  for (const fl of campus.floors) {
    for (const [roomId, edges] of Object.entries(fl.adjacency)) {
      const rA = fl.roomsById[roomId];
      if (!rA) continue;
      const kA = `${fl.layerId}:${roomId}`;
      for (const e of edges) {
        if (e.closed) continue;
        const rB = fl.roomsById[e.to];
        if (!rB) continue;
        const kB = `${fl.layerId}:${e.to}`;
        // Slight penalty for walking through named classrooms (prefer corridors!)
        const passThroughPenalty =
          rB.isNamed && kB !== endKey && kB !== startKey ? 1800 : 0;
        const stepCost = dist(rA.center, e.position) + dist(e.position, rB.center) + passThroughPenalty;
        addEdge(kA, {
          toKey: kB,
          cost: Math.max(10, stepCost),
          exitPos: e.position,
          enterPos: e.position,
          isTransition: false,
        });
      }
    }
  }

  // Inter-floor staircase transitions
  const STAIR_COST = 950;
  for (const tr of campus.transitions) {
    if (!tr.fromRoomId || !tr.toRoomId) continue;
    const kFrom = `${tr.fromLayer}:${tr.fromRoomId}`;
    const kTo = `${tr.toLayer}:${tr.toRoomId}`;
    addEdge(kFrom, {
      toKey: kTo,
      cost: STAIR_COST,
      exitPos: tr.fromPos,
      enterPos: tr.toPos,
      isTransition: true,
      transition: tr,
    });
    addEdge(kTo, {
      toKey: kFrom,
      cost: STAIR_COST,
      exitPos: tr.toPos,
      enterPos: tr.fromPos,
      isTransition: true,
      transition: tr,
    });
  }

  // Dijkstra with simple binary min-heap
  const distMap = new Map<string, number>();
  const prevNode = new Map<string, { fromKey: string; edge: GraphEdge }>();
  const heap: { key: string; d: number }[] = [{ key: startKey, d: 0 }];
  distMap.set(startKey, 0);

  const pushHeap = (item: { key: string; d: number }) => {
    heap.push(item);
    let i = heap.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heap[p].d <= heap[i].d) break;
      [heap[p], heap[i]] = [heap[i], heap[p]];
      i = p;
    }
  };

  const popHeap = (): { key: string; d: number } | undefined => {
    if (heap.length === 0) return undefined;
    const top = heap[0];
    const last = heap.pop()!;
    if (heap.length > 0) {
      heap[0] = last;
      let i = 0;
      const n = heap.length;
      while (true) {
        let sm = i;
        const l = i * 2 + 1;
        const r = l + 1;
        if (l < n && heap[l].d < heap[sm].d) sm = l;
        if (r < n && heap[r].d < heap[sm].d) sm = r;
        if (sm === i) break;
        [heap[i], heap[sm]] = [heap[sm], heap[i]];
        i = sm;
      }
    }
    return top;
  };

  while (heap.length > 0) {
    const cur = popHeap()!;
    if (cur.d > (distMap.get(cur.key) ?? Infinity)) continue;
    if (cur.key === endKey) break;
    for (const edge of adj.get(cur.key) || []) {
      const nd = cur.d + edge.cost;
      if (nd < (distMap.get(edge.toKey) ?? Infinity)) {
        distMap.set(edge.toKey, nd);
        prevNode.set(edge.toKey, { fromKey: cur.key, edge });
        pushHeap({ key: edge.toKey, d: nd });
      }
    }
  }

  if (!prevNode.has(endKey)) return null;

  // Reconstruct room chain + edges
  const steps: { roomKey: string; edgeOut?: GraphEdge }[] = [];
  let cursor: string | undefined = endKey;
  while (cursor) {
    const prev = prevNode.get(cursor);
    steps.push({ roomKey: cursor });
    if (prev) {
      steps[steps.length - 1] = { roomKey: cursor };
      cursor = prev.fromKey;
    } else {
      break;
    }
  }
  steps.reverse();
  for (let i = 0; i < steps.length - 1; i++) {
    const nextPrev = prevNode.get(steps[i + 1].roomKey);
    steps[i].edgeOut = nextPrev?.edge;
  }

  // Group into per-floor legs and expand walkable skeleton paths
  const legs: RouteLeg[] = [];
  let curLeg: RouteLeg | null = null;
  let entryPt: MapPoint = fromRoom.center;
  let totalDist = 0;

  for (let i = 0; i < steps.length; i++) {
    const room = campus.allRoomsByKey[steps[i].roomKey];
    if (!room) continue;
    const edgeOut = steps[i].edgeOut;

    if (!curLeg || curLeg.floorLayerId !== room.layerId) {
      curLeg = {
        floorLayerId: room.layerId,
        floorNumber: room.floorNumber,
        floorTitle: room.floorTitle,
        shortFloorTitle: room.shortFloorTitle,
        waypoints: [],
        roomIds: [],
        summaryLabels: [],
      };
      legs.push(curLeg);
    }

    curLeg.roomIds.push(room.id);

    const exitPt = edgeOut ? edgeOut.exitPos : toRoom.center;
    const rawSegPts = shortestSkeletonPath(room, entryPt, exitPt);
    const segPts = stringPullInRoom(rawSegPts, room);
    for (let k = 1; k < segPts.length; k++) {
      totalDist += dist(segPts[k - 1], segPts[k]);
    }
    curLeg.waypoints.push(...segPts);

    // Human-readable summary step label
    const label = room.isNamed ? room.name : 'Коридор';
    if (curLeg.summaryLabels[curLeg.summaryLabels.length - 1] !== label) {
      curLeg.summaryLabels.push(label);
    }

    if (edgeOut?.isTransition) {
      const nextRoom = campus.allRoomsByKey[edgeOut.toKey];
      if (nextRoom) {
        if (curLeg.summaryLabels[curLeg.summaryLabels.length - 1] !== 'Лестница') {
          curLeg.summaryLabels.push('Лестница');
        }
        const dir: 'up' | 'down' | 'same' =
          nextRoom.floorNumber > room.floorNumber
            ? 'up'
            : nextRoom.floorNumber < room.floorNumber
              ? 'down'
              : 'same';
        const arrow = dir === 'up' ? '↑' : dir === 'down' ? '↓' : '→';
        const verb = dir === 'up' ? 'Поднимитесь на' : dir === 'down' ? 'Спуститесь на' : 'Перейдите на';
        const curFloor = campus.floorsByLayerId[room.layerId];
        const matchingPortal = curFloor?.portals.find(
          (p) => p.transitionId === edgeOut.transition?.id
        );
        curLeg.transitionAfter = {
          direction: dir,
          portalId: matchingPortal?.id,
          targetLayerId: nextRoom.layerId,
          targetFloorTitle: nextRoom.floorTitle,
          targetShortTitle: nextRoom.shortFloorTitle,
          badgeLabel: `${arrow} На ${nextRoom.floorTitle}`,
          instruction: `${arrow} ${verb} ${nextRoom.floorTitle}`,
          position: edgeOut.exitPos,
        };
        entryPt = edgeOut.enterPos;
      }
    } else if (edgeOut) {
      entryPt = edgeOut.enterPos;
    }
  }

  // Dedupe waypoints and prefix subsequent legs with "Лестница"
  for (let i = 0; i < legs.length; i++) {
    legs[i].waypoints = dedupeWaypoints(legs[i].waypoints);
    if (i > 0 && legs[i].summaryLabels[0] !== 'Лестница') {
      legs[i].summaryLabels.unshift('Лестница');
    }
  }

  // Rough walking time estimate (~1000 plan units ≈ 10m, walking ~75m/min)
  const meters = totalDist / 100;
  const stairPenaltyMin = Math.max(0, legs.length - 1) * 0.45;
  const estimatedMinutes = Math.max(1, Math.round(meters / 75 + stairPenaltyMin));

  return {
    fromRoom,
    toRoom,
    legs,
    totalDistanceUnits: Math.round(totalDist),
    estimatedMinutes,
  };
}

// ============================================================================
// Runtime Lazy Loader + Memory Cache
// ============================================================================

const campusCache = new Map<string, ParsedCampus>();
const campusInFlight = new Map<string, Promise<ParsedCampus>>();

export async function loadCampusMap(campusIdRaw?: string | null): Promise<ParsedCampus> {
  const id = resolveCampusId(campusIdRaw);
  const cached = campusCache.get(id);
  if (cached) return cached;

  const existing = campusInFlight.get(id);
  if (existing) return existing;

  const promise = fetch(`/maps/${id}.json`)
    .then(async (res) => {
      if (!res.ok) {
        throw new Error(`Не удалось загрузить карту кампуса (${res.status})`);
      }
      const raw = (await res.json()) as RawCampusFile;
      const parsed = parseCampusFile(raw);
      campusCache.set(id, parsed);
      campusInFlight.delete(id);
      return parsed;
    })
    .catch((err) => {
      campusInFlight.delete(id);
      throw err;
    });

  campusInFlight.set(id, promise);
  return promise;
}
