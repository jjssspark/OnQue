// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, onTestFinished, test, vi } from 'vitest';
import type { DocumentRecord, Todo } from '@/lib/api';

// 테스트가 그룹을 바꾸면 화면이 다시 그려지면서 이 값을 읽는다.
const workspace = vi.hoisted(() => ({ currentGroupId: 1 as number | null, todos: [] as Todo[] }));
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
    todos: workspace.todos,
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
  workspace.todos = [];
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

// 넓은 화면(lg, 1024px 이상)인지 테스트가 정한다. jsdom에는 matchMedia와 scrollIntoView가 없다.
function setWideScreen(isWide: boolean) {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: isWide && query.includes('1024px'),
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
}

function renderWithOneTodo() {
  workspace.todos = [
    { id: 7, content: '견적서 보내기', due_date: null, is_done: false, created_at: '2026-12-17T00:00:00Z' },
  ];
  const scrolled = vi.fn();
  Element.prototype.scrollIntoView = scrolled;
  render(<DashboardPage />);
  return scrolled;
}

test('좁은 화면에서 항목을 누르면 아래에 있는 상세로 스크롤하고 포커스를 옮긴다', () => {
  setWideScreen(false);
  const header = document.createElement('div');
  header.setAttribute('data-sticky-header', '');
  header.getBoundingClientRect = () => ({ height: 60 }) as DOMRect;
  document.body.appendChild(header);
  onTestFinished(() => header.remove());
  const scrolled = renderWithOneTodo();

  fireEvent.click(screen.getByRole('button', { name: /견적서 보내기/ }));

  const detail = screen.getByRole('region', { name: '선택한 항목 상세' });
  expect(scrolled).toHaveBeenCalledTimes(1);
  // 위에 붙은 메뉴 바(60px) 밑에 가려지지 않게 그만큼 + 16px 띄운다.
  expect(detail.style.scrollMarginTop).toBe('76px');
  expect(scrolled.mock.contexts[0]).toBe(detail);
  expect(document.activeElement).toBe(detail);
});

test('넓은 화면에서는 상세가 옆에 보이므로 스크롤도 포커스 이동도 하지 않는다', () => {
  setWideScreen(true);
  const scrolled = renderWithOneTodo();
  const itemButton = screen.getByRole('button', { name: /견적서 보내기/ });

  itemButton.focus();
  fireEvent.click(itemButton);

  expect(scrolled).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(itemButton);
});

test('좁은 화면의 목록으로 버튼은 방금 고른 항목으로 돌아간다', () => {
  setWideScreen(false);
  renderWithOneTodo();
  const itemButton = screen.getByRole('button', { name: /견적서 보내기/ });
  fireEvent.click(itemButton);

  fireEvent.click(screen.getByRole('button', { name: '목록으로' }));

  expect(document.activeElement).toBe(itemButton);
});
