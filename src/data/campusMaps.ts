// Architectural indoor floor plans & multi-floor Dijkstra routing graph for all 4 RTU MIREA campuses

export type PoiCategory =
  | 'Вход'
  | 'Туалет М'
  | 'Туалет Ж'
  | 'Гардероб'
  | 'Столовая'
  | 'Медпункт'
  | 'Спортзал'
  | 'Техно-коворкинг';

export const QUICK_POI_CATEGORIES: PoiCategory[] = [
  'Вход',
  'Туалет М',
  'Туалет Ж',
  'Гардероб',
  'Столовая',
  'Медпункт',
  'Спортзал',
  'Техно-коворкинг',
];

export interface MapRoom {
  id: string;
  name: string;
  floor: number;
  // Polygon points in campus SVG coordinate space (0..1200 x 0..800)
  polygon: [number, number][];
  // Label center
  cx: number;
  cy: number;
  // Door / graph attachment point
  door: [number, number];
  // Connected corridor node id
  corridorNode: string;
  // Optional POI icon / category
  poi?: PoiCategory;
  kind?: 'room' | 'poi' | 'stairs' | 'corridor' | 'special';
  fontSize?: number;
}

export interface CorridorPolygon {
  id: string;
  floor: number;
  polygon: [number, number][];
  nodeIds: string[];
}

export interface GraphNode {
  id: string;
  floor: number;
  x: number;
  y: number;
  isStairs?: boolean;
  label?: string;
}

export interface GraphEdge {
  from: string;
  to: string;
  weight?: number;
}

export interface FloorPlan {
  floor: number;
  corridors: CorridorPolygon[];
  rooms: MapRoom[];
  stairsIcons: { x: number; y: number; label?: string }[];
}

export interface CampusMapData {
  id: string;
  title: string;
  shortTitle: string;
  defaultFloor: number;
  floors: number[]; // descending order for UI stack e.g. [4, 3, 2, 1, 0]
  viewBox: [number, number, number, number];
  nodes: GraphNode[];
  edges: GraphEdge[];
  floorPlans: Record<number, FloorPlan>;
}

// Helper to build rotated rectangle polygon around center or top-left with angle (deg)
function rectPoly(x: number, y: number, w: number, h: number): [number, number][] {
  return [
    [x, y],
    [x + w, y],
    [x + w, y + h],
    [x, y + h],
  ];
}

