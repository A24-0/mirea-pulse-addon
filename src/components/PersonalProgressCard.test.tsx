import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { getPersonalGamification } from '../api/client';
import { PersonalProgressCard } from './PersonalProgressCard';

vi.mock('../api/client', () => ({ getPersonalGamification: vi.fn() }));
const api = vi.mocked(getPersonalGamification);
const result = {
  totalXp: 110,
  level: 2,
  xpInLevel: 10,
  xpPerLevel: 100,
  xpRemaining: 90,
  rewardedAssignments: 11,
  dataSource: 'mirea',
};
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

it('shows only personal XP and progress towards the next level', async () => {
  api.mockResolvedValue(result);
  render(<PersonalProgressCard userId="A" />);
  await screen.findByText('Уровень 2');
  expect(screen.getByText('До уровня 3: 90 XP')).toBeTruthy();
  expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('10');
  expect(screen.queryByText(/место|лидерборд/i)).toBeNull();
});

it('clears previous account progress and cancels its request on account change', async () => {
  api.mockResolvedValueOnce(result).mockImplementationOnce(() => new Promise(() => {}));
  const view = render(<PersonalProgressCard userId="A" />);
  await screen.findByText('Уровень 2');
  const oldSignal = api.mock.calls[0][0];
  view.rerender(<PersonalProgressCard userId="B" />);
  expect(oldSignal?.aborted).toBe(true);
  expect(screen.queryByText('Уровень 2')).toBeNull();
  expect(screen.getByRole('status')).toBeTruthy();
});

it('allows retry and does not request personal data for guests', async () => {
  const guest = render(<PersonalProgressCard />);
  expect(api).not.toHaveBeenCalled();
  guest.unmount();
  api.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(result);
  render(<PersonalProgressCard userId="A" />);
  await screen.findByRole('alert');
  await userEvent.click(
    screen.getByRole('button', { name: 'Повторить загрузку личного прогресса' })
  );
  await screen.findByText('Уровень 2');
  expect(api).toHaveBeenCalledTimes(2);
});

it('opens earned badges from the profile and refreshes after study XP', async () => {
  api.mockResolvedValue({
    ...result,
    totalXp: 30,
    level: 1,
    xpInLevel: 30,
    rewardedAssignments: 3,
  });
  const user = userEvent.setup();
  render(<PersonalProgressCard userId='A' />);
  const button = await screen.findByRole('button', {
    name: /Достижения: 2 из 5/,
  });
  await user.click(button);
  expect(screen.getAllByLabelText('Получено')).toHaveLength(2);
  window.dispatchEvent(
    new CustomEvent('pulse:study-xp-updated', { detail: { totalStudyXp: 70 } }),
  );
  await screen.findByText('Уровень 2');
  expect(screen.getAllByLabelText('Получено')).toHaveLength(4);
  await user.click(button);
  expect(screen.queryByText('Эрудит')).toBeNull();
});
