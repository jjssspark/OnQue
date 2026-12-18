// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { DocumentRecord } from '@/lib/api';

// 테스트가 그룹을 바꾸면 화면이 다시 그려지면서 이 값을 읽는다.
const workspace = vi.hoisted(() => ({ currentGroupId: 1 as number | null }));
const pendingDocuments = vi.hoisted(
  () => new Map<number, (docs: DocumentRecord[]) => void>(),
);

vi.mock('@/components/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 1, name: '김데모' },
    groups: [
      { id: 1, name: 'A팀' },
      { id: 2, name: 'B팀' },
    ],
    refreshMe: vi.fn(),
  }),
}));

vi.mock('@/components/WorkspaceContext', () => ({
  useWorkspace: () => ({
    currentGroupId: workspace.currentGroupId,
    todos: [],
    schedules: [],
    toggleTodo: vi.fn(),
    error: null,
    loading: false,
  }),
}));

// 요약 목록 응답이 언제 도착할지 테스트가 직접 정한다.
vi.mock('@/lib/api', () => ({
  getDocuments: (groupId: number) =>
    new Promise<DocumentRecord[]>((resolve) => pendingDocuments.set(groupId, resolve)),
  getCommitmentsPage: () => Promise.resolve({ data: [], meta: null }),
}));

// 이 테스트와 상관없는 패널은 자기 API를 따로 부르므로 빈 자리로 바꾼다.
vi.mock('@/components/CommitmentPanel', () => ({ default: () => null }));
vi.mock('@/components/ClientPanel', () => ({ default: () => null }));
vi.mock('@/components/ReceivedInvitations', () => ({ ReceivedInvitations: () => null }));
vi.mock('@/components/dashboard/BudgetGauge', () => ({ BudgetGauge: () => null }));

import DashboardPage from './page';

function summaryOf(groupName: string): DocumentRecord {
  return {
    id: groupName === 'A팀' ? 10 : 20,
    source_type: 'document',
    category: '기획',
    filename: `${groupName}_회의록.txt`,
    summary: `${groupName} 회의 요약`,
    structured: null,
    created_at: '2026-12-17T00:00:00Z',
  };
}

beforeEach(() => {
  workspace.currentGroupId = 1;
  pendingDocuments.clear();
});

afterEach(cleanup);

test('그룹을 바꾼 뒤 늦게 온 이전 그룹 요약은 새 그룹 화면에 나오지 않는다', async () => {
  const { rerender } = render(<DashboardPage />);

  // A팀 요약 응답이 오기 전에 B팀으로 바꾼다.
  workspace.currentGroupId = 2;
  rerender(<DashboardPage />);

  await act(async () => {
    pendingDocuments.get(2)!([]);
  });
  await act(async () => {
    pendingDocuments.get(1)!([summaryOf('A팀')]);
  });

  expect(screen.queryByText('A팀 회의 요약')).toBeNull();
  expect(screen.getByText('아직 만든 요약이 없습니다.')).toBeTruthy();
});

test('그룹을 바꾸면 새 그룹의 요약이 나온다', async () => {
  const { rerender } = render(<DashboardPage />);
  await act(async () => {
    pendingDocuments.get(1)!([summaryOf('A팀')]);
  });
  expect(screen.getByText('A팀 회의 요약')).toBeTruthy();

  workspace.currentGroupId = 2;
  rerender(<DashboardPage />);
  await act(async () => {
    pendingDocuments.get(2)!([summaryOf('B팀')]);
  });

  expect(screen.queryByText('A팀 회의 요약')).toBeNull();
  expect(screen.getByText('B팀 회의 요약')).toBeTruthy();
});