function rotatePoint(px: number, py: number, ox: number, oy: number, deg: number): [number, number] {
  const rad = (deg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const dx = px - ox;
  const dy = py - oy;
  return [
    Math.round((ox + dx * cos - dy * sin) * 10) / 10,
    Math.round((oy + dx * sin + dy * cos) * 10) / 10,
  ];
}

function rotRect(
  x: number,
  y: number,
  w: number,
  h: number,
  ox: number,
  oy: number,
  deg: number
): {
  polygon: [number, number][];
  cx: number;
  cy: number;
} {
  const pts = rectPoly(x, y, w, h).map(([px, py]) => rotatePoint(px, py, ox, oy, deg));
  const [cx, cy] = rotatePoint(x + w / 2, y + h / 2, ox, oy, deg);
  return { polygon: pts, cx, cy };
}

// ============================================================================
// CAMPUS 1: Вернадского 78 (exact PulseMaps angled A + Г courtyard + В/И wings)
// ============================================================================
function buildV78(): CampusMapData {
  const OX = 600;
  const OY = 420;
  const ANG = -19; // Iconic Vernadskogo 78 diagonal orientation

  const rp = (x: number, y: number) => rotatePoint(x, y, OX, OY, ANG);

  const floors = [4, 3, 2, 1, 0];
  const nodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];
  const floorPlans: Record<number, FloorPlan> = {};

  // Per-floor shared backbone corridor coordinates (in unrotated local space)
  // Main A-corridor runs horizontally along y=505..555 from x=120 to x=1120
  // Bridge connects A-corridor at x=605 to Г-courtyard at y=400
  // Г-courtyard loop: left x=450, bottom y=390, right x=760, top y=155
  // В-wing runs right from x=880..1120 along y=240..390
  const floorPrefixG: Record<number, string> = { 0: 'Г-1', 1: 'Г-2', 2: 'Г-3', 3: 'Г-4', 4: 'Г-5' };
  const floorPrefixA: Record<number, string> = { 0: 'А-0', 1: 'А-1', 2: 'А-2', 3: 'А-3', 4: 'А-4' };
  const floorPrefixV: Record<number, string> = { 0: 'В-0', 1: 'В-1', 2: 'В-2', 3: 'В-3', 4: 'В-4' };

  for (const fl of floors) {
    const f = `f${fl}`;
    // Backbone graph nodes on this floor
    const localNodes: [string, number, number, boolean?, string?][] = [
      [`${f}_a_west`, 190, 530],
      [`${f}_a_mid1`, 380, 530],
      [`${f}_a_mid2`, 540, 530],
      [`${f}_a_bridge`, 610, 530, true, 'Лестница А'],
      [`${f}_a_east1`, 760, 530],
      [`${f}_a_east2`, 930, 530, true, 'Лестница В'],
      [`${f}_a_far`, 1060, 530],
      // Bridge up to Г-corpus
      [`${f}_g_bot_mid`, 610, 392, true, 'Лестница Г'],
      [`${f}_g_bot_left`, 454, 392],
      [`${f}_g_mid_left`, 454, 280],
      [`${f}_g_top_left`, 454, 156, true, 'Лестница Г-2'],
      [`${f}_g_top_mid`, 610, 156],
      [`${f}_g_top_right`, 760, 156],
      [`${f}_g_mid_right`, 760, 280],
      [`${f}_g_bot_right`, 760, 392],
      // В-wing corridor
      [`${f}_v_mid`, 930, 392],
      [`${f}_v_top`, 930, 260],
    ];

    for (const [id, lx, ly, isStairs, label] of localNodes) {
      const [rx, ry] = rp(lx, ly);
      nodes.push({ id, floor: fl, x: rx, y: ry, isStairs, label });
    }

    // Intra-floor edges
    const localEdges: [string, string][] = [
      [`${f}_a_west`, `${f}_a_mid1`],
      [`${f}_a_mid1`, `${f}_a_mid2`],
      [`${f}_a_mid2`, `${f}_a_bridge`],
      [`${f}_a_bridge`, `${f}_a_east1`],
      [`${f}_a_east1`, `${f}_a_east2`],
      [`${f}_a_east2`, `${f}_a_far`],
      [`${f}_a_bridge`, `${f}_g_bot_mid`],
      [`${f}_g_bot_mid`, `${f}_g_bot_left`],
      [`${f}_g_bot_left`, `${f}_g_mid_left`],
      [`${f}_g_mid_left`, `${f}_g_top_left`],
      [`${f}_g_top_left`, `${f}_g_top_mid`],
      [`${f}_g_top_mid`, `${f}_g_top_right`],
      [`${f}_g_top_right`, `${f}_g_mid_right`],
      [`${f}_g_mid_right`, `${f}_g_bot_right`],
      [`${f}_g_bot_right`, `${f}_g_bot_mid`],
      [`${f}_g_bot_right`, `${f}_v_mid`],
      [`${f}_a_east2`, `${f}_v_mid`],
      [`${f}_v_mid`, `${f}_v_top`],
    ];
    for (const [a, b] of localEdges) {
      edges.push({ from: a, to: b });
    }

    // Inter-floor stair connections
    if (fl > 0) {
      const prev = `f${fl - 1}`;
      edges.push({ from: `${f}_a_bridge`, to: `${prev}_a_bridge`, weight: 90 });
      edges.push({ from: `${f}_g_bot_mid`, to: `${prev}_g_bot_mid`, weight: 90 });
      edges.push({ from: `${f}_g_top_left`, to: `${prev}_g_top_left`, weight: 90 });
      edges.push({ from: `${f}_a_east2`, to: `${prev}_a_east2`, weight: 90 });
    }

    // Corridors geometry
    const corridors: CorridorPolygon[] = [
      {
        id: `${f}_corr_a`,
        floor: fl,
        polygon: rotRect(110, 508, 995, 44, OX, OY, ANG).polygon,
        nodeIds: [
          `${f}_a_west`,
          `${f}_a_mid1`,
          `${f}_a_mid2`,
          `${f}_a_bridge`,
          `${f}_a_east1`,
          `${f}_a_east2`,
          `${f}_a_far`,
        ],
      },
      {
        id: `${f}_corr_bridge`,
        floor: fl,
        polygon: rotRect(592, 392, 36, 120, OX, OY, ANG).polygon,
        nodeIds: [`${f}_a_bridge`, `${f}_g_bot_mid`],
      },
      {
        id: `${f}_corr_g_left`,
        floor: fl,
        polygon: rotRect(442, 152, 24, 252, OX, OY, ANG).polygon,
        nodeIds: [`${f}_g_bot_left`, `${f}_g_mid_left`, `${f}_g_top_left`],
      },
      {
        id: `${f}_corr_g_bot`,
        floor: fl,
        polygon: rotRect(442, 380, 330, 24, OX, OY, ANG).polygon,
        nodeIds: [`${f}_g_bot_left`, `${f}_g_bot_mid`, `${f}_g_bot_right`],
      },
      {
        id: `${f}_corr_g_top`,
        floor: fl,
        polygon: rotRect(442, 144, 330, 24, OX, OY, ANG).polygon,
        nodeIds: [`${f}_g_top_left`, `${f}_g_top_mid`, `${f}_g_top_right`],
      },
      {
        id: `${f}_corr_g_right`,
        floor: fl,
        polygon: rotRect(748, 152, 24, 252, OX, OY, ANG).polygon,
        nodeIds: [`${f}_g_top_right`, `${f}_g_mid_right`, `${f}_g_bot_right`],
      },
      {
        id: `${f}_corr_v`,
        floor: fl,
        polygon: rotRect(916, 250, 28, 260, OX, OY, ANG).polygon,
        nodeIds: [`${f}_a_east2`, `${f}_v_mid`, `${f}_v_top`],
      },
    ];

    const gP = floorPrefixG[fl];
    const aP = floorPrefixA[fl];
    const vP = floorPrefixV[fl];

    const mkRoom = (
      id: string,
      name: string,
      lx: number,
      ly: number,
      lw: number,
      lh: number,
      corridorNode: string,
      doorX: number,
      doorY: number,
      poi?: PoiCategory,
      fontSize?: number
    ): MapRoom => {
      const { polygon, cx, cy } = rotRect(lx, ly, lw, lh, OX, OY, ANG);
      return {
        id,
        name,
        floor: fl,
        polygon,
        cx,
        cy,
        door: rp(doorX, doorY),
        corridorNode,
        poi,
        kind: poi ? 'poi' : 'room',
        fontSize,
      };
    };

    const rooms: MapRoom[] = [
      // Г-corpus left wing (outer side)
      mkRoom(`${f}_g19`, `${gP}19`, 376, 134, 66, 48, `${f}_g_top_left`, 442, 158),
      mkRoom(`${f}_g18`, `${gP}18`, 376, 182, 66, 36, `${f}_g_top_left`, 442, 200, undefined, 9),
      mkRoom(`${f}_g17`, `${gP}17`, 376, 218, 66, 46, `${f}_g_mid_left`, 442, 241),
      mkRoom(`${f}_g16`, `${gP}16`, 376, 264, 66, 26, `${f}_g_mid_left`, 442, 277, undefined, 8.5),
      mkRoom(`${f}_g15`, `${gP}15`, 376, 290, 66, 26, `${f}_g_mid_left`, 442, 303, undefined, 8.5),
      mkRoom(`${f}_g14`, `${gP}14`, 376, 316, 66, 44, `${f}_g_bot_left`, 442, 338),
      mkRoom(`${f}_g13`, `${gP}13`, 376, 360, 66, 26, `${f}_g_bot_left`, 442, 373, undefined, 8.5),
      mkRoom(`${f}_g12`, `${gP}12`, 376, 386, 66, 46, `${f}_g_bot_left`, 442, 404),
      mkRoom(`${f}_g10`, `${gP}10`, 376, 432, 82, 54, `${f}_g_bot_left`, 442, 404),

      // Г-corpus bottom inner & outer
      mkRoom(`${f}_g23`, `${gP}23`, 466, 332, 34, 48, `${f}_g_bot_left`, 483, 380, undefined, 8),
      mkRoom(`${f}_g24`, `${gP}24`, 500, 332, 34, 48, `${f}_g_bot_mid`, 517, 380, undefined, 8),
      mkRoom(`${f}_g25`, `${gP}25`, 534, 332, 34, 48, `${f}_g_bot_mid`, 551, 380, undefined, 8),
      mkRoom(`${f}_g26`, `${gP}26`, 568, 332, 56, 48, `${f}_g_bot_mid`, 596, 380),
      mkRoom(`${f}_g09`, `${gP}09`, 470, 404, 114, 72, `${f}_g_bot_mid`, 540, 404),
      mkRoom(`${f}_g_tm`, `Туалет М`, 640, 332, 44, 48, `${f}_g_bot_mid`, 662, 380, 'Туалет М', 8),
      mkRoom(`${f}_g_tw`, `Туалет Ж`, 684, 332, 44, 48, `${f}_g_bot_right`, 706, 380, 'Туалет Ж', 8),
      mkRoom(`${f}_g27`, `${gP}27`, 728, 332, 60, 48, `${f}_g_bot_right`, 750, 380),
      mkRoom(`${f}_g08`, `${gP}08`, 634, 404, 70, 72, `${f}_g_bot_mid`, 669, 404),
      mkRoom(`${f}_g07`, `${gP}07-1`, 704, 404, 84, 72, `${f}_g_bot_right`, 746, 404),

      // Г-corpus top wing
      mkRoom(`${f}_g22a`, `${gP}22-а`, 466, 94, 72, 50, `${f}_g_top_left`, 502, 144),
      mkRoom(`${f}_g22b`, `${gP}22-б`, 538, 94, 72, 50, `${f}_g_top_mid`, 574, 144),
      mkRoom(`${f}_g22v`, `${gP}22-в`, 610, 94, 72, 50, `${f}_g_top_mid`, 646, 144),
      mkRoom(`${f}_g02`, `${gP}02`, 682, 94, 86, 50, `${f}_g_top_right`, 725, 144),

      // Г-corpus right wing
      mkRoom(`${f}_g03`, `${gP}03`, 772, 144, 66, 58, `${f}_g_top_right`, 772, 173),
      mkRoom(`${f}_g04`, `${gP}04`, 772, 202, 66, 62, `${f}_g_mid_right`, 772, 233),
      mkRoom(`${f}_g05`, `${gP}05`, 772, 264, 66, 68, `${f}_g_mid_right`, 772, 298),

      // Main A-corridor rooms (below corridor)
      mkRoom(`${f}_a35`, `${aP}35`, 125, 552, 74, 52, `${f}_a_west`, 162, 552),
      mkRoom(`${f}_a17`, `${aP}17`, 199, 552, 76, 52, `${f}_a_west`, 237, 552),
      mkRoom(
        `${f}_a7`,
        fl === 1 ? 'А-10' : `А-${fl === 2 ? '7' : `${fl}07`}`,
        275,
        552,
        74,
        52,
        `${f}_a_mid1`,
        312,
        552
      ),
      mkRoom(`${f}_a16`, `${aP}16`, 349, 552, 68, 52, `${f}_a_mid1`, 383, 552),
      mkRoom(`${f}_a6`, fl === 2 ? 'А-6' : `${aP}06`, 417, 552, 66, 52, `${f}_a_mid1`, 450, 552),
      mkRoom(`${f}_a15`, `${aP}15`, 483, 552, 64, 52, `${f}_a_mid2`, 515, 552),
      mkRoom(`${f}_a5`, fl === 2 ? 'А-5' : `${aP}05`, 547, 552, 64, 52, `${f}_a_bridge`, 579, 552),
      mkRoom(`${f}_a_tm`, `Туалет М`, 611, 552, 52, 52, `${f}_a_bridge`, 637, 552, 'Туалет М', 8),
      mkRoom(`${f}_a14`, `${aP}14`, 663, 552, 68, 52, `${f}_a_east1`, 697, 552),
      mkRoom(`${f}_a14_1`, `${aP}14.1, ${aP}14.2`, 731, 552, 82, 52, `${f}_a_east1`, 772, 552, undefined, 8.5),

      // В-wing rooms (including schedule rooms В-206, В-317, В-401-1, В-401-2, И-202-б, ИВЦ-102/103/124/125)
      mkRoom(
        `${f}_v1`,
        fl === 4 ? 'В-401-1' : fl === 3 ? 'В-317' : fl === 2 ? 'В-206' : fl === 1 ? 'ИВЦ-102' : 'В-001',
        944,
        248,
        82,
        58,
        `${f}_v_top`,
        944,
        277
      ),
      mkRoom(
        `${f}_v2`,
        fl === 4 ? 'В-401-2' : fl === 3 ? 'В-318' : fl === 2 ? 'И-202-б' : fl === 1 ? 'ИВЦ-103' : 'В-002',
        944,
        306,
        82,
        58,
        `${f}_v_mid`,
        944,
        335
      ),
      mkRoom(
        `${f}_v3`,
        fl === 1 ? 'ИВЦ-124' : `${vP}12`,
        944,
        364,
        82,
        56,
        `${f}_v_mid`,
        944,
        392
      ),
      mkRoom(
        `${f}_v4`,
        fl === 1 ? 'ИВЦ-125' : `${vP}14`,
        944,
        420,
        82,
        56,
        `${f}_a_east2`,
        944,
        448
      ),
    ];

    // Special floor-specific POIs (exact locations matching live Pulse MIREA!)
    if (fl === 0) {
      rooms.push(
        mkRoom('v78_garderob', 'Гардеробная', 813, 552, 92, 64, `${f}_a_east1`, 855, 552, 'Гардероб', 9),
        mkRoom('v78_med', 'Медпункт', 1015, 552, 84, 52, `${f}_a_far`, 1055, 552, 'Медпункт', 9),
        mkRoom('v78_gym', 'Спортзал', 850, 150, 120, 74, `${f}_v_top`, 916, 250, 'Спортзал', 10)
      );
    }
    if (fl === 1) {
      rooms.push(
        mkRoom('v78_entry', 'Главный вход', 813, 552, 96, 60, `${f}_a_east1`, 860, 552, 'Вход', 9.5),
        mkRoom('v78_stolovaya', 'Столовая', 944, 552, 110, 62, `${f}_a_east2`, 990, 552, 'Столовая', 10),
        mkRoom('proj-zone', 'Проектная зона В-78', 846, 248, 70, 96, `${f}_v_top`, 916, 290, 'Техно-коворкинг', 8.5)
      );
    }
    if (fl === 2) {
      rooms.push(
        mkRoom('v78_bufet', 'Буфет', 813, 552, 86, 52, `${f}_a_east1`, 855, 552, 'Столовая', 10),
        mkRoom('v78_garderob_2', 'Гардеробная', 813, 624, 86, 62, `${f}_a_east1`, 855, 552, 'Гардероб', 8.5),
        mkRoom('v78_cowork', 'Техно-коворкинг', 944, 552, 118, 56, `${f}_a_east2`, 995, 552, 'Техно-коворкинг', 9)
      );
    }
    if (fl === 3) {
      rooms.push(
        mkRoom('v78_cowork_3', 'Техно-коворкинг Г-4', 813, 552, 108, 52, `${f}_a_east1`, 865, 552, 'Техно-коворкинг', 8.5)
      );
    }
    if (fl === 4) {
      rooms.push(
        mkRoom('v78_caf_4', 'Кофейня 4 этаж', 813, 552, 96, 52, `${f}_a_east1`, 860, 552, 'Столовая', 9)
      );
    }

    const stairsIcons = [
      { x: rp(610, 530)[0], y: rp(610, 530)[1] },
      { x: rp(610, 392)[0], y: rp(610, 392)[1] },
      { x: rp(454, 156)[0], y: rp(454, 156)[1] },
      { x: rp(930, 530)[0], y: rp(930, 530)[1] },
    ];

    floorPlans[fl] = { floor: fl, corridors, rooms, stairsIcons };
  }

  return {
    id: 'v78',
    title: 'Вернадского 78',
    shortTitle: 'В-78',
    defaultFloor: 2,
    floors,
    viewBox: [0, 0, 1200, 760],
    nodes,
    edges,
    floorPlans,
  };
}

