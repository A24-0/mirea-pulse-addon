import { describe, expect, it } from 'vitest';
import v78Raw from '../../public/maps/v78.json';
import v86Raw from '../../public/maps/v86.json';
import mp1Raw from '../../public/maps/mp1.json';
import s20Raw from '../../public/maps/s20.json';
import {
  computeCampusRoute,
  findNearestPoiRoom,
  findRoomByDeepLink,
  parseCampusFile,
  PULSE_CAMPUSES,
  RawCampusFile,
  searchCampusRooms,
} from './pulseMapEngine';

const RAW_BY_SLUG: Record<string, unknown> = {
  v78: v78Raw,
  v86: v86Raw,
  mp1: mp1Raw,
  s20: s20Raw,
};

function loadCampusSync(slug: string) {
  return parseCampusFile(RAW_BY_SLUG[slug] as RawCampusFile);
}

describe('pulseMapEngine — реальные карты всех 4 кампусов МИРЭА', () => {
  it('парсит все 4 кампуса без NaN координат и с верным числом этажей', () => {
    for (const meta of PULSE_CAMPUSES) {
      const campus = loadCampusSync(meta.id);
      expect(campus.title).toBe(meta.title);
      expect(campus.floors).toHaveLength(meta.floorsCount);
      expect(campus.mainEntrance).not.toBeNull();
      expect(campus.allNamedRooms.length).toBeGreaterThan(100);
      expect(Number.isFinite(campus.campusBBox.minX)).toBe(true);
      expect(Number.isFinite(campus.campusBBox.maxY)).toBe(true);
      for (const fl of campus.floors) {
        expect(fl.rooms.length).toBeGreaterThanOrEqual(1);
        for (const r of fl.rooms) {
          expect(Number.isFinite(r.center.x)).toBe(true);
          expect(Number.isFinite(r.center.y)).toBe(true);
          expect(r.pathD.startsWith('M')).toBe(true);
        }
      }
    }
  });

  it('строит реальный многоэтажный маршрут на Стромынке 20 (Главный вход -> 200)', () => {
    const s20 = loadCampusSync('s20');
    const from = s20.mainEntrance!;
    const to = findRoomByDeepLink(s20, '200');
    expect(to).not.toBeNull();
    expect(to!.name).toBe('200');
    expect(from.layerId).not.toBe(to!.layerId);

    const route = computeCampusRoute(s20, from, to!);
    expect(route).not.toBeNull();
    expect(route!.legs.length).toBeGreaterThanOrEqual(2);
    expect(route!.legs[0].transitionAfter?.direction).toBe('up');
    for (const leg of route!.legs) {
      expect(leg.waypoints.length).toBeGreaterThanOrEqual(2);
      for (const pt of leg.waypoints) {
        expect(Number.isFinite(pt.x)).toBe(true);
        expect(Number.isFinite(pt.y)).toBe(true);
      }
    }
  });

  it('строит многоэтажные маршруты на Вернадского 78, Вернадского 86 и Малой Пироговской 1', () => {
    const cases: [string, string][] = [
      ['v78', 'А-218'],
      ['v86', 'Л-026а'],
      ['mp1', 'А-113'],
    ];
    for (const [slug, targetName] of cases) {
      const campus = loadCampusSync(slug);
      const from = campus.mainEntrance!;
      const to = findRoomByDeepLink(campus, targetName);
      expect(to, `Room ${targetName} in ${slug}`).not.toBeNull();
      const route = computeCampusRoute(campus, from, to!);
      expect(route, `Route to ${targetName} in ${slug}`).not.toBeNull();
      expect(route!.legs.length).toBeGreaterThanOrEqual(1);
    }
  });

  it('находит помещения по поиску и ближайший POI (Туалет)', () => {
    const v78 = loadCampusSync('v78');
    const hits = searchCampusRooms(v78, 'А-218');
    expect(hits.some((r) => r.name === 'А-218')).toBe(true);

    const toilet = findNearestPoiRoom(v78, v78.mainEntrance!, 'Туалет');
    expect(toilet).not.toBeNull();
  });
});
