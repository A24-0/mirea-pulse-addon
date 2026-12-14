import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AimOutlined,
  ArrowLeftOutlined,
  CheckOutlined,
  CloseOutlined,
  DownOutlined,
  ExpandOutlined,
  FullscreenExitOutlined,
  LinkOutlined,
  LoadingOutlined,
  MinusOutlined,
  PlusOutlined,
  SearchOutlined,
  SwapOutlined,
  UpOutlined,
} from '@ant-design/icons';
import {
  buildRoundedRoutePath,
  ComputedCampusRoute,
  computeCampusRoute,
  findNearestPoiRoom,
  findRoomByDeepLink,
  loadCampusMap,
  MapBBox,
  MapIconDef,
  MapPoint,
  ParsedCampus,
  ParsedFloor,
  ParsedRoom,
  PULSE_CAMPUSES,
  QUICK_POI_ITEMS,
  QuickPoiType,
  resolveCampusId,
  RouteLeg,
  searchCampusRooms,
} from '../utils/pulseMapEngine';

interface MapViewProps {
  isMobile?: boolean;
  initialCampus?: string;
  initialRoom?: string;
  initialFrom?: string;
  initialTo?: string;
  onBack?: () => void;
  onUrlSync?: (params: { campus: string; room?: string; from?: string; to?: string }) => void;
}

interface CameraBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

function fitBBoxToContainer(
  bbox: MapBBox,
  containerW: number,
  containerH: number,
  padRatio = 0.08,
  extraBottomRatio = 0
): CameraBox {
  const aspect = Math.max(0.3, containerW / Math.max(1, containerH));
  // Reserve extra top clearance so the floating campus/search toolbar never overlaps the top wing
  const topPad = bbox.height * Math.max(padRatio + 0.08, 0.15);
  const bottomPad = bbox.height * (padRatio + extraBottomRatio);
  const sidePad = bbox.width * padRatio;
  const paddedW = bbox.width + sidePad * 2;
  const paddedH = bbox.height + topPad + bottomPad;
  const cx = (bbox.minX + bbox.maxX) / 2;
  const cy = (bbox.minY - topPad + (bbox.maxY + bottomPad)) / 2;

  let w = paddedW;
  let h = paddedH;
  if (w / h > aspect) {
    h = w / aspect;
  } else {
    w = h * aspect;
  }
  return { x: cx - w / 2, y: cy - h / 2, w, h };
}

interface FloorGeometryProps {
  floor: ParsedFloor;
  icons: Record<string, MapIconDef>;
  selectedRoomId: string | null;
  startRoomId: string | null;
  routeRoomIds: Set<string>;
  endpointRoomIds: Set<string>;
  activeLeg: RouteLeg | null;
  dimmedLegs: RouteLeg[];
  cameraWidth: number;
  onRoomClick: (room: ParsedRoom) => void;
  onPortalSwitch: (targetLayerId: string) => void;
}