// ============================================================================
// CAMPUS 2: Вернадского 86 (МИТХТ — L/M/T wings)
// ============================================================================
function buildV86(): CampusMapData {
  const floors = [3, 2, 1, 0];
  const nodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];
  const floorPlans: Record<number, FloorPlan> = {};

  for (const fl of floors) {
    const f = `f${fl}`;
    const localNodes: [string, number, number, boolean?][] = [
      [`${f}_l`, 260, 390],
      [`${f}_c`, 580, 390, true],
      [`${f}_r`, 900, 390, true],
      [`${f}_n`, 580, 210],
      [`${f}_s`, 580, 560],
    ];
    for (const [id, x, y, isStairs] of localNodes) {
      nodes.push({ id, floor: fl, x, y, isStairs });
    }
    edges.push(
      { from: `${f}_l`, to: `${f}_c` },
      { from: `${f}_c`, to: `${f}_r` },
      { from: `${f}_c`, to: `${f}_n` },
      { from: `${f}_c`, to: `${f}_s` }
    );
    if (fl > 0) {
      edges.push(
        { from: `${f}_c`, to: `f${fl - 1}_c`, weight: 90 },
        { from: `${f}_r`, to: `f${fl - 1}_r`, weight: 90 }
      );
    }

    const mk = (
      id: string,
      name: string,
      x: number,
      y: number,
      w: number,
      h: number,
      corridorNode: string,
      dx: number,
      dy: number,
      poi?: PoiCategory
    ): MapRoom => ({
      id,
      name,
      floor: fl,
      polygon: rectPoly(x, y, w, h),
      cx: x + w / 2,
      cy: y + h / 2,
      door: [dx, dy],
      corridorNode,
      poi,
      kind: poi ? 'poi' : 'room',
    });

    const p = fl;
    const rooms: MapRoom[] = [
      mk(`${f}_l1`, `Л-${p}10`, 160, 290, 110, 80, `${f}_l`, 215, 370),
      mk(`${f}_l2`, `Л-${p}12`, 270, 290, 110, 80, `${f}_l`, 325, 370),
      mk(`${f}_l3`, `Л-${p}04`, 380, 290, 110, 80, `${f}_c`, 435, 370),
      mk(`${f}_m1`, `М-${p}01`, 650, 290, 120, 80, `${f}_c`, 710, 370),
      mk(`${f}_m2`, `М-${p}05`, 770, 290, 120, 80, `${f}_r`, 830, 370),
      mk(`${f}_t1`, `Т-${p}02`, 160, 412, 130, 80, `${f}_l`, 225, 412),
      mk(`${f}_t2`, `Т-${p}08`, 290, 412, 130, 80, `${f}_l`, 355, 412),
      mk(`${f}_tm`, 'Туалет М', 650, 412, 70, 80, `${f}_c`, 685, 412, 'Туалет М'),
      mk(`${f}_tw`, 'Туалет Ж', 720, 412, 70, 80, `${f}_r`, 755, 412, 'Туалет Ж'),
      mk(`${f}_n1`, `К-${p}15`, 490, 140, 180, 62, `${f}_n`, 580, 202),
    ];
    if (fl === 1) {
      rooms.push(
        mk('v86_entry', 'Главный вход', 500, 560, 160, 68, `${f}_s`, 580, 560, 'Вход'),
        mk('v86_cafe', 'Столовая МИТХТ', 790, 412, 160, 80, `${f}_r`, 870, 412, 'Столовая')
      );
    }
    if (fl === 0) {
      rooms.push(
        mk('v86_gard', 'Гардероб', 500, 560, 160, 68, `${f}_s`, 580, 560, 'Гардероб'),
        mk('v86_med', 'Медпункт', 790, 412, 130, 80, `${f}_r`, 855, 412, 'Медпункт')
      );
    }

    floorPlans[fl] = {
      floor: fl,
      corridors: [
        {
          id: `${f}_c_h`,
          floor: fl,
          polygon: rectPoly(150, 370, 820, 42),
          nodeIds: [`${f}_l`, `${f}_c`, `${f}_r`],
        },
        {
          id: `${f}_c_v`,
          floor: fl,
          polygon: rectPoly(560, 198, 40, 368),
          nodeIds: [`${f}_n`, `${f}_c`, `${f}_s`],
        },
      ],
      rooms,
      stairsIcons: [
        { x: 580, y: 390 },
        { x: 900, y: 390 },
      ],
    };
  }

  return {
    id: 'v86',
    title: 'Вернадского 86',
    shortTitle: 'В-86',
    defaultFloor: 1,
    floors,
    viewBox: [0, 0, 1140, 720],
    nodes,
    edges,
    floorPlans,
  };
}

