import React from 'react';
import {
  BookOutlined,
  CalendarOutlined,
  CompassOutlined,
  IdcardOutlined,
  LaptopOutlined,
  OrderedListOutlined,
  ScheduleOutlined,
  TrophyOutlined,
} from '@ant-design/icons';
import { NotificationItem, QuickServiceId } from '../types';

export interface QuickServiceDef {
  id: QuickServiceId;
  title: string;
  path: string;
  gradient: string;
  icon: React.ReactNode;
}

export const QUICK_SERVICES: QuickServiceDef[] = [
  {
    id: 'events',
    title: 'Мероприятия',
    path: '/events',
    gradient: 'linear-gradient(180deg, #468ef5 0%, #1554b8 100%)',
    icon: <TrophyOutlined />,
  },
  {
    id: 'schedule',
    title: 'Сравнение расписаний',
    path: '/services/schedule',
    gradient: 'linear-gradient(180deg, #9254de 0%, #531dab 100%)',
    icon: <CalendarOutlined />,
  },
  {
    id: 'my-schedule',
    title: 'Мои расписания',
    path: '/services/my-schedule',
    gradient: 'linear-gradient(180deg, #ffaf3e 0%, #ed5e05 100%)',
    icon: <ScheduleOutlined />,
  },
  {
    id: 'acs',
    title: 'Мой пропуск',
    path: '/services/acs',
    gradient: 'linear-gradient(180deg, rgba(54, 207, 201, 0.75) 0%, rgba(8, 151, 156, 0.75) 100%)',
    icon: <IdcardOutlined />,
  },
  {
    id: 'group',
    title: 'Учебная группа',
    path: '/services/group',
    gradient: 'linear-gradient(180deg, #bae637 0%, #7cb305 100%)',
    icon: <OrderedListOutlined />,
  },
  {
    id: 'disciplines',
    title: 'Дисциплины',
    path: '/services/merged-disciplines',
    gradient: 'linear-gradient(180deg, #ff4d4f 0%, #cf1322 100%)',
    icon: <BookOutlined />,
  },
  {
    id: 'reservations',
    title: 'Проектная зона',
    path: '/services/reservations',
    gradient:
      'radial-gradient(circle at 80% 20%, rgba(56, 189, 248, 0.35), transparent 55%), linear-gradient(135deg, #2b5876 0%, #1d3557 55%, #16263d 100%)',
    icon: <LaptopOutlined />,
  },
  {
    id: 'maps',
    title: 'Карта',
    path: '/services/maps',
    gradient: 'linear-gradient(180deg, rgba(146, 16, 120, 0.8) 0%, rgba(127, 33, 1, 0.8) 100%)',
    icon: <CompassOutlined />,
  },
];

export function getQuickServiceById(id: QuickServiceId): QuickServiceDef {
  return QUICK_SERVICES.find((s) => s.id === id) || QUICK_SERVICES[QUICK_SERVICES.length - 1];
}

export const INITIAL_NOTIFICATIONS: NotificationItem[] = [
  {
    id: 'n-5',
    dateGroup: '03 декабря 2026',
    time: '19:20',
    title: 'Изменения в расписании',
    body: 'Есть изменения в следующих расписаниях:\n- Группа ЭФБО-13-24\nПроверьте их в сервисе "Мои расписания"',
    unread: true,
    targetPath: '/services/my-schedule',
  },
];
