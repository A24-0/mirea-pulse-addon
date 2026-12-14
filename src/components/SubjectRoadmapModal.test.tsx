import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, getSubjectRoadmap } from '../api/client';
import { LessonItem, SubjectRoadmapResponse } from '../types';
import { LessonWithDeadlinesCard } from './LessonWithDeadlinesCard';
import { SubjectRoadmapModal } from './SubjectRoadmapModal';

vi.mock('../api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/client')>();
  return { ...actual, getSubjectRoadmap: vi.fn() };
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
const api = vi.mocked(getSubjectRoadmap);

function fixture(): SubjectRoadmapResponse {
  return {
    group: 'ЭФБО-13-24',
    subjectId: '1',
    subjectName: 'Программирование',
    courseId: 1,
    dataSource: 'live',
    earnedXp: 10,
    xpPerAssignment: 10,
    totalNodes: 3,
    submittedNodes: 1,
    milestonesTotal: 0,
    milestonesSubmitted: 0,
    earnedPoints: 8,
    maxPoints: 30,
    progressPercent: 33,
    nodes: [
      {
        id: 'R2',
        sdoModId: '2',
        title: 'Практика №2',
        status: 'overdue',
        sdoDueAt: '2027-03-09T18:00:00+03:00',
        isCurrentNext: false,
        earnedXp: 0,
      },
      {
        id: 'R1',
        sdoModId: '1',
        title: 'Практика №1',
        status: 'submitted',
        sdoDueAt: '2027-03-10T10:00:00+03:00',
        submittedAt: '2027-03-10T09:59:00+03:00',
        isCurrentNext: false,
        earnedXp: 10,
      },
      {
        id: 'R3',
        sdoModId: '3',
        title: 'Практика №3',
        status: 'upcoming',
        sdoDueAt: '2027-03-11T18:00:00+03:00',
        isCurrentNext: true,
        earnedXp: 0,
      },
    ].map((n) => ({
      ...n,
      groupId: 'G',
      courseId: 1,
      subjectName: 'Программирование',
      kind: 'assign',
      dueSource: 'assign_page',
      isStaleSdoDue: false,
      isSubmitted: n.status === 'submitted',
      sdoUrl: `https://online-edu.mirea.ru/mod/assign/view.php?id=${n.sdoModId}`,
      strategy: 'on_or_before_class',
      nodeTier: 'step',
      stepKind: 'practice',
      shortLabel: n.title,
      stageIndex: 1,
    })) as SubjectRoadmapResponse['nodes'],
  };
}
function show(onClose = vi.fn(), mobile = false) {
  return render(
    <SubjectRoadmapModal
      subject="Программирование"
      subjectId="1"
      activeGroup="ЭФБО-13-24"
      isMobile={mobile}
      onClose={onClose}
    />
  );
}