// ============================================================================
// CAMPUS 3: Малая Пироговская 1 (Historical U-shaped building)
// ============================================================================
function buildMP1(): CampusMapData {
  const floors = [3, 2, 1, 0];
  const nodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];
  const floorPlans: Record<number, FloorPlan> = {};

  for (const fl of floors) {
    const f = `f${fl}`;
    const localNodes: [string, number, number, boolean?][] = [
      [`${f}_tl`, 260, 220],
      [`${f}_bl`, 260, 480, true],
      [`${f}_bc`, 570, 480, true],
      [`${f}_br`, 880, 480],
      [`${f}_tr`, 880, 220],
    ];
    for (const [id, x, y, isStairs] of localNodes) {
      nodes.push({ id, floor: fl, x, y, isStairs });
    }
    edges.push(
      { from: `${f}_tl`, to: `${f}_bl` },
      { from: `${f}_bl`, to: `${f}_bc` },
      { from: `${f}_bc`, to: `${f}_br` },
      { from: `${f}_br`, to: `${f}_tr` }
    );
    if (fl > 0) {
      edges.push(
        { from: `${f}_bl`, to: `f${fl - 1}_bl`, weight: 90 },
        { from: `${f}_bc`, to: `f${fl - 1}_bc`, weight: 90 }
      );
    }

    const mk = (
      id: string,
      name: string,
      x: number,
      y: number,
      w: number,
      h: number,
      corridorNode: string,
      dx: number,
      dy: number,
      poi?: PoiCategory
    ): MapRoom => ({
      id,
      name,
      floor: fl,
      polygon: rectPoly(x, y, w, h),
      cx: x + w / 2,
      cy: y + h / 2,
      door: [dx, dy],
      corridorNode,
      poi,
      kind: poi ? 'poi' : 'room',
    });

    const p = fl;
    const rooms: MapRoom[] = [
      mk(`${f}_mp1`, `МП-${p}01`, 140, 170, 100, 95, `${f}_tl`, 240, 217),
      mk(`${f}_mp2`, `МП-${p}03`, 140, 265, 100, 95, `${f}_tl`, 240, 312),
      mk(`${f}_mp3`, `МП-${p}05`, 140, 360, 100, 95, `${f}_bl`, 240, 407),
      mk(`${f}_mp4`, `МП-${p}10`, 330, 502, 130, 82, `${f}_bl`, 395, 502),
      mk(`${f}_mp5`, `МП-${p}12`, 460, 502, 130, 82, `${f}_bc`, 525, 502),
      mk(`${f}_mp6`, `МП-${p}14`, 590, 502, 130, 82, `${f}_bc`, 655, 502),
      mk(`${f}_mp7`, `МП-${p}20`, 900, 170, 110, 95, `${f}_tr`, 900, 217),
      mk(`${f}_mp8`, `МП-${p}22`, 900, 265, 110, 95, `${f}_tr`, 900, 312),
      mk(`${f}_tm`, 'Туалет М', 900, 360, 110, 55, `${f}_br`, 900, 387, 'Туалет М'),
      mk(`${f}_tw`, 'Туалет Ж', 900, 415, 110, 55, `${f}_br`, 900, 442, 'Туалет Ж'),
    ];
    if (fl === 1) {
      rooms.push(
        mk('mp1_entry', 'Вход МП-1', 490, 382, 160, 76, `${f}_bc`, 570, 458, 'Вход'),
        mk('mp1_cafe', 'Буфет МП-1', 720, 502, 130, 82, `${f}_br`, 785, 502, 'Столовая')
      );
    }
    if (fl === 0) {
      rooms.push(mk('mp1_gard', 'Гардероб', 490, 382, 160, 76, `${f}_bc`, 570, 458, 'Гардероб'));
    }

    floorPlans[fl] = {
      floor: fl,
      corridors: [
        { id: `${f}_cl`, floor: fl, polygon: rectPoly(240, 170, 40, 332), nodeIds: [`${f}_tl`, `${f}_bl`] },
        { id: `${f}_cb`, floor: fl, polygon: rectPoly(240, 458, 660, 44), nodeIds: [`${f}_bl`, `${f}_bc`, `${f}_br`] },
        { id: `${f}_cr`, floor: fl, polygon: rectPoly(860, 170, 40, 332), nodeIds: [`${f}_br`, `${f}_tr`] },
      ],
      rooms,
      stairsIcons: [
        { x: 260, y: 480 },
        { x: 570, y: 480 },
      ],
    };
  }

  return {
    id: 'mp1',
    title: 'Малая Пироговская 1',
    shortTitle: 'МП-1',
    defaultFloor: 1,
    floors,
    viewBox: [0, 0, 1140, 700],
    nodes,
    edges,
    floorPlans,
  };
}