const FloorSvgLayers = React.memo<FloorGeometryProps>(
  ({
    floor,
    icons,
    selectedRoomId,
    startRoomId,
    routeRoomIds,
    endpointRoomIds,
    activeLeg,
    dimmedLegs,
    cameraWidth,
    onRoomClick,
    onPortalSwitch,
  }) => {
    const filterId = useMemo(() => `pmap-route-shadow-${floor.layerId}`, [floor.layerId]);

    // Scale factor: SVG world units per screen pixel (at ~900px viewport)
    const unit = cameraWidth / 900;
    const strokeHalo = Math.max(30, unit * 7);
    const strokeRoute = Math.max(13, unit * 3);
    const dotRadius = Math.max(19, unit * 4.8);
    const dotStroke = Math.max(6, unit * 1.6);

    // Pulse exact maxLabelSize: Math.min(120, Math.min(w + 200, h + 200) * 0.045)
    const maxLabelSize = Math.min(
      120,
      Math.min(floor.bbox.width + 200, floor.bbox.height + 200) * 0.045
    );

    // Group rooms by nestingDepth (Pulse oit algorithm) so nested rooms always sit above outer halls
    const roomsByDepth = useMemo(() => {
      const groups: ParsedRoom[][] = [];
      for (const r of floor.rooms) {
        const d = r.nestingDepth || 0;
        if (!groups[d]) groups[d] = [];
        groups[d].push(r);
      }
      return groups;
    }, [floor.rooms]);

    const highlightedRoomOutlines = useMemo(
      () =>
        floor.rooms.filter(
          (r) => r.id === selectedRoomId || (endpointRoomIds.has(r.id) && r.id !== startRoomId)
        ),
      [floor.rooms, selectedRoomId, endpointRoomIds, startRoomId]
    );

    const badgedPortalId = activeLeg?.transitionAfter?.portalId;

    return (
      <>
        {/* 1 & 2. Rooms & Corridors rendered layer-by-layer by polygon nesting depth (exact Pulse Ist) */}
        {roomsByDepth.map((depthRooms, depthIdx) => {
          if (!depthRooms || depthRooms.length === 0) return null;
          return (
            <g key={`depth-${depthIdx}`} className="pmap-layer-depth">
              {depthRooms.map((r) => {
                const isSelected = selectedRoomId === r.id;
                const isEndpoint = endpointRoomIds.has(r.id);
                const isStart = r.id === startRoomId && isEndpoint;
                const isOnRoute = routeRoomIds.has(r.id);

                if (!r.isNamed) {
                  return (
                    <path
                      key={r.id}
                      d={r.pathD}
                      fillRule="evenodd"
                      className={`pmap-corridor ${isOnRoute ? 'is-route' : ''}`}
                    />
                  );
                }

                return (
                  <g
                    key={r.id}
                    className="pmap-room-group"
                    role="button"
                    aria-label={`Помещение ${r.name}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onRoomClick(r);
                    }}
                  >
                    <path
                      d={r.pathD}
                      fillRule="evenodd"
                      className={[
                        'pmap-room-poly',
                        r.mainEntrance ? 'is-entrance' : '',
                        isStart ? 'is-route-start' : '',
                        isSelected || (isEndpoint && !isStart) ? 'is-selected' : '',
                        isOnRoute && !isEndpoint ? 'is-on-route' : '',
                      ]
                        .filter(Boolean)
                        .join(' ')}
                    />
                  </g>
                );
              })}
            </g>
          );
        })}

        {/* 2b. Thick primary blue outline around selected / destination room (exact Pulse Ust: strokeWidth 17) */}
        {highlightedRoomOutlines.length > 0 && (
          <g className="pmap-layer-selection-outline" style={{ pointerEvents: 'none' }}>
            {highlightedRoomOutlines.map((r) => (
              <path
                key={`sel-${r.id}`}
                d={r.pathD}
                fill="none"
                strokeLinejoin="round"
                className="pmap-selection-stroke"
              />
            ))}
          </g>
        )}

        {/* 3. Doors punched directly out of wall strokes (exact Pulse Nst: strokeWidth = wallThickness + 2) */}
        <g className="pmap-layer-doors" style={{ pointerEvents: 'none' }}>
          {floor.doors.map((d) => {
            const half = d.width / 2;
            const dx = Math.cos(d.angle) * half;
            const dy = Math.sin(d.angle) * half;
            return (
              <line
                key={d.id}
                x1={d.position.x - dx}
                y1={d.position.y - dy}
                x2={d.position.x + dx}
                y2={d.position.y + dy}
                className={`pmap-door-line ${d.closed ? 'is-closed' : ''}`}
              />
            );
          })}
        </g>

        {/* 4. Architectural staircase portals with treads & directional arrow (exact Pulse Wst) */}
        <g className="pmap-layer-portals">
          {floor.portals.map((p) => {
            const o = p.width * 0.5;
            const s = o / 2;
            const sw = Math.max(1, o * 0.05);
            const labelSize = p.width * 0.28;
            const isUp = p.targetFloorNumber > p.floorNumber;
            const isHighlighted = badgedPortalId === p.id;
            const treadD = [1, 2, 3, 4]
              .map((idx) => {
                const y = -s + (o / 5) * idx;
                return `M ${-s} ${y} L ${s} ${y}`;
              })
              .join(' ');
            const arrowD = isUp
              ? `M 0 ${-s * 0.5} L ${s * 0.32} ${s * 0.1} L ${-s * 0.32} ${s * 0.1} Z`
              : `M 0 ${s * 0.5} L ${s * 0.32} ${-s * 0.1} L ${-s * 0.32} ${-s * 0.1} Z`;
            const showCaption = !isHighlighted && labelSize / Math.max(0.01, unit) >= 4.2;

            return (
              <g
                key={p.id}
                className="pmap-portal-marker"
                role="button"
                aria-label={`Лестница на ${p.targetFloorTitle}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onPortalSwitch(p.targetLayerId);
                }}
              >
                <g transform={`translate(${p.position.x} ${p.position.y}) rotate(${p.rotation})`}>
                  {isHighlighted && (
                    <rect
                      x={-s - o * 0.18}
                      y={-s - o * 0.18}
                      width={o + o * 0.36}
                      height={o + o * 0.36}
                      rx={o * 0.26}
                      fill="none"
                      strokeWidth={sw * 2}
                      className="pmap-portal-highlight"
                    />
                  )}
                  <rect
                    x={-s}
                    y={-s}
                    width={o}
                    height={o}
                    rx={o * 0.08}
                    strokeWidth={sw}
                    className="pmap-portal-box"
                  />
                  <path d={treadD} strokeWidth={sw * 0.7} className="pmap-portal-treads" />
                  <path d={arrowD} className="pmap-portal-arrow" />
                </g>
                {showCaption && (
                  <text
                    x={p.position.x}
                    y={p.position.y + s + labelSize}
                    fontSize={labelSize}
                    textAnchor="middle"
                    strokeWidth={labelSize * 0.18}
                    paintOrder="stroke"
                    className="pmap-portal-caption"
                  >
                    {p.targetFloorTitle}
                  </text>
                )}
              </g>
            );
          })}
        </g>

        {/* 5. Room labels & icons — exact Pulse wst() inscribed-circle formula (zero overlap!) */}
        <g className="pmap-layer-labels" style={{ pointerEvents: 'none' }}>
          {floor.rooms.map((r) => {
            if (!r.isNamed) return null;
            // Hide underlying label when a floating endpoint badge covers this room (Pulse hiddenRoomIds)
            if (endpointRoomIds.has(r.id)) return null;

            const icon = r.iconId ? icons[r.iconId] : undefined;
            const len = r.name.length || 1;
            const rad = r.labelRadius;
            let fontSize = maxLabelSize;
            let textDy = 0;
            let iconSize = 0;
            let iconDy = 0;

            if (icon) {
              const s =
                rad > 0
                  ? Math.min(
                      maxLabelSize,
                      (0.9 * rad) / Math.hypot(Math.max(1.6, 0.6 * len) / 2, 2.85 / 2)
                    )
                  : maxLabelSize;
              fontSize = s;
              iconSize = 1.6 * s;
              const totalH = iconSize + 0.25 * s + s;
              textDy = totalH / 2 - s / 2;
              iconDy = -totalH / 2 + iconSize / 2;
            } else {
              const s = rad > 0 ? (0.9 * rad) / Math.sqrt((0.3 * len) ** 2 + 0.25) : maxLabelSize;
              fontSize = Math.min(maxLabelSize, s);
            }

            const screenPx = fontSize / Math.max(0.01, unit);
            const isSelected = selectedRoomId === r.id;
            if (!isSelected && screenPx < 2.6 && iconSize / Math.max(0.01, unit) < 5) {
              return null;
            }

            return (
              <g key={`lbl-${r.id}`}>
                {icon && iconSize / Math.max(0.01, unit) >= 4.5 && (
                  <g
                    transform={`translate(${r.center.x - iconSize / 2}, ${
                      r.center.y + iconDy - iconSize / 2
                    }) scale(${iconSize / icon.box[2]})`}
                  >
                    {icon.parts.map((part, pIdx) => (
                      <path
                        key={pIdx}
                        d={part.d}
                        fillRule={part.rule}
                        className={`pmap-poi-glyph ${r.mainEntrance ? 'is-entrance' : ''}`}
                      />
                    ))}
                  </g>
                )}
                {r.name && screenPx >= 2.6 && (
                  <text
                    x={r.center.x}
                    y={r.center.y + textDy}
                    textAnchor="middle"
                    dominantBaseline="central"
                    fontSize={fontSize}
                    className={`pmap-room-label ${isSelected ? 'is-selected' : ''}`}
                  >
                    {r.name}
                  </text>
                )}
              </g>
            );
          })}
        </g>

        {/* 6. Dimmed route legs on this floor */}
        {dimmedLegs.map((leg, i) =>
          leg.waypoints.length >= 2 ? (
            <path
              key={`dim-${i}`}
              d={buildRoundedRoutePath(leg.waypoints, 70)}
              fill="none"
              stroke="rgba(22, 104, 220, 0.35)"
              strokeWidth={strokeRoute * 0.85}
              strokeLinecap="round"
              strokeLinejoin="round"
              style={{ pointerEvents: 'none' }}
            />
          ) : null
        )}

        {/* 7. Active floor route with rounded Bezier corners & drop shadow (exact Pulse Hst) */}
        {activeLeg && activeLeg.waypoints.length >= 2 && (() => {
          const dPath = buildRoundedRoutePath(activeLeg.waypoints, 70);
          const startPt = activeLeg.waypoints[0];
          const endPt = activeLeg.waypoints[activeLeg.waypoints.length - 1];
          return (
            <g className="pmap-layer-route" style={{ pointerEvents: 'none' }}>
              <defs>
                <filter id={filterId} x="-40%" y="-40%" width="180%" height="180%">
                  <feDropShadow dx="0" dy="4" stdDeviation="6" floodColor="#000000" floodOpacity="0.28" />
                </filter>
              </defs>
              <path
                d={dPath}
                fill="none"
                stroke="#1668dc"
                strokeOpacity={0.25}
                strokeWidth={strokeHalo}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <path
                d={dPath}
                fill="none"
                stroke="#1668dc"
                strokeWidth={strokeRoute}
                strokeLinecap="round"
                strokeLinejoin="round"
                filter={`url(#${filterId})`}
              />
              {/* Start endpoint dot */}
              <circle
                cx={startPt.x}
                cy={startPt.y}
                r={dotRadius}
                fill="#1668dc"
                stroke="#ffffff"
                strokeWidth={dotStroke}
              />
              {/* End endpoint dot */}
              <circle
                cx={endPt.x}
                cy={endPt.y}
                r={dotRadius}
                fill="#ffffff"
                stroke="#1668dc"
                strokeWidth={dotStroke}
              />
            </g>
          );
        })()}
      </>
    );
  }
);

export const MapView: React.FC<MapViewProps> = ({
  isMobile = false,
  initialCampus,
  initialRoom,
  initialFrom,
  initialTo,
  onBack,
  onUrlSync,
}) => {
  const [campusId, setCampusId] = useState<string>(() => resolveCampusId(initialCampus));
  const [campus, setCampus] = useState<ParsedCampus | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [layerId, setLayerId] = useState<string>('floor-2');
  const [selectedRoom, setSelectedRoom] = useState<ParsedRoom | null>(null);

  // Route state
  const [routeOpen, setRouteOpen] = useState<boolean>(Boolean(initialFrom || initialTo));
  const [fromRoom, setFromRoom] = useState<ParsedRoom | null>(null);
  const [toRoom, setToRoom] = useState<ParsedRoom | null>(null);
  const [nearestPoiLabel, setNearestPoiLabel] = useState<QuickPoiType | null>(null);
  const [activeLegIdx, setActiveLegIdx] = useState<number>(0);
  const [mobileStepsExpanded, setMobileStepsExpanded] = useState<boolean>(false);

  // Search inputs
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [searchOpen, setSearchOpen] = useState<boolean>(false);
  const [fromQuery, setFromQuery] = useState<string>('');
  const [fromDropdownOpen, setFromDropdownOpen] = useState<boolean>(false);
  const [toQuery, setToQuery] = useState<string>('');
  const [toDropdownOpen, setToDropdownOpen] = useState<boolean>(false);

  // UI chrome
  const [campusMenuOpen, setCampusMenuOpen] = useState<boolean>(false);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [copiedToast, setCopiedToast] = useState<boolean>(false);

  // Camera viewBox state + tracked canvas dimensions for exact screen-space HTML badges
  const shellRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const [canvasSize, setCanvasSize] = useState<{ w: number; h: number }>({
    w: isMobile ? 390 : 1080,
    h: isMobile ? 640 : 720,
  });
  const [camera, setCamera] = useState<CameraBox>({ x: 0, y: 0, w: 10000, h: 10000 });
  const initialDeepLinkAppliedRef = useRef<boolean>(false);

  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const sync = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setCanvasSize({ w: rect.width, h: rect.height });
      }
    };
    sync();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Pointer drag & two-finger pinch refs
  const activePointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const gestureRef = useRef<{
    mode: 'none' | 'pan' | 'pinch';
    moved: boolean;
    startX: number;
    startY: number;
    startCam: CameraBox;
    startPinchDist: number;
    startPinchMid: { x: number; y: number };
  }>({
    mode: 'none',
    moved: false,
    startX: 0,
    startY: 0,
    startCam: { x: 0, y: 0, w: 10000, h: 10000 },
    startPinchDist: 1,
    startPinchMid: { x: 0, y: 0 },
  });

  const getContainerSize = useCallback(() => {
    const el = canvasRef.current;
    if (!el) return { w: isMobile ? 390 : 1080, h: isMobile ? 640 : 720 };
    const rect = el.getBoundingClientRect();
    return { w: Math.max(100, rect.width), h: Math.max(100, rect.height) };
  }, [isMobile]);

  const fitToBBox = useCallback(
    (bbox: MapBBox, padRatio = 0.08, extraBottomRatio = 0) => {
      const { w, h } = getContainerSize();
      setCamera(fitBBoxToContainer(bbox, w, h, padRatio, extraBottomRatio));
    },
    [getContainerSize]
  );

  // Match live Pulse default framing: on huge campuses (like V78 > 22k units), open comfortably zoomed around main entrance/center so room numbers are readable immediately
  const fitFloorInitial = useCallback(
    (fl: ParsedFloor, entranceRoom?: ParsedRoom | null) => {
      if (fl.bbox.width > 22000) {
        const anchor =
          entranceRoom && entranceRoom.layerId === fl.layerId
            ? entranceRoom.center
            : { x: (fl.bbox.minX + fl.bbox.maxX) / 2, y: (fl.bbox.minY + fl.bbox.maxY) / 2 };
        const spanW = isMobile ? 11500 : 17500;
        const spanH = isMobile ? 13000 : 10500;
        fitToBBox(
          {
            minX: anchor.x - spanW * 0.58,
            maxX: anchor.x + spanW * 0.42,
            minY: anchor.y - spanH * 0.52,
            maxY: anchor.y + spanH * 0.48,
            width: spanW,
            height: spanH,
          },
          0.06
        );
        return;
      }
      fitToBBox(fl.bbox, 0.08);
    },
    [fitToBBox, isMobile]
  );

  const focusRoomOnMap = useCallback(
    (room: ParsedRoom, floorBBox?: MapBBox) => {
      const { w, h } = getContainerSize();
      const floorSpan = floorBBox ? Math.max(floorBBox.width, floorBBox.height) : 12000;
      const targetSpan = Math.max(
        Math.max(room.bbox.width, room.bbox.height) * 3.4,
        floorSpan * 0.16,
        1400
      );
      const box: MapBBox = {
        minX: room.center.x - targetSpan / 2,
        maxX: room.center.x + targetSpan / 2,
        minY: room.center.y - targetSpan / 2,
        maxY: room.center.y + targetSpan / 2,
        width: targetSpan,
        height: targetSpan,
      };
      setCamera(fitBBoxToContainer(box, w, h, 0.12));
    },
    [getContainerSize]
  );

  const focusWaypoints = useCallback(
    (pts: MapPoint[], fallbackBBox: MapBBox) => {
      if (pts.length === 0) {
        fitToBBox(fallbackBBox, 0.08);
        return;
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
      const span = Math.max(maxX - minX, maxY - minY, 2200);
      const cx = (minX + maxX) / 2;
      const cy = (minY + maxY) / 2;
      fitToBBox(
        {
          minX: cx - span / 2,
          maxX: cx + span / 2,
          minY: cy - span / 2,
          maxY: cy + span / 2,
          width: span,
          height: span,
        },
        0.22,
        isMobile ? 0.65 : 0
      );
    },
    [fitToBBox, isMobile]
  );

  // Load campus JSON on demand
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(null);

    loadCampusMap(campusId)
      .then((parsed) => {
        if (cancelled) return;
        setCampus(parsed);
        setLoading(false);

        let targetLayer = parsed.defaultLayerId;
        let nextSelected: ParsedRoom | null = null;
        let nextFrom: ParsedRoom | null = null;
        let nextTo: ParsedRoom | null = null;

        if (!initialDeepLinkAppliedRef.current) {
          initialDeepLinkAppliedRef.current = true;
          if (initialFrom) nextFrom = findRoomByDeepLink(parsed, initialFrom);
          if (initialTo) {
            if (initialTo.startsWith('nearest:')) {
              const poi = initialTo.slice(8) as QuickPoiType;
              const origin = nextFrom || parsed.mainEntrance || parsed.allNamedRooms[0];
              if (origin) {
                nextTo = findNearestPoiRoom(parsed, origin, poi);
                setNearestPoiLabel(poi);
              }
            } else {
              nextTo = findRoomByDeepLink(parsed, initialTo);
            }
          }
          if (initialRoom && !nextFrom && !nextTo) {
            nextSelected = findRoomByDeepLink(parsed, initialRoom);
          }
          if (nextTo && !nextFrom && parsed.mainEntrance && parsed.mainEntrance.id !== nextTo.id) {
            nextFrom = parsed.mainEntrance;
          }
        }

        if (nextFrom || nextTo) {
          setRouteOpen(true);
          setFromRoom(nextFrom);
          setFromQuery(nextFrom?.name || '');
          setToRoom(nextTo);
          setToQuery(nextTo?.name || '');
          targetLayer = nextFrom?.layerId || nextTo?.layerId || parsed.defaultLayerId;
        } else if (nextSelected) {
          setSelectedRoom(nextSelected);
          targetLayer = nextSelected.layerId;
        }

        setLayerId(targetLayer);
        const targetFl = parsed.floorsByLayerId[targetLayer] || parsed.floors[0];
        if (nextSelected && targetFl) {
          window.requestAnimationFrame(() => focusRoomOnMap(nextSelected!, targetFl.bbox));
        } else if (targetFl) {
          window.requestAnimationFrame(() => fitFloorInitial(targetFl, parsed.mainEntrance));
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setLoadError(err instanceof Error ? err.message : 'Ошибка загрузки карты');
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [campusId, initialFrom, initialTo, initialRoom, fitFloorInitial, focusRoomOnMap]);

  const currentFloor = useMemo(() => {
    if (!campus) return null;
    return campus.floorsByLayerId[layerId] || campus.floorsByLayerId[campus.defaultLayerId] || campus.floors[0] || null;
  }, [campus, layerId]);

  const computedRoute: ComputedCampusRoute | null = useMemo(() => {
    if (!campus || !fromRoom || !toRoom) return null;
    return computeCampusRoute(campus, fromRoom, toRoom);
  }, [campus, fromRoom, toRoom]);

  // Sync URL params
  useEffect(() => {
    if (!campus) return;
    onUrlSync?.({
      campus: campus.id,
      room: !routeOpen ? selectedRoom?.name : undefined,
      from: routeOpen ? fromRoom?.name : undefined,
      to: routeOpen ? (nearestPoiLabel ? `nearest:${nearestPoiLabel}` : toRoom?.name) : undefined,
    });
  }, [campus, selectedRoom, routeOpen, fromRoom, toRoom, nearestPoiLabel, onUrlSync]);

  // Jump to first route leg & frame it when route changes
  useEffect(() => {
    if (!computedRoute || !campus || computedRoute.legs.length === 0) return;
    setActiveLegIdx(0);
    const firstLeg = computedRoute.legs[0];
    setLayerId(firstLeg.floorLayerId);
    const fl = campus.floorsByLayerId[firstLeg.floorLayerId];
    if (fl) {
      focusWaypoints(firstLeg.waypoints, fl.bbox);
    }
  }, [computedRoute, campus, focusWaypoints]);

  const routeFloorLayers = useMemo(() => {
    const s = new Set<string>();
    if (computedRoute) {
      for (const leg of computedRoute.legs) s.add(leg.floorLayerId);
    }
    return s;
  }, [computedRoute]);

  const activeLeg = computedRoute?.legs[activeLegIdx] || null;
  const activeFloorLeg = activeLeg && activeLeg.floorLayerId === currentFloor?.layerId
    ? activeLeg
    : computedRoute?.legs.find((l) => l.floorLayerId === currentFloor?.layerId) || null;

  const dimmedFloorLegs = useMemo(() => {
    if (!computedRoute || !currentFloor) return [];
    return computedRoute.legs.filter(
      (l) => l.floorLayerId === currentFloor.layerId && l !== activeFloorLeg
    );
  }, [computedRoute, currentFloor, activeFloorLeg]);

  const currentFloorRouteRoomIds = useMemo(() => {
    const set = new Set<string>();
    if (!computedRoute || !currentFloor) return set;
    for (const leg of computedRoute.legs) {
      if (leg.floorLayerId === currentFloor.layerId) {
        for (const id of leg.roomIds) set.add(id);
      }
    }
    return set;
  }, [computedRoute, currentFloor]);

  const currentFloorEndpointIds = useMemo(() => {
    const set = new Set<string>();
    if (!currentFloor) return set;
    if (fromRoom && fromRoom.layerId === currentFloor.layerId) set.add(fromRoom.id);
    if (toRoom && toRoom.layerId === currentFloor.layerId) set.add(toRoom.id);
    return set;
  }, [currentFloor, fromRoom, toRoom]);

  const searchSuggestions = useMemo(
    () => (campus ? searchCampusRooms(campus, searchQuery, 16) : []),
    [campus, searchQuery]
  );
  const fromSuggestions = useMemo(
    () => (campus ? searchCampusRooms(campus, fromQuery, 12) : []),
    [campus, fromQuery]
  );
  const toSuggestions = useMemo(
    () => (campus ? searchCampusRooms(campus, toQuery, 12) : []),
    [campus, toQuery]
  );

  // Camera zoom helpers
  const zoomByFactor = useCallback(
    (factor: number, clientX?: number, clientY?: number) => {
      if (!currentFloor) return;
      const el = canvasRef.current;
      const rect = el?.getBoundingClientRect();
      const baseW = Math.max(currentFloor.bbox.width, currentFloor.bbox.height) * 1.4;
      const minW = Math.max(320, baseW / 18);
      const maxW = baseW * 1.8;

      setCamera((prev) => {
        const nextW = Math.max(minW, Math.min(maxW, prev.w * factor));
        const actualFactor = nextW / prev.w;
        const nextH = prev.h * actualFactor;
        let rx = 0.5;
        let ry = 0.5;
        if (rect && clientX !== undefined && clientY !== undefined) {
          rx = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
          ry = Math.max(0, Math.min(1, (clientY - rect.top) / Math.max(1, rect.height)));
        }
        return {
          x: prev.x + (prev.w - nextW) * rx,
          y: prev.y + (prev.h - nextH) * ry,
          w: nextW,
          h: nextH,
        };
      });
    },
    [currentFloor]
  );

  // Register non-passive wheel listener so cursor-centered zoom prevents page scrolling cleanly
  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 0.84 : 1.19;
      zoomByFactor(factor, e.clientX, e.clientY);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoomByFactor]);

  // Unified pointer pan + 2-finger pinch zoom
  const handleCanvasPointerDown: React.PointerEventHandler<HTMLDivElement> = (e) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    const pts = Array.from(activePointersRef.current.values());
    if (pts.length === 1) {
      gestureRef.current = {
        mode: 'pan',
        moved: false,
        startX: pts[0].x,
        startY: pts[0].y,
        startCam: camera,
        startPinchDist: 1,
        startPinchMid: pts[0],
      };
    } else if (pts.length >= 2) {
      const [a, b] = pts;
      gestureRef.current = {
        mode: 'pinch',
        moved: true,
        startX: 0,
        startY: 0,
        startCam: camera,
        startPinchDist: Math.max(10, Math.hypot(b.x - a.x, b.y - a.y)),
        startPinchMid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
      };
    }
  };

  const handleCanvasPointerMove: React.PointerEventHandler<HTMLDivElement> = (e) => {
    if (!activePointersRef.current.has(e.pointerId)) return;
    activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const g = gestureRef.current;
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return;

    if (g.mode === 'pan') {
      const dxPx = e.clientX - g.startX;
      const dyPx = e.clientY - g.startY;
      if (Math.abs(dxPx) > 4 || Math.abs(dyPx) > 4) {
        g.moved = true;
      }
      const scaleX = g.startCam.w / rect.width;
      const scaleY = g.startCam.h / rect.height;
      setCamera({
        ...g.startCam,
        x: g.startCam.x - dxPx * scaleX,
        y: g.startCam.y - dyPx * scaleY,
      });
    } else if (g.mode === 'pinch' && currentFloor) {
      const pts = Array.from(activePointersRef.current.values());
      if (pts.length < 2) return;
      const [a, b] = pts;
      const curDist = Math.max(10, Math.hypot(b.x - a.x, b.y - a.y));
      const curMid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };

      const baseW = Math.max(currentFloor.bbox.width, currentFloor.bbox.height) * 1.4;
      const minW = Math.max(320, baseW / 18);
      const maxW = baseW * 1.8;

      const factor = g.startPinchDist / curDist;
      const nextW = Math.max(minW, Math.min(maxW, g.startCam.w * factor));
      const actualFactor = nextW / g.startCam.w;
      const nextH = g.startCam.h * actualFactor;

      const rx = (g.startPinchMid.x - rect.left) / rect.width;
      const ry = (g.startPinchMid.y - rect.top) / rect.height;
      const dxMidPx = curMid.x - g.startPinchMid.x;
      const dyMidPx = curMid.y - g.startPinchMid.y;

      setCamera({
        x: g.startCam.x + (g.startCam.w - nextW) * rx - dxMidPx * (nextW / rect.width),
        y: g.startCam.y + (g.startCam.h - nextH) * ry - dyMidPx * (nextH / rect.height),
        w: nextW,
        h: nextH,
      });
    }
  };

  const handleCanvasPointerEnd: React.PointerEventHandler<HTMLDivElement> = (e) => {
    activePointersRef.current.delete(e.pointerId);
    if (activePointersRef.current.size === 0) {
      gestureRef.current.mode = 'none';
    }
  };

  // Actions
  const handleSelectCampus = (nextId: string) => {
    setCampusMenuOpen(false);
    if (nextId === campusId) return;
    setCampusId(nextId);
    setSelectedRoom(null);
    setRouteOpen(false);
    setMobileStepsExpanded(false);
    setFromRoom(null);
    setToRoom(null);
    setFromQuery('');
    setToQuery('');
    setNearestPoiLabel(null);
    setSearchQuery('');
  };

  const handleSwitchFloor = useCallback(
    (nextLayerId: string) => {
      if (!campus) return;
      const fl = campus.floorsByLayerId[nextLayerId];
      if (!fl) return;
      setLayerId(nextLayerId);
      if (computedRoute) {
        const legIdx = computedRoute.legs.findIndex((l) => l.floorLayerId === nextLayerId);
        if (legIdx >= 0) {
          setActiveLegIdx(legIdx);
          focusWaypoints(computedRoute.legs[legIdx].waypoints, fl.bbox);
          return;
        }
      }
      fitToBBox(fl.bbox, 0.08);
    },
    [campus, computedRoute, fitToBBox, focusWaypoints]
  );

  const handleSelectRoom = useCallback(
    (r: ParsedRoom) => {
      if (gestureRef.current.moved) return;
      setLayerId(r.layerId);
      setSelectedRoom(r);
      setSearchOpen(false);
      const fl = campus?.floorsByLayerId[r.layerId];
      focusRoomOnMap(r, fl?.bbox);

      if (routeOpen) {
        if (!fromRoom) {
          setFromRoom(r);
          setFromQuery(r.name);
        } else if (!toRoom) {
          setToRoom(r);
          setToQuery(r.name);
          setNearestPoiLabel(null);
        }
      }
    },
    [campus, focusRoomOnMap, routeOpen, fromRoom, toRoom]
  );

  const handleRouteFrom = (r: ParsedRoom) => {
    setRouteOpen(true);
    setMobileStepsExpanded(false);
    setFromRoom(r);
    setFromQuery(r.name);
    if (toRoom && toRoom.id === r.id && toRoom.layerId === r.layerId) {
      setToRoom(null);
      setToQuery('');
    }
    setNearestPoiLabel(null);
  };

  const handleRouteTo = (r: ParsedRoom) => {
    setRouteOpen(true);
    setMobileStepsExpanded(false);
    setToRoom(r);
    setToQuery(r.name);
    setNearestPoiLabel(null);
    if (!fromRoom && campus?.mainEntrance && campus.mainEntrance.id !== r.id) {
      setFromRoom(campus.mainEntrance);
      setFromQuery(campus.mainEntrance.name);
    }
  };

  const handlePickNearestPoi = (poi: QuickPoiType) => {
    if (!campus) return;
    const origin =
      fromRoom ||
      selectedRoom ||
      campus.mainEntrance ||
      currentFloor?.rooms.find((r) => r.isNamed) ||
      campus.allNamedRooms[0];
    if (!origin) return;
    const target = findNearestPoiRoom(campus, origin, poi);
    if (!target) return;
    setRouteOpen(true);
    setFromRoom(origin);
    setFromQuery(origin.name);
    setToRoom(target);
    setToQuery(target.name);
    setNearestPoiLabel(poi);
    setToDropdownOpen(false);
  };

  const handleSwapRoute = () => {
    setFromRoom(toRoom);
    setToRoom(fromRoom);
    setFromQuery(toRoom?.name || '');
    setToQuery(fromRoom?.name || '');
    setNearestPoiLabel(null);
  };

  const handleCloseRoute = () => {
    setRouteOpen(false);
    setMobileStepsExpanded(false);
    setFromRoom(null);
    setToRoom(null);
    setFromQuery('');
    setToQuery('');
    setNearestPoiLabel(null);
  };

  const handleGoLeg = (idx: number) => {
    if (!computedRoute || !campus) return;
    const clamped = Math.max(0, Math.min(computedRoute.legs.length - 1, idx));
    setActiveLegIdx(clamped);
    const leg = computedRoute.legs[clamped];
    setLayerId(leg.floorLayerId);
    const fl = campus.floorsByLayerId[leg.floorLayerId];
    if (fl) focusWaypoints(leg.waypoints, fl.bbox);
  };

  const handleCopyLink = () => {
    try {
      navigator.clipboard?.writeText(window.location.href);
    } catch {
      // ignore
    }
    setCopiedToast(true);
    window.setTimeout(() => setCopiedToast(false), 1800);
  };

  const toggleFullscreen = () => {
    if (!document.fullscreenElement && shellRef.current?.requestFullscreen) {
      shellRef.current
        .requestFullscreen()
        .then(() => setIsFullscreen(true))
        .catch(() => setIsFullscreen((v) => !v));
    } else if (document.fullscreenElement) {
      document
        .exitFullscreen()
        .then(() => setIsFullscreen(false))
        .catch(() => setIsFullscreen(false));
    } else {
      setIsFullscreen((v) => !v);
    }
  };

  const campusTitle =
    campus?.title || PULSE_CAMPUSES.find((c) => c.id === campusId)?.title || 'Вернадского 78';
  const floorsDescending = useMemo(
    () => (campus ? [...campus.floors].reverse() : []),
    [campus]
  );
  const isLastLeg = computedRoute ? activeLegIdx >= computedRoute.legs.length - 1 : true;
  const hasMobileBottomSheet = isMobile && Boolean((selectedRoom && !routeOpen) || routeOpen);

  // Project SVG world coordinates into exact screen pixels (matching preserveAspectRatio="xMidYMid meet")
  const projectWorldToScreen = useCallback(
    (pt: MapPoint): { left: number; top: number } => {
      const fit = Math.min(canvasSize.w / Math.max(1, camera.w), canvasSize.h / Math.max(1, camera.h));
      const offX = (canvasSize.w - camera.w * fit) / 2;
      const offY = (canvasSize.h - camera.h * fit) / 2;
      return {
        left: (pt.x - camera.x) * fit + offX,
        top: (pt.y - camera.y) * fit + offY,
      };
    },
    [canvasSize, camera]
  );

  // Floating crisp HTML badges (exact Pulse vst: start room pill, target pill, clickable stairs pill)
  const floatingBadges = useMemo(() => {
    if (!currentFloor) return [];
    const list: {
      key: string;
      text: string;
      pos: { left: number; top: number };
      variant: 'muted' | 'primary';
      onClick?: () => void;
    }[] = [];

    if (routeOpen && fromRoom && fromRoom.layerId === currentFloor.layerId) {
      list.push({
        key: `start-${fromRoom.id}`,
        text: fromRoom.name,
        pos: projectWorldToScreen(fromRoom.center),
        variant: 'muted',
      });
    }
    if (routeOpen && toRoom && toRoom.layerId === currentFloor.layerId) {
      list.push({
        key: `end-${toRoom.id}`,
        text: toRoom.name,
        pos: projectWorldToScreen(toRoom.center),
        variant: 'primary',
      });
    }
    if (activeFloorLeg?.transitionAfter) {
      const tr = activeFloorLeg.transitionAfter;
      list.push({
        key: `tr-${tr.targetLayerId}`,
        text: tr.badgeLabel,
        pos: projectWorldToScreen(tr.position),
        variant: 'primary',
        onClick: () => handleSwitchFloor(tr.targetLayerId),
      });
    }
    return list;
  }, [currentFloor, routeOpen, fromRoom, toRoom, activeFloorLeg, projectWorldToScreen, handleSwitchFloor]);

  return (
    <div
      ref={shellRef}
      data-testid="campus-map-view"
      className={[
        'pmap-shell',
        isMobile ? 'is-mobile-map' : '',
        hasMobileBottomSheet ? 'has-bottom-sheet' : '',
        isMobile && routeOpen ? 'has-route-sheet' : '',
        isFullscreen ? 'is-fullscreen' : '',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      {/* Top Floating Bar: Back | Campus dropdown | (Desktop Fullscreen) + Room Search */}
      <div className={`pmap-top-stack ${isMobile ? 'is-mobile-top' : ''}`}>
        <div className="pmap-pill-bar">
          {onBack && (
            <>
              <button
                type="button"
                className="pmap-pill-icon-btn"
                onClick={onBack}
                title="Назад к сервисам"
                aria-label="Назад"
              >
                <ArrowLeftOutlined />
              </button>
              {isMobile && <span className="pmap-pill-vdiv" />}
            </>
          )}

          <div className={`pmap-campus-wrap ${isMobile ? 'is-mobile-campus' : ''}`}>
            <button
              type="button"
              className={`pmap-campus-trigger ${isMobile ? 'is-mobile-trigger' : ''}`}
              data-testid="map-campus-trigger"
              onClick={() => setCampusMenuOpen((v) => !v)}
            >
              <span>{campusTitle}</span>
              <span className="pmap-chevron">⌄</span>
            </button>

            {campusMenuOpen && (
              <div className="pmap-dropdown-menu" data-testid="map-campus-menu">
                {PULSE_CAMPUSES.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    className={`pmap-dropdown-item ${c.id === campusId ? 'is-active' : ''}`}
                    onClick={() => handleSelectCampus(c.id)}
                  >
                    <span>{c.title}</span>
                    {c.id === campusId && <CheckOutlined style={{ fontSize: 12 }} />}
                  </button>
                ))}
              </div>
            )}
          </div>

          {!isMobile && (
            <button
              type="button"
              className="pmap-pill-icon-btn"
              onClick={toggleFullscreen}
              title={isFullscreen ? 'Выйти из полноэкранного режима' : 'Во весь экран'}
              aria-label="Во весь экран"
            >
              {isFullscreen ? <FullscreenExitOutlined /> : <ExpandOutlined />}
            </button>
          )}
        </div>

        {/* Search input directly below pill bar */}
        {!routeOpen && (
          <div className="pmap-search-wrap">
            <SearchOutlined className="pmap-search-icon" />
            <input
              type="text"
              className="pmap-search-input"
              placeholder="Поиск помещения"
              data-testid="map-search-input"
              value={searchQuery}
              onFocus={() => setSearchOpen(true)}
              onBlur={() => window.setTimeout(() => setSearchOpen(false), 180)}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
            {searchQuery && (
              <button
                type="button"
                className="pmap-search-clear"
                onClick={() => setSearchQuery('')}
                aria-label="Очистить"
              >
                <CloseOutlined />
              </button>
            )}

            {searchOpen && searchSuggestions.length > 0 && (
              <div className="pmap-search-dropdown" data-testid="map-search-dropdown">
                {searchSuggestions.map((r) => (
                  <button
                    key={`${r.layerId}:${r.id}`}
                    type="button"
                    className="pmap-search-option"
                    onPointerDown={(e) => {
                      e.preventDefault();
                      setSearchQuery(r.name);
                      handleSelectRoom(r);
                    }}
                    onClick={() => {
                      setSearchQuery(r.name);
                      handleSelectRoom(r);
                    }}
                  >
                    <span>{r.name}</span>
                    <span className="pmap-floor-hint">{r.floorTitle}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Room Detail Card (left card on desktop, sleek bottom sheet on mobile) */}
      {selectedRoom && !routeOpen && (
        <div
          className={isMobile ? 'pmap-m-sheet' : 'pmap-left-card'}
          data-testid="map-room-card"
        >
          {isMobile && <div className="pmap-m-sheet-handle" aria-hidden="true" />}
          <div className="pmap-left-card-head">
            <span className="pmap-left-card-subtitle">Помещение</span>
            <button
              type="button"
              className="pmap-card-icon-btn"
              onClick={() => setSelectedRoom(null)}
              aria-label="Закрыть карточку помещения"
            >
              <CloseOutlined />
            </button>
          </div>

          <div className="pmap-room-title-row">
            <h3 className="pmap-room-title">{selectedRoom.name}</h3>
            <button
              type="button"
              className="pmap-card-icon-btn"
              onClick={handleCopyLink}
              title="Скопировать ссылку на помещение"
              aria-label="Скопировать ссылку"
            >
              {copiedToast ? <CheckOutlined style={{ color: '#52c41a' }} /> : <LinkOutlined />}
            </button>
          </div>

          <div className="pmap-room-meta">
            {campusTitle} · {selectedRoom.floorTitle}
          </div>

          <div className="pmap-room-actions">
            <button
              type="button"
              className="pmap-btn-secondary"
              onClick={() => handleRouteFrom(selectedRoom)}
            >
              Маршрут отсюда
            </button>
            <button
              type="button"
              className="pmap-btn-primary"
              data-testid="map-route-to-btn"
              onClick={() => handleRouteTo(selectedRoom)}
            >
              Маршрут сюда
            </button>
          </div>
        </div>
      )}

      {/* Route Builder & Step-by-Step Navigation Card */}
      {routeOpen && (
        <div
          className={
            isMobile
              ? `pmap-m-sheet is-route-card ${mobileStepsExpanded ? 'is-expanded-sheet' : ''}`
              : 'pmap-left-card is-route-card'
          }
          data-testid="map-route-card"
        >
          {isMobile && <div className="pmap-m-sheet-handle" aria-hidden="true" />}
          <div className="pmap-left-card-head">
            <div className="pmap-route-heading">
              <span>Маршрут</span>
              <button
                type="button"
                className="pmap-card-icon-btn"
                onClick={handleCopyLink}
                title="Скопировать ссылку на маршрут"
                aria-label="Скопировать ссылку на маршрут"
              >
                {copiedToast ? <CheckOutlined style={{ color: '#52c41a' }} /> : <LinkOutlined />}
              </button>
            </div>
            <button
              type="button"
              className="pmap-card-icon-btn"
              onClick={handleCloseRoute}
              aria-label="Закрыть маршрут"
            >
              <CloseOutlined />
            </button>
          </div>

          <div className="pmap-route-inputs-row">
            <div className="pmap-route-dots-col" aria-hidden="true">
              <span className="pmap-dot-solid" />
              <span className="pmap-dot-line" />
              <span className="pmap-dot-hollow" />
            </div>

            <div className="pmap-route-fields">
              <div className="pmap-combo-wrap">
                <input
                  type="text"
                  className="pmap-combo-input"
                  placeholder="Откуда"
                  value={fromQuery}
                  onFocus={() => setFromDropdownOpen(true)}
                  onBlur={() => window.setTimeout(() => setFromDropdownOpen(false), 180)}
                  onChange={(e) => setFromQuery(e.target.value)}
                />
                {fromRoom && <span className="pmap-combo-floor">{fromRoom.floorTitle}</span>}
                {fromDropdownOpen && fromSuggestions.length > 0 && (
                  <div className="pmap-search-dropdown">
                    {fromSuggestions.map((r) => (
                      <button
                        key={`from-${r.layerId}:${r.id}`}
                        type="button"
                        className="pmap-search-option"
                        onPointerDown={(e) => {
                          e.preventDefault();
                          setFromRoom(r);
                          setFromQuery(r.name);
                          setFromDropdownOpen(false);
                        }}
                      >
                        <span>{r.name}</span>
                        <span className="pmap-floor-hint">{r.floorTitle}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="pmap-combo-wrap">
                <input
                  type="text"
                  className="pmap-combo-input"
                  placeholder="Куда"
                  value={toQuery}
                  onFocus={() => setToDropdownOpen(true)}
                  onBlur={() => window.setTimeout(() => setToDropdownOpen(false), 180)}
                  onChange={(e) => {
                    setToQuery(e.target.value);
                    setNearestPoiLabel(null);
                  }}
                />
                {toRoom && <span className="pmap-combo-floor">{toRoom.floorTitle}</span>}
                {toDropdownOpen && toSuggestions.length > 0 && (
                  <div className="pmap-search-dropdown">
                    {toSuggestions.map((r) => (
                      <button
                        key={`to-${r.layerId}:${r.id}`}
                        type="button"
                        className="pmap-search-option"
                        onPointerDown={(e) => {
                          e.preventDefault();
                          setToRoom(r);
                          setToQuery(r.name);
                          setNearestPoiLabel(null);
                          setToDropdownOpen(false);
                        }}
                      >
                        <span>{r.name}</span>
                        <span className="pmap-floor-hint">{r.floorTitle}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <button
              type="button"
              className="pmap-swap-btn"
              onClick={handleSwapRoute}
              title="Поменять местами"
              aria-label="Поменять местами"
            >
              <SwapOutlined rotate={90} />
            </button>
          </div>

          {/* Quick POI chips */}
          {!computedRoute && (
            <div className="pmap-poi-chips">
              {QUICK_POI_ITEMS.map((poi) => (
                <button
                  key={poi.id}
                  type="button"
                  className="pmap-poi-chip"
                  onClick={() => handlePickNearestPoi(poi.id)}
                >
                  {poi.label}
                </button>
              ))}
            </div>
          )}

          {/* Computed route progress & steps */}
          {computedRoute && computedRoute.legs.length > 0 && (
            <div className="pmap-route-progress-wrap">
              <div className="pmap-progress-track">
                <div
                  className="pmap-progress-fill"
                  style={{
                    width: `${Math.round(((activeLegIdx + 1) / computedRoute.legs.length) * 100)}%`,
                  }}
                />
              </div>

              <div className="pmap-step-meta">
                <span className="pmap-step-counter">
                  Шаг {activeLegIdx + 1} из {computedRoute.legs.length}
                </span>
                {activeLeg && (
                  <span className="pmap-step-floor-badge">{activeLeg.floorTitle}</span>
                )}
                <span className="pmap-route-eta">~{computedRoute.estimatedMinutes} мин</span>
              </div>

              {computedRoute.legs.length > 1 && (
                <div className="pmap-step-nav-row">
                  <button
                    type="button"
                    className="pmap-btn-secondary pmap-step-prev-btn"
                    disabled={activeLegIdx <= 0}
                    onClick={() => handleGoLeg(activeLegIdx - 1)}
                    aria-label="Предыдущий шаг"
                  >
                    ‹
                  </button>
                  <button
                    type="button"
                    className="pmap-btn-primary pmap-step-next-btn"
                    disabled={isLastLeg}
                    onClick={() => handleGoLeg(activeLegIdx + 1)}
                  >
                    {isLastLeg
                      ? 'Вы на месте'
                      : `Далее: на ${computedRoute.legs[activeLegIdx + 1].floorTitle} ›`}
                  </button>
                </div>
              )}

              {isMobile ? (
                <button
                  type="button"
                  className="pmap-mobile-steps-toggle"
                  onClick={() => setMobileStepsExpanded((v) => !v)}
                >
                  <span>Все шаги ({computedRoute.legs.length})</span>
                  {mobileStepsExpanded ? <DownOutlined /> : <UpOutlined />}
                </button>
              ) : (
                <div className="pmap-all-steps-label">Все шаги</div>
              )}

              {(!isMobile || mobileStepsExpanded) && (
                <div className="pmap-steps-list">
                  {computedRoute.legs.map((leg, idx) => (
                    <button
                      key={`${leg.floorLayerId}-${idx}`}
                      type="button"
                      className={`pmap-step-card ${idx === activeLegIdx ? 'is-active' : ''}`}
                      onClick={() => handleGoLeg(idx)}
                    >
                      <div className="pmap-step-card-head">
                        <span className="pmap-step-num">{idx + 1}</span>
                        <span className="pmap-step-floor-title">{leg.floorTitle}</span>
                      </div>
                      <ul className="pmap-step-waypoints">
                        {leg.summaryLabels.slice(0, 5).map((lbl, li) => (
                          <li key={li}>{lbl}</li>
                        ))}
                      </ul>
                      {leg.transitionAfter && (
                        <div className="pmap-step-transition-hint">
                          {leg.transitionAfter.instruction}
                        </div>
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {fromRoom && toRoom && !computedRoute && (
            <div className="pmap-route-unreachable">
              Не удалось проложить проход между «{fromRoom.name}» и «{toRoom.name}» на этом плане.
            </div>
          )}
        </div>
      )}

      {/* Right Floating Zoom & Fit Stack (left-bottom on mobile to never overlap search bar) */}
      <div className={`pmap-zoom-stack ${isMobile ? 'is-mobile-left-zoom' : ''}`}>
        <button
          type="button"
          className="pmap-stack-btn"
          aria-label="Приблизить"
          title="Приблизить"
          onClick={() => zoomByFactor(0.74)}
        >
          <PlusOutlined />
        </button>
        <button
          type="button"
          className="pmap-stack-btn"
          aria-label="Отдалить"
          title="Отдалить"
          onClick={() => zoomByFactor(1.35)}
        >
          <MinusOutlined />
        </button>
        <button
          type="button"
          className="pmap-stack-btn"
          aria-label="Весь этаж"
          title="Весь этаж"
          onClick={() => currentFloor && fitToBBox(currentFloor.bbox, 0.08)}
        >
          <AimOutlined />
        </button>
      </div>

      {/* Right Floating Floor Selector */}
      {floorsDescending.length > 0 && (
        <div
          className={`pmap-floor-stack ${isMobile ? 'is-mobile-floor' : ''}`}
          data-testid="map-floor-stack"
        >
          {floorsDescending.map((fl) => {
            const active = fl.layerId === currentFloor?.layerId;
            const onRoute = routeFloorLayers.has(fl.layerId);
            return (
              <button
                key={fl.layerId}
                type="button"
                className={`pmap-floor-btn ${active ? 'is-active' : ''}`}
                aria-label={fl.title}
                title={fl.title}
                onClick={() => handleSwitchFloor(fl.layerId)}
              >
                <span>{fl.shortTitle}</span>
                {onRoute && <span className="pmap-floor-route-dot" aria-hidden="true" />}
              </button>
            );
          })}
        </div>
      )}

      {/* Main Interactive Vector Floor Plan Canvas */}
      <div
        ref={canvasRef}
        className="pmap-canvas"
        onPointerDown={handleCanvasPointerDown}
        onPointerMove={handleCanvasPointerMove}
        onPointerUp={handleCanvasPointerEnd}
        onPointerCancel={handleCanvasPointerEnd}
      >
        {loading && (
          <div className="pmap-loading-state" role="status">
            <LoadingOutlined style={{ fontSize: 22 }} />
            <span>Загружаем карту «{campusTitle}»…</span>
          </div>
        )}

        {loadError && !loading && (
          <div className="pmap-loading-state is-error">
            <span>{loadError}</span>
          </div>
        )}

        {!loading && !loadError && campus && currentFloor && (
          <>
            <svg
              className="pmap-svg pmap-vector-svg"
              viewBox={`${camera.x.toFixed(1)} ${camera.y.toFixed(1)} ${camera.w.toFixed(1)} ${camera.h.toFixed(1)}`}
              preserveAspectRatio="xMidYMid meet"
              role="img"
              aria-label={`План этажа — ${campus.title}, ${currentFloor.title}`}
              data-testid="map-floor-svg"
            >
              <FloorSvgLayers
                floor={currentFloor}
                icons={campus.icons}
                selectedRoomId={
                  selectedRoom && selectedRoom.layerId === currentFloor.layerId ? selectedRoom.id : null
                }
                startRoomId={
                  routeOpen && fromRoom && fromRoom.layerId === currentFloor.layerId ? fromRoom.id : null
                }
                routeRoomIds={currentFloorRouteRoomIds}
                endpointRoomIds={currentFloorEndpointIds}
                activeLeg={activeFloorLeg}
                dimmedLegs={dimmedFloorLegs}
                cameraWidth={camera.w}
                onRoomClick={handleSelectRoom}
                onPortalSwitch={handleSwitchFloor}
              />
            </svg>

            {/* Crisp Screen-Space HTML Route & Transition Badges (exact Pulse vst) */}
            {floatingBadges.length > 0 && (
              <div className="pmap-badges-overlay" aria-hidden="false">
                {floatingBadges.map((b) =>
                  b.onClick ? (
                    <button
                      key={b.key}
                      type="button"
                      className={`pmap-float-badge is-${b.variant} is-clickable`}
                      style={{ left: `${b.pos.left}px`, top: `${b.pos.top}px` }}
                      onClick={(e) => {
                        e.stopPropagation();
                        b.onClick?.();
                      }}
                    >
                      {b.text}
                    </button>
                  ) : (
                    <div
                      key={b.key}
                      className={`pmap-float-badge is-${b.variant}`}
                      style={{ left: `${b.pos.left}px`, top: `${b.pos.top}px` }}
                    >
                      {b.text}
                    </div>
                  )
                )}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
};
