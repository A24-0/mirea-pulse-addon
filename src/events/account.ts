import { createContext, useContext } from 'react';
import type { User } from '../types';

declare const __PULSE_SHARED__: boolean;
export const shared = __PULSE_SHARED__;
export const EventUser = createContext<User | null>(null);
export const demoStaff = () => sessionStorage.getItem('pulse.events.role') === 'staff';
export function useStaff() {
  const user = useContext(EventUser);
  return shared ? user?.role === 'officer' : demoStaff();
}
export function useStorageKey(name: string) {
  const user = useContext(EventUser);
  return 'pulse.events.' + name + (shared ? '.' + (user?.id ?? 'guest') : '');
}

export const EventSubjects = createContext<string[]>([]);
export function useEventAccess() {
  const user = useContext(EventUser);
  return !shared || !!user;
}