// ============================================================================
// CAMPUS 4: Стромынка 20 (СГ-22 — 6 floors)
// ============================================================================
function buildSG22(): CampusMapData {
  const floors = [6, 5, 4, 3, 2, 1];
  const nodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];
  const floorPlans: Record<number, FloorPlan> = {};

  for (const fl of floors) {
    const f = `f${fl}`;
    const localNodes: [string, number, number, boolean?][] = [
      [`${f}_w`, 240, 360],
      [`${f}_c`, 570, 360, true],
      [`${f}_e`, 900, 360, true],
    ];
    for (const [id, x, y, isStairs] of localNodes) {
      nodes.push({ id, floor: fl, x, y, isStairs });
    }
    edges.push({ from: `${f}_w`, to: `${f}_c` }, { from: `${f}_c`, to: `${f}_e` });
    if (fl > 1) {
      edges.push(
        { from: `${f}_c`, to: `f${fl - 1}_c`, weight: 90 },
        { from: `${f}_e`, to: `f${fl - 1}_e`, weight: 90 }
      );
    }

    const mk = (
      id: string,
      name: string,
      x: number,
      y: number,
      w: number,
      h: number,
      corridorNode: string,
      dx: number,
      dy: number,
      poi?: PoiCategory
    ): MapRoom => ({
      id,
      name,
      floor: fl,
      polygon: rectPoly(x, y, w, h),
      cx: x + w / 2,
      cy: y + h / 2,
      door: [dx, dy],
      corridorNode,
      poi,
      kind: poi ? 'poi' : 'room',
    });

    const base = fl * 100;
    const rooms: MapRoom[] = [
      mk(`${f}_r1`, `${base + 1}`, 160, 230, 125, 108, `${f}_w`, 222, 338),
      mk(`${f}_r2`, `${base + 2}`, 285, 230, 125, 108, `${f}_w`, 347, 338),
      mk(`${f}_r4`, `${base + 4}`, 410, 230, 135, 108, `${f}_c`, 477, 338),
      mk(`${f}_r6`, `${base + 6}`, 585, 230, 145, 108, `${f}_c`, 657, 338),
      mk(`${f}_r8`, `${base + 8}`, 730, 230, 140, 108, `${f}_e`, 800, 338),
      mk(`${f}_r3`, `${base + 3}`, 160, 382, 135, 108, `${f}_w`, 227, 382),
      mk(`${f}_r5`, `${base + 5}`, 295, 382, 135, 108, `${f}_w`, 362, 382),
      mk(`${f}_tm`, 'Туалет М', 660, 382, 80, 108, `${f}_c`, 700, 382, 'Туалет М'),
      mk(`${f}_tw`, 'Туалет Ж', 740, 382, 80, 108, `${f}_e`, 780, 382, 'Туалет Ж'),
    ];
    if (fl === 1) {
      rooms.push(
        mk('sg_entry', 'Вход Стромынка 20', 430, 382, 150, 108, `${f}_c`, 505, 382, 'Вход'),
        mk('sg_cafe', 'Столовая', 820, 382, 145, 108, `${f}_e`, 892, 382, 'Столовая'),
        mk('sg_gard', 'Гардероб', 870, 230, 120, 108, `${f}_e`, 930, 338, 'Гардероб')
      );
    }

    floorPlans[fl] = {
      floor: fl,
      corridors: [
        {
          id: `${f}_c`,
          floor: fl,
          polygon: rectPoly(150, 338, 845, 44),
          nodeIds: [`${f}_w`, `${f}_c`, `${f}_e`],
        },
      ],
      rooms,
      stairsIcons: [
        { x: 570, y: 360 },
        { x: 900, y: 360 },
      ],
    };
  }

  return {
    id: 'sg22',
    title: 'Стромынка 20',
    shortTitle: 'С-20',
    defaultFloor: 2,
    floors,
    viewBox: [0, 0, 1140, 700],
    nodes,
    edges,
    floorPlans,
  };
}

