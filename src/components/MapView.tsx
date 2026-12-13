import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftOutlined,
  CheckOutlined,
  CloseOutlined,
  DownOutlined,
  ExpandOutlined,
  FullscreenExitOutlined,
  LinkOutlined,
  LoginOutlined,
  MinusOutlined,
  PlusOutlined,
  SearchOutlined,
  SwapOutlined,
  UpOutlined,
} from '@ant-design/icons';
import {
  CAMPUS_LIST,
  CAMPUS_MAPS,
  computeRoute,
  findNearestPoiRoom,
  findRoomByQuery,
  getAllCampusRooms,
  MapRoom,
  PoiCategory,
  QUICK_POI_CATEGORIES,
} from '../data/campusMaps';

interface MapViewProps {
  isMobile?: boolean;
  initialCampus?: string;
  initialRoom?: string;
  initialFrom?: string;
  initialTo?: string;
  onBack?: () => void;
  onUrlSync?: (params: { campus: string; room?: string; from?: string; to?: string }) => void;
}

function pointsToAttr(pts: [number, number][]): string {
  return pts.map(([x, y]) => `${x},${y}`).join(' ');
}

export const MapView: React.FC<MapViewProps> = ({
  isMobile = false,
  initialCampus,
  initialRoom,
  initialFrom,
  initialTo,
  onBack,
  onUrlSync,
}) => {
  const startCampusId = initialCampus && CAMPUS_MAPS[initialCampus] ? initialCampus : 'v78';
  const startCampus = CAMPUS_MAPS[startCampusId];

  const [campusId, setCampusId] = useState<string>(startCampusId);
  const campus = CAMPUS_MAPS[campusId];
  const allRooms = useMemo(() => getAllCampusRooms(campus), [campus]);

  const initialRoomObj = useMemo(
    () => (initialRoom ? findRoomByQuery(startCampus, initialRoom) : null),
    [initialRoom, startCampus]
  );
  const initialFromObj = useMemo(
    () => (initialFrom ? findRoomByQuery(startCampus, initialFrom) : null),
    [initialFrom, startCampus]
  );
  const initialToObj = useMemo(
    () => (initialTo ? findRoomByQuery(startCampus, initialTo) : null),
    [initialTo, startCampus]
  );

  const [floor, setFloor] = useState<number>(
    initialRoomObj?.floor ?? initialToObj?.floor ?? initialFromObj?.floor ?? startCampus.defaultFloor
  );
  const [selectedRoom, setSelectedRoom] = useState<MapRoom | null>(initialRoomObj);

  // Routing state
  const [routeOpen, setRouteOpen] = useState<boolean>(Boolean(initialFromObj || initialToObj));
  const [fromRoom, setFromRoom] = useState<MapRoom | null>(initialFromObj);
  const [toRoom, setToRoom] = useState<MapRoom | null>(initialToObj);
  const [nearestPoiLabel, setNearestPoiLabel] = useState<PoiCategory | null>(null);
  const [activeStepIdx, setActiveStepIdx] = useState<number>(0);
  const [mobileStepsExpanded, setMobileStepsExpanded] = useState<boolean>(false);

  // Search inputs
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [searchOpen, setSearchOpen] = useState<boolean>(false);
  const [fromQuery, setFromQuery] = useState<string>(initialFromObj?.name || '');
  const [fromDropdownOpen, setFromDropdownOpen] = useState<boolean>(false);
  const [toQuery, setToQuery] = useState<string>(initialToObj?.name || '');
  const [toDropdownOpen, setToDropdownOpen] = useState<boolean>(false);

  // Campus dropdown & fullscreen & copy feedback
  const [campusMenuOpen, setCampusMenuOpen] = useState<boolean>(false);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [copiedToast, setCopiedToast] = useState<boolean>(false);

  // Pan & Zoom state
  const [zoom, setZoom] = useState<number>(1.08);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const dragRef = useRef<{
    active: boolean;
    moved: boolean;
    sx: number;
    sy: number;
    px: number;
    py: number;
  }>({ active: false, moved: false, sx: 0, sy: 0, px: 0, py: 0 });
  const shellRef = useRef<HTMLDivElement | null>(null);

  const computedRoute = useMemo(() => {
    if (!fromRoom || !toRoom) return null;
    return computeRoute(campus, fromRoom, toRoom);
  }, [campus, fromRoom, toRoom]);

  useEffect(() => {
    onUrlSync?.({
      campus: campusId,
      room: !routeOpen ? selectedRoom?.name : undefined,
      from: routeOpen ? fromRoom?.name : undefined,
      to: routeOpen ? (nearestPoiLabel ? `nearest:${nearestPoiLabel}` : toRoom?.name) : undefined,
    });
  }, [campusId, selectedRoom, routeOpen, fromRoom, toRoom, nearestPoiLabel, onUrlSync]);

  useEffect(() => {
    if (computedRoute && computedRoute.steps.length > 0) {
      setActiveStepIdx(0);
      setFloor(computedRoute.steps[0].floor);
    }
  }, [computedRoute]);

  const floorPlan = campus.floorPlans[floor] || campus.floorPlans[campus.defaultFloor];

  const routeFloors = useMemo(() => {
    if (!computedRoute) return new Set<number>();
    return new Set(computedRoute.steps.map((s) => s.floor));
  }, [computedRoute]);

  const currentFloorRouteSteps = useMemo(() => {
    if (!computedRoute) return [];
    return computedRoute.steps.filter((s) => s.floor === floor);
  }, [computedRoute, floor]);

  const highlightedCorridorNodes = useMemo(() => {
    const set = new Set<string>();
    for (const s of currentFloorRouteSteps) {
      for (const id of s.corridorNodeIds) set.add(id);
    }
    return set;
  }, [currentFloorRouteSteps]);

  const searchSuggestions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = allRooms.filter((r) => !q || r.name.toLowerCase().includes(q));
    return list.slice(0, 14);
  }, [allRooms, searchQuery]);

  const fromSuggestions = useMemo(() => {
    const q = fromQuery.trim().toLowerCase();
    return allRooms.filter((r) => !q || r.name.toLowerCase().includes(q)).slice(0, 10);
  }, [allRooms, fromQuery]);

  const toSuggestions = useMemo(() => {
    const q = toQuery.trim().toLowerCase();
    return allRooms.filter((r) => !q || r.name.toLowerCase().includes(q)).slice(0, 10);
  }, [allRooms, toQuery]);

  const handleSelectCampus = (nextId: string) => {
    const next = CAMPUS_MAPS[nextId];
    if (!next) return;
    setCampusId(nextId);
    setFloor(next.defaultFloor);
    setSelectedRoom(null);
    setRouteOpen(false);
    setMobileStepsExpanded(false);
    setFromRoom(null);
    setToRoom(null);
    setFromQuery('');
    setToQuery('');
    setNearestPoiLabel(null);
    setSearchQuery('');
    setZoom(1.08);
    setPan({ x: 0, y: 0 });
    setCampusMenuOpen(false);
  };

  const handleSelectRoom = (r: MapRoom) => {
    setFloor(r.floor);
    setSelectedRoom(r);
    setSearchOpen(false);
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
  };

  const handleRouteFrom = (r: MapRoom) => {
    setRouteOpen(true);
    setMobileStepsExpanded(false);
    setFromRoom(r);
    setFromQuery(r.name);
    if (toRoom?.id === r.id) {
      setToRoom(null);
      setToQuery('');
    }
    setNearestPoiLabel(null);
  };

  const handleRouteTo = (r: MapRoom) => {
    setRouteOpen(true);
    setMobileStepsExpanded(false);
    setToRoom(r);
    setToQuery(r.name);
    setNearestPoiLabel(null);
    if (!fromRoom) {
      const entry = allRooms.find((rm) => rm.poi === 'Вход') || allRooms[0];
      if (entry && entry.id !== r.id) {
        setFromRoom(entry);
        setFromQuery(entry.name);
      }
    }
  };

  const handlePickNearestPoi = (cat: PoiCategory) => {
    const origin =
      fromRoom || selectedRoom || allRooms.find((r) => r.floor === floor) || allRooms[0];
    if (!origin) return;
    const target = findNearestPoiRoom(campus, origin, cat);
    if (!target) return;
    setRouteOpen(true);
    setFromRoom(origin);
    setFromQuery(origin.name);
    setToRoom(target);
    setToQuery(cat);
    setNearestPoiLabel(cat);
    setToDropdownOpen(false);
  };

  const handleSwapRoute = () => {
    const nextFrom = toRoom;
    const nextTo = fromRoom;
    setFromRoom(nextFrom);
    setToRoom(nextTo);
    setFromQuery(nextFrom?.name || '');
    setToQuery(nextTo?.name || '');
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

  const handleCopyLink = () => {
    try {
      navigator.clipboard?.writeText(window.location.href);
    } catch {
      // ignore
    }
    setCopiedToast(true);
    setTimeout(() => setCopiedToast(false), 1800);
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

  const handleWheel: React.WheelEventHandler<HTMLDivElement> = (e) => {
    e.preventDefault();
    const delta = e.deltaY < 0 ? 0.14 : -0.14;
    setZoom((z) => Math.max(0.6, Math.min(2.6, Number((z + delta).toFixed(2)))));
  };

  const [vbX, vbY, vbW, vbH] = campus.viewBox;
  const activeStep = computedRoute?.steps[activeStepIdx] || null;
  const isLastStep = computedRoute ? activeStepIdx >= computedRoute.steps.length - 1 : true;
  const hasMobileBottomSheet = isMobile && Boolean((selectedRoom && !routeOpen) || routeOpen);

  return (
    <div
      ref={shellRef}
      className={[
        'pmap-shell',
        isMobile ? 'is-mobile-map' : '',
        hasMobileBottomSheet ? 'has-bottom-sheet' : '',
        isFullscreen ? 'is-fullscreen' : '',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      {/* Top Floating Bar: Back | Campus dropdown | (Desktop Fullscreen) + Search */}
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
              onClick={() => setCampusMenuOpen((v) => !v)}
            >
              <span>{campus.title}</span>
              <span className="pmap-chevron">⌄</span>
            </button>

            {campusMenuOpen && (
              <div className="pmap-dropdown-menu">
                {CAMPUS_LIST.map((c) => (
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

        {/* Search input directly below pill bar (automatically hides when route builder is open) */}
        {!routeOpen && (
          <div className="pmap-search-wrap">
            <SearchOutlined className="pmap-search-icon" />
            <input
              type="text"
              className="pmap-search-input"
              placeholder="Поиск помещения"
              value={searchQuery}
              onFocus={() => setSearchOpen(true)}
              onBlur={() => setTimeout(() => setSearchOpen(false), 160)}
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
              <div className="pmap-search-dropdown">
                {searchSuggestions.map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    className="pmap-search-option"
                    onMouseDown={() => {
                      setSearchQuery(r.name);
                      handleSelectRoom(r);
                    }}
                  >
                    <span>{r.name}</span>
                    <span className="pmap-floor-hint">Этаж {r.floor}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* ====================================================================
          MOBILE BOTTOM SHEETS (Room Detail & Unified Route Sheet)
          ==================================================================== */}
      {isMobile && selectedRoom && !routeOpen && (
        <div className="pmap-m-sheet">
          <div className="pmap-m-sheet-handle" />
          <div className="pmap-left-card-head" style={{ marginBottom: 4 }}>
            <span style={{ fontSize: 16, fontWeight: 600 }}>Помещение</span>
            <button
              type="button"
              className="pmap-card-icon-btn"
              onClick={() => setSelectedRoom(null)}
              aria-label="Закрыть"
            >
              <CloseOutlined />
            </button>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
            <h2 style={{ margin: 0, fontSize: 28, fontWeight: 700 }}>{selectedRoom.name}</h2>
            <button
              type="button"
              className="pmap-card-icon-btn"
              onClick={handleCopyLink}
              title="Скопировать ссылку"
            >
              {copiedToast ? <CheckOutlined style={{ color: '#49aa19' }} /> : <LinkOutlined />}
            </button>
          </div>

          <div className="pmap-room-actions">
            <button
              type="button"
              className="pmap-btn-secondary"
              style={{ height: 42 }}
              onClick={() => handleRouteFrom(selectedRoom)}
            >
              Маршрут отсюда
            </button>
            <button
              type="button"
              className="pmap-btn-primary"
              style={{ height: 42 }}
              onClick={() => handleRouteTo(selectedRoom)}
            >
              Маршрут сюда
            </button>
          </div>
        </div>
      )}

      {isMobile && routeOpen && (
        <div className={`pmap-m-sheet ${mobileStepsExpanded ? 'is-expanded-sheet' : ''}`}>
          <div className="pmap-m-sheet-handle" />

          {/* Unified Compact Horizontal From / Swap / To / Close Row */}
          <div className="pmap-m-route-toprow">
            <div className="pmap-m-inline-field">
              <span className="pmap-dot-solid" />
              <input
                type="text"
                className="pmap-m-inline-input"
                placeholder="Откуда"
                value={fromQuery}
                onFocus={() => setFromDropdownOpen(true)}
                onBlur={() => setTimeout(() => setFromDropdownOpen(false), 160)}
                onChange={(e) => {
                  setFromQuery(e.target.value);
                  setFromRoom(null);
                }}
              />
              {fromDropdownOpen && fromSuggestions.length > 0 && (
                <div className="pmap-search-dropdown pmap-up-dropdown">
                  {fromSuggestions.map((r) => (
                    <button
                      key={r.id}
                      type="button"
                      className="pmap-search-option"
                      onMouseDown={() => {
                        setFromRoom(r);
                        setFromQuery(r.name);
                        setFromDropdownOpen(false);
                      }}
                    >
                      <span>{r.name}</span>
                      <span className="pmap-floor-hint">Этаж {r.floor}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <button
              type="button"
              className="pmap-swap-btn"
              onClick={handleSwapRoute}
              aria-label="Поменять местами"
            >
              <SwapOutlined />
            </button>

            <div className="pmap-m-inline-field">
              <span className="pmap-dot-hollow" />
              <input
                type="text"
                className="pmap-m-inline-input"
                placeholder="Куда"
                value={nearestPoiLabel ? `🍴 ${nearestPoiLabel}` : toQuery}
                onFocus={() => setToDropdownOpen(true)}
                onBlur={() => setTimeout(() => setToDropdownOpen(false), 160)}
                onChange={(e) => {
                  setNearestPoiLabel(null);
                  setToQuery(e.target.value);
                  setToRoom(null);
                }}
              />
              {toDropdownOpen && toSuggestions.length > 0 && (
                <div className="pmap-search-dropdown pmap-up-dropdown">
                  {toSuggestions.map((r) => (
                    <button
                      key={r.id}
                      type="button"
                      className="pmap-search-option"
                      onMouseDown={() => {
                        setToRoom(r);
                        setToQuery(r.name);
                        setNearestPoiLabel(null);
                        setToDropdownOpen(false);
                      }}
                    >
                      <span>{r.name}</span>
                      <span className="pmap-floor-hint">Этаж {r.floor}</span>
                    </button>
                  ))}
                </div>
              )}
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

          {!computedRoute ? (
            <>
              <div className="pmap-m-poi-scroll">
                {QUICK_POI_CATEGORIES.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    className="pmap-m-poi-pill"
                    onClick={() => handlePickNearestPoi(cat)}
                  >
                    {cat === 'Вход' && <LoginOutlined />}
                    <span>{cat}</span>
                  </button>
                ))}
              </div>
              <div className="pmap-m-choose-hint">Выберите, куда идти</div>
            </>
          ) : (
            activeStep && (
              <div className="pmap-route-progress-wrap">
                <div className="pmap-progress-track">
                  <div
                    className="pmap-progress-fill"
                    style={{
                      width: `${Math.round(((activeStepIdx + 1) / computedRoute.steps.length) * 100)}%`,
                    }}
                  />
                </div>

                <div className="pmap-m-step-header">
                  <div className="pmap-step-meta">
                    <span className="pmap-step-counter">
                      Шаг {activeStepIdx + 1} из {computedRoute.steps.length}
                    </span>
                    <span className="pmap-step-floor-badge">Этаж {activeStep.floor}</span>
                  </div>

                  <button
                    type="button"
                    className="pmap-m-expand-steps-btn"
                    onClick={() => setMobileStepsExpanded((v) => !v)}
                  >
                    <span>{mobileStepsExpanded ? 'Свернуть' : 'Все шаги'}</span>
                    {mobileStepsExpanded ? (
                      <UpOutlined style={{ fontSize: 11 }} />
                    ) : (
                      <DownOutlined style={{ fontSize: 11 }} />
                    )}
                  </button>
                </div>

                <button
                  type="button"
                  className="pmap-btn-primary"
                  style={{ height: 42 }}
                  onClick={() => {
                    if (isLastStep) {
                      handleCloseRoute();
                    } else {
                      const nextIdx = activeStepIdx + 1;
                      setActiveStepIdx(nextIdx);
                      setFloor(computedRoute.steps[nextIdx].floor);
                    }
                  }}
                >
                  {isLastStep ? 'Готово' : `Перейти на ${computedRoute.steps[activeStepIdx + 1].floor} этаж`}
                </button>

                {mobileStepsExpanded && (
                  <div className="pmap-m-expanded-steps">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
                      <span style={{ fontWeight: 600, fontSize: 15 }}>Все шаги</span>
                      <button
                        type="button"
                        className="pmap-card-icon-btn"
                        onClick={handleCopyLink}
                        title="Скопировать ссылку"
                      >
                        {copiedToast ? (
                          <CheckOutlined style={{ color: '#49aa19' }} />
                        ) : (
                          <LinkOutlined />
                        )}
                      </button>
                    </div>

                    <div className="pmap-steps-list">
                      {computedRoute.steps.map((st, idx) => (
                        <button
                          key={`${st.floor}-${idx}`}
                          type="button"
                          className={`pmap-step-card ${idx === activeStepIdx ? 'is-active' : ''}`}
                          onClick={() => {
                            setActiveStepIdx(idx);
                            setFloor(st.floor);
                          }}
                        >
                          <div className="pmap-step-card-head">
                            <span className="pmap-step-num">{idx + 1}</span>
                            <span className="pmap-step-floor-title">Этаж {st.floor}</span>
                          </div>
                          <ul className="pmap-step-waypoints">
                            {st.waypoints.map((wp, wi) => (
                              <li key={`${wp}-${wi}`}>{wp}</li>
                            ))}
                          </ul>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )
          )}
        </div>
      )}

      {/* ====================================================================
          DESKTOP FLOATING LEFT CARDS (Room Info & Route)
          ==================================================================== */}
      {!isMobile && selectedRoom && !routeOpen && (
        <div className="pmap-left-card">
          <div className="pmap-left-card-head">
            <span className="pmap-left-card-subtitle">Помещение</span>
            <button
              type="button"
              className="pmap-card-icon-btn"
              onClick={() => setSelectedRoom(null)}
              aria-label="Закрыть"
            >
              <CloseOutlined />
            </button>
          </div>

          <div className="pmap-room-title-row">
            <h2 className="pmap-room-title">{selectedRoom.name}</h2>
            <button
              type="button"
              className="pmap-card-icon-btn"
              onClick={handleCopyLink}
              title="Скопировать ссылку"
            >
              {copiedToast ? <CheckOutlined style={{ color: '#49aa19' }} /> : <LinkOutlined />}
            </button>
          </div>

          <div className="pmap-room-meta">
            {campus.title} · Этаж {selectedRoom.floor}
            {selectedRoom.poi ? ` · ${selectedRoom.poi}` : ''}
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
              onClick={() => handleRouteTo(selectedRoom)}
            >
              Маршрут сюда
            </button>
          </div>
        </div>
      )}

      {!isMobile && routeOpen && (
        <div className="pmap-left-card pmap-route-card">
          <div className="pmap-left-card-head">
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <span className="pmap-route-heading">Маршрут</span>
              <button
                type="button"
                className="pmap-card-icon-btn"
                onClick={handleCopyLink}
                title="Скопировать ссылку на маршрут"
              >
                {copiedToast ? <CheckOutlined style={{ color: '#49aa19' }} /> : <LinkOutlined />}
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
            <div className="pmap-route-dots-col">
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
                  onBlur={() => setTimeout(() => setFromDropdownOpen(false), 160)}
                  onChange={(e) => {
                    setFromQuery(e.target.value);
                    setFromRoom(null);
                  }}
                />
                {fromRoom && <span className="pmap-combo-floor">Этаж {fromRoom.floor}</span>}
                {fromDropdownOpen && fromSuggestions.length > 0 && (
                  <div className="pmap-search-dropdown">
                    {fromSuggestions.map((r) => (
                      <button
                        key={r.id}
                        type="button"
                        className="pmap-search-option"
                        onMouseDown={() => {
                          setFromRoom(r);
                          setFromQuery(r.name);
                          setFromDropdownOpen(false);
                        }}
                      >
                        <span>{r.name}</span>
                        <span className="pmap-floor-hint">Этаж {r.floor}</span>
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
                  value={nearestPoiLabel ? `${nearestPoiLabel} ближайшее` : toQuery}
                  onFocus={() => setToDropdownOpen(true)}
                  onBlur={() => setTimeout(() => setToDropdownOpen(false), 160)}
                  onChange={(e) => {
                    setNearestPoiLabel(null);
                    setToQuery(e.target.value);
                    setToRoom(null);
                  }}
                />
                {toRoom && !nearestPoiLabel && (
                  <span className="pmap-combo-floor">Этаж {toRoom.floor}</span>
                )}
                {toDropdownOpen && toSuggestions.length > 0 && (
                  <div className="pmap-search-dropdown">
                    {toSuggestions.map((r) => (
                      <button
                        key={r.id}
                        type="button"
                        className="pmap-search-option"
                        onMouseDown={() => {
                          setToRoom(r);
                          setToQuery(r.name);
                          setNearestPoiLabel(null);
                          setToDropdownOpen(false);
                        }}
                      >
                        <span>{r.name}</span>
                        <span className="pmap-floor-hint">Этаж {r.floor}</span>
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

          {!computedRoute && (
            <div className="pmap-poi-chips">
              {QUICK_POI_CATEGORIES.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  className="pmap-poi-chip"
                  onClick={() => handlePickNearestPoi(cat)}
                >
                  {cat}
                </button>
              ))}
            </div>
          )}

          {computedRoute && activeStep && (
            <div className="pmap-route-progress-wrap">
              <div className="pmap-progress-track">
                <div
                  className="pmap-progress-fill"
                  style={{
                    width: `${Math.round(((activeStepIdx + 1) / computedRoute.steps.length) * 100)}%`,
                  }}
                />
              </div>

              <div className="pmap-step-meta">
                <span className="pmap-step-counter">
                  Шаг {activeStepIdx + 1} из {computedRoute.steps.length}
                </span>
                <span className="pmap-step-floor-badge">Этаж {activeStep.floor}</span>
              </div>

              <button
                type="button"
                className="pmap-btn-primary"
                onClick={() => {
                  if (isLastStep) {
                    handleCloseRoute();
                  } else {
                    const nextIdx = activeStepIdx + 1;
                    setActiveStepIdx(nextIdx);
                    setFloor(computedRoute.steps[nextIdx].floor);
                  }
                }}
              >
                {isLastStep ? 'Готово' : `Перейти на ${computedRoute.steps[activeStepIdx + 1].floor} этаж`}
              </button>

              <div className="pmap-all-steps-label">Все шаги</div>
              <div className="pmap-steps-list">
                {computedRoute.steps.map((st, idx) => (
                  <button
                    key={`${st.floor}-${idx}`}
                    type="button"
                    className={`pmap-step-card ${idx === activeStepIdx ? 'is-active' : ''}`}
                    onClick={() => {
                      setActiveStepIdx(idx);
                      setFloor(st.floor);
                    }}
                  >
                    <div className="pmap-step-card-head">
                      <span className="pmap-step-num">{idx + 1}</span>
                      <span className="pmap-step-floor-title">Этаж {st.floor}</span>
                    </div>
                    <ul className="pmap-step-waypoints">
                      {st.waypoints.map((wp, wi) => (
                        <li key={`${wp}-${wi}`}>{wp}</li>
                      ))}
                    </ul>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Zoom Controls (Right on Desktop, LEFT on Mobile — shifts up above bottom sheet!) */}
      <div className={`pmap-zoom-stack ${isMobile ? 'is-mobile-left-zoom' : ''}`}>
        <button
          type="button"
          className="pmap-stack-btn"
          aria-label="Приблизить"
          title="Приблизить"
          onClick={() => setZoom((z) => Math.min(2.6, Number((z + 0.2).toFixed(2))))}
        >
          <PlusOutlined />
        </button>
        <button
          type="button"
          className="pmap-stack-btn"
          aria-label="Отдалить"
          title="Отдалить"
          onClick={() => setZoom((z) => Math.max(0.6, Number((z - 0.2).toFixed(2))))}
        >
          <MinusOutlined />
        </button>
        <button
          type="button"
          className="pmap-stack-btn"
          aria-label="Весь этаж"
          title="Весь этаж"
          onClick={() => {
            setZoom(1.08);
            setPan({ x: 0, y: 0 });
          }}
        >
          <span style={{ fontSize: 13, fontWeight: 600 }}>[ ]</span>
        </button>
      </div>

      {/* Floor Selector (Bottom-Right — shifts up above mobile bottom sheet!) */}
      <div className={`pmap-floor-stack ${isMobile ? 'is-mobile-floor' : ''}`}>
        {campus.floors.map((fl) => {
          const hasRoute = routeFloors.has(fl);
          return (
            <button
              key={fl}
              type="button"
              className={`pmap-floor-btn ${fl === floor ? 'is-active' : ''}`}
              onClick={() => setFloor(fl)}
            >
              <span>{fl}</span>
              {hasRoute && <span className="pmap-floor-route-dot" />}
            </button>
          );
        })}
      </div>

      {/* Interactive Architectural SVG Floor Plan */}
      <div
        className="pmap-canvas"
        onWheel={handleWheel}
        onMouseDown={(e) => {
          dragRef.current = {
            active: true,
            moved: false,
            sx: e.clientX,
            sy: e.clientY,
            px: pan.x,
            py: pan.y,
          };
        }}
        onMouseMove={(e) => {
          if (!dragRef.current.active) return;
          const dx = e.clientX - dragRef.current.sx;
          const dy = e.clientY - dragRef.current.sy;
          if (Math.abs(dx) > 4 || Math.abs(dy) > 4) dragRef.current.moved = true;
          setPan({ x: dragRef.current.px + dx, y: dragRef.current.py + dy });
        }}
        onMouseUp={() => {
          dragRef.current.active = false;
        }}
        onMouseLeave={() => {
          dragRef.current.active = false;
        }}
      >
        <svg
          aria-label="План этажа"
          viewBox={`${vbX} ${vbY} ${vbW} ${vbH}`}
          className="pmap-svg"
          style={{
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
          }}
        >
          <defs>
            <filter id="pmapRouteGlow" x="-20%" y="-20%" width="140%" height="140%">
              <feGaussianBlur stdDeviation="3.5" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>

          {floorPlan.corridors.map((corr) => {
            const isTraversed = corr.nodeIds.some((nid) => highlightedCorridorNodes.has(nid));
            return (
              <polygon
                key={corr.id}
                points={pointsToAttr(corr.polygon)}
                className={`pmap-corridor ${isTraversed ? 'is-route' : ''}`}
              />
            );
          })}

          {floorPlan.rooms.map((r) => {
            const isSelected = selectedRoom?.id === r.id && !routeOpen;
            const isStart = routeOpen && fromRoom?.id === r.id;
            const isEnd = routeOpen && toRoom?.id === r.id;
            return (
              <g
                key={r.id}
                role="button"
                tabIndex={0}
                aria-label={`Помещение ${r.name}`}
                className="pmap-room-group"
                onClick={(e) => {
                  e.stopPropagation();
                  if (dragRef.current.moved) return;
                  handleSelectRoom(r);
                }}
              >
                <polygon
                  points={pointsToAttr(r.polygon)}
                  className={[
                    'pmap-room-poly',
                    isSelected ? 'is-selected' : '',
                    isStart || isEnd ? 'is-route-endpoint' : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                />
                {r.poi === 'Туалет М' || r.poi === 'Туалет Ж' ? (
                  <g transform={`translate(${r.cx}, ${r.cy})`}>
                    <circle cx="0" cy="-9" r="2.2" className="pmap-poi-glyph" />
                    <path d="M -2.5 -5 L 2.5 -5 L 2 1 L -2 1 Z" className="pmap-poi-glyph" />
                    <text
                      x="0"
                      y="10"
                      textAnchor="middle"
                      className="pmap-room-label"
                      style={{ fontSize: r.fontSize || 8 }}
                    >
                      {r.name}
                    </text>
                  </g>
                ) : (
                  <text
                    x={r.cx}
                    y={r.cy + 3.5}
                    textAnchor="middle"
                    className="pmap-room-label"
                    style={{ fontSize: r.fontSize || 10.5 }}
                  >
                    {r.name}
                  </text>
                )}
              </g>
            );
          })}

          {floorPlan.stairsIcons.map((st, idx) => (
            <g key={idx} transform={`translate(${st.x}, ${st.y})`} className="pmap-stairs-marker">
              <rect x="-7" y="-7" width="14" height="14" rx="3" fill="rgba(47, 109, 246, 0.22)" />
              <path
                d="M -4 3 L -1 3 L -1 0 L 2 0 L 2 -3 L 4 -3"
                fill="none"
                stroke="#4d88ff"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </g>
          ))}

          {currentFloorRouteSteps.map((step, idx) => (
            <g key={`route-${idx}`}>
              <polyline
                points={pointsToAttr(step.points)}
                fill="none"
                stroke="#2f6df6"
                strokeWidth="4"
                strokeLinecap="round"
                strokeLinejoin="round"
                filter="url(#pmapRouteGlow)"
              />
              <polyline
                points={pointsToAttr(step.points)}
                fill="none"
                stroke="#6ca0ff"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </g>
          ))}

          {computedRoute && computedRoute.from.floor === floor && (
            <g transform={`translate(${computedRoute.from.cx}, ${computedRoute.from.cy})`}>
              <circle r="5.5" fill="#2f6df6" stroke="#ffffff" strokeWidth="2" />
              <g transform="translate(0, -24)">
                <rect
                  x={-(computedRoute.from.name.length * 4 + 14)}
                  y="-11"
                  width={computedRoute.from.name.length * 8 + 28}
                  height="22"
                  rx="6"
                  fill="#ffffff"
                />
                <text
                  x="0"
                  y="4"
                  textAnchor="middle"
                  fill="#141414"
                  fontSize="11"
                  fontWeight="600"
                >
                  {computedRoute.from.name}
                </text>
              </g>
            </g>
          )}

          {computedRoute && computedRoute.to.floor === floor && (
            <g transform={`translate(${computedRoute.to.cx}, ${computedRoute.to.cy})`}>
              <circle r="6" fill="#0d1b38" stroke="#3c89e8" strokeWidth="3" />
              <g transform="translate(0, -24)">
                <rect
                  x={-(computedRoute.to.name.length * 4 + 14)}
                  y="-11"
                  width={computedRoute.to.name.length * 8 + 28}
                  height="22"
                  rx="6"
                  fill="#2f6df6"
                />
                <text
                  x="0"
                  y="4"
                  textAnchor="middle"
                  fill="#ffffff"
                  fontSize="11"
                  fontWeight="600"
                >
                  {computedRoute.to.name}
                </text>
              </g>
            </g>
          )}
        </svg>
      </div>
    </div>
  );
};