describe('compact subject roadmap', () => {
  it('opens the roadmap from the subject title and keeps lesson navigation separate', async () => {
    const openMap = vi.fn(),
      openLesson = vi.fn();
    const lesson: LessonItem = {
      id: 'lesson-1',
      subject: 'Программирование',
      type: 'ПР',
      attendance: 'none',
      pairNumber: 1,
      timeStart: '09:00',
      timeEnd: '10:30',
      room: '101',
      teacher: 'Преподаватель',
      groupName: 'G',
      campusId: '1',
      sdoUrl: '',
    };
    render(
      <LessonWithDeadlinesCard
        lesson={lesson}
        onOpenLesson={openLesson}
        onSelectDeadline={vi.fn()}
        onOpenRoadmap={openMap}
      />
    );
    await userEvent.click(screen.getByRole('button', { name: 'Программирование' }));
    expect(openMap).toHaveBeenCalledWith('Программирование');
    expect(openLesson).not.toHaveBeenCalled();
    expect(screen.queryByTestId('lesson-roadmap-btn')).toBeNull();
    expect(screen.getByRole('img', {name:'Посещаемость: не отмечена'})).toBeTruthy();
    await userEvent.click(screen.getByRole('link', { name: '101' }));
    expect(openLesson).toHaveBeenCalledWith('lesson-1');
  });
  it('loads by subjectId, shows progress, separate XP and points, and opens every assignment', async () => {
    api.mockResolvedValue(fixture());
    show();
    await screen.findByRole('heading', { name: 'Программирование' });
    await screen.findByText('Ближайшая');
    expect(api.mock.calls[0][0]).toMatchObject({ subjectId: '1', group: 'ЭФБО-13-24' });
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('33');
    expect(screen.getByText('Опыт за сдачу вовремя')).toBeTruthy();
    expect(screen.getByText('Учебные баллы')).toBeTruthy();
    const nodes = screen.getAllByTestId('roadmap-node');
    expect(nodes.map((n) => n.querySelector('strong')?.textContent)).toEqual([
      'Практика №2',
      'Практика №1',
      'Практика №3',
    ]);
    expect(nodes[2].getAttribute('aria-expanded')).toBe('true');
    const user = userEvent.setup();
    for (const [index, id] of ['2', '1', '3'].entries()) {
      await user.click(nodes[index]);
      expect(screen.getByRole('link', { name: /Открыть в СДО/ }).getAttribute('href')).toBe(
        `https://online-edu.mirea.ru/mod/assign/view.php?id=${id}`
      );
    }
  });

  it('handles an empty subject and fully submitted work', async () => {
    const data = fixture();
    api.mockResolvedValueOnce({
      ...data,
      nodes: [],
      totalNodes: 0,
      submittedNodes: 0,
      progressPercent: 0,
    });
    const view = show();
    await screen.findByTestId('roadmap-empty-state');
    expect(screen.queryByText('Все работы сданы!')).toBeNull();
    view.unmount();
    api.mockResolvedValue({
      ...data,
      submittedNodes: 3,
      progressPercent: 100,
      nodes: data.nodes.map((n) => ({ ...n, status: 'submitted', isCurrentNext: false })),
    });
    show();
    await screen.findByText('Все работы сданы!');
    expect(screen.queryByText('Ближайшая')).toBeNull();
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('100');
  });

  it('shows loading and retries an API failure', async () => {
    api
      .mockRejectedValueOnce(new ApiError(503, 'ERR_SDO', 'СДО недоступна'))
      .mockResolvedValueOnce(fixture());
    show();
    expect(screen.getByRole('status').textContent).toContain('Загружаем');
    expect((await screen.findByRole('alert')).textContent).toBe('СДО недоступна');
    await userEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    await screen.findByText('Ближайшая');
    expect(api).toHaveBeenCalledTimes(2);
  });

  it('closes on Escape, traps focus and restores focus on mobile', async () => {
    api.mockResolvedValue(fixture());
    const trigger = document.createElement('button');
    document.body.append(trigger);
    trigger.focus();
    const onClose = vi.fn();
    const view = show(onClose, true);
    await screen.findByText('Ближайшая');
    const dialog = screen.getByRole('dialog');
    expect(dialog.closest('.is-mobile')).toBeTruthy();
    const close = within(dialog).getByRole('button', { name: 'Закрыть карту предмета' });
    close.focus();
    await userEvent.tab({ shift: true });
    expect(document.activeElement).toBe(screen.getByRole('link'));
    await userEvent.tab();
    expect(document.activeElement).toBe(close);
    await userEvent.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledOnce();
    view.unmount();
    expect(document.activeElement).toBe(trigger);
    trigger.remove();
  });

  it('cancels a request when dismissed and rejects unsafe SDO URLs', async () => {
    const data = fixture();
    data.nodes[2].sdoUrl = 'javascript:alert(1)';
    api.mockResolvedValue(data);
    const view = show();
    await screen.findByText('Ссылка на работу пока недоступна.');
    expect(screen.queryByRole('link')).toBeNull();
    const signal = api.mock.calls[0][0].signal;
    view.unmount();
    expect(signal?.aborted).toBe(true);
  });
});