export const CAMPUS_MAPS: Record<string, CampusMapData> = {
  v78: buildV78(),
  v86: buildV86(),
  mp1: buildMP1(),
  sg22: buildSG22(),
};

export const CAMPUS_LIST = Object.values(CAMPUS_MAPS);

export function getAllCampusRooms(campus: CampusMapData): MapRoom[] {
  const out: MapRoom[] = [];
  for (const fl of campus.floors) {
    const plan = campus.floorPlans[fl];
    if (plan) out.push(...plan.rooms);
  }
  return out;
}

export function findRoomByQuery(campus: CampusMapData, q: string): MapRoom | null {
  const norm = q.trim().toLowerCase();
  if (!norm) return null;
  const all = getAllCampusRooms(campus);
  return (
    all.find((r) => r.id.toLowerCase() === norm || r.name.toLowerCase() === norm) ||
    all.find((r) => r.name.toLowerCase().includes(norm)) ||
    null
  );
}

// ============================================================================
// Multi-floor Dijkstra Shortest Path Engine
// ============================================================================
export interface RouteStep {
  floor: number;
  points: [number, number][];
  corridorNodeIds: string[];
  waypoints: string[];
}

export interface ComputedRoute {
  from: MapRoom;
  to: MapRoom;
  steps: RouteStep[];
  totalDistance: number;
}

export function computeRoute(
  campus: CampusMapData,
  fromRoom: MapRoom,
  toRoom: MapRoom
): ComputedRoute | null {
  if (fromRoom.id === toRoom.id) {
    return {
      from: fromRoom,
      to: toRoom,
      steps: [
        {
          floor: fromRoom.floor,
          points: [[fromRoom.cx, fromRoom.cy]],
          corridorNodeIds: [],
          waypoints: [fromRoom.name],
        },
      ],
      totalDistance: 0,
    };
  }

  const nodeMap = new Map<string, GraphNode>();
  for (const n of campus.nodes) nodeMap.set(n.id, n);

  const adj = new Map<string, { to: string; w: number }[]>();
  for (const n of campus.nodes) adj.set(n.id, []);
  for (const e of campus.edges) {
    const a = nodeMap.get(e.from);
    const b = nodeMap.get(e.to);
    if (!a || !b) continue;
    const w = e.weight ?? Math.hypot(a.x - b.x, a.y - b.y);
    adj.get(e.from)!.push({ to: e.to, w });
    adj.get(e.to)!.push({ to: e.from, w });
  }

  const dist = new Map<string, number>();
  const prev = new Map<string, string | null>();
  const visited = new Set<string>();

  for (const n of campus.nodes) {
    dist.set(n.id, Infinity);
    prev.set(n.id, null);
  }
  dist.set(fromRoom.corridorNode, 0);

  while (visited.size < campus.nodes.length) {
    let u: string | null = null;
    let best = Infinity;
    for (const [id, d] of dist.entries()) {
      if (!visited.has(id) && d < best) {
        best = d;
        u = id;
      }
    }
    if (!u || best === Infinity) break;
    if (u === toRoom.corridorNode) break;
    visited.add(u);

    for (const edge of adj.get(u) || []) {
      if (visited.has(edge.to)) continue;
      const alt = best + edge.w;
      if (alt < (dist.get(edge.to) ?? Infinity)) {
        dist.set(edge.to, alt);
        prev.set(edge.to, u);
      }
    }
  }

  const pathIds: string[] = [];
  let cur: string | null = toRoom.corridorNode;
  while (cur) {
    pathIds.unshift(cur);
    cur = prev.get(cur) ?? null;
  }
  if (pathIds[0] !== fromRoom.corridorNode) return null;

  // Group path nodes by floor segments
  const steps: RouteStep[] = [];
  let currentFloor: number | null = null;
  let currentNodes: GraphNode[] = [];

  const flushSegment = (isFirst: boolean, isLast: boolean) => {
    if (currentFloor === null || currentNodes.length === 0) return;
    const pts: [number, number][] = [];
    const waypoints: string[] = [];

    if (isFirst) {
      pts.push([fromRoom.cx, fromRoom.cy], fromRoom.door);
      waypoints.push(fromRoom.name);
    } else {
      waypoints.push('Лестница');
    }

    waypoints.push('Коридор');
    for (const n of currentNodes) {
      pts.push([n.x, n.y]);
    }

    if (isLast) {
      pts.push(toRoom.door, [toRoom.cx, toRoom.cy]);
      waypoints.push(toRoom.name);
    } else {
      waypoints.push('Лестница');
    }

    steps.push({
      floor: currentFloor,
      points: pts,
      corridorNodeIds: currentNodes.map((n) => n.id),
      waypoints,
    });
  };

  const segments: { floor: number; nodes: GraphNode[] }[] = [];
  for (const id of pathIds) {
    const n = nodeMap.get(id)!;
    if (currentFloor === null || n.floor !== currentFloor) {
      if (currentNodes.length > 0 && currentFloor !== null) {
        segments.push({ floor: currentFloor, nodes: currentNodes });
      }
      currentFloor = n.floor;
      currentNodes = [n];
    } else {
      currentNodes.push(n);
    }
  }
  if (currentNodes.length > 0 && currentFloor !== null) {
    segments.push({ floor: currentFloor, nodes: currentNodes });
  }

  segments.forEach((seg, idx) => {
    currentFloor = seg.floor;
    currentNodes = seg.nodes;
    flushSegment(idx === 0, idx === segments.length - 1);
  });

  return {
    from: fromRoom,
    to: toRoom,
    steps,
    totalDistance: dist.get(toRoom.corridorNode) ?? 0,
  };
}

export function findNearestPoiRoom(
  campus: CampusMapData,
  fromRoom: MapRoom,
  category: PoiCategory
): MapRoom | null {
  const candidates = getAllCampusRooms(campus).filter((r) => r.poi === category);
  if (candidates.length === 0) return null;
  let bestRoom: MapRoom | null = null;
  let bestDist = Infinity;
  for (const cand of candidates) {
    const route = computeRoute(campus, fromRoom, cand);
    if (route && route.totalDistance < bestDist) {
      bestDist = route.totalDistance;
      bestRoom = cand;
    }
  }
  return bestRoom || candidates[0];
}
