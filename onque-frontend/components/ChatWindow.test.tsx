// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, expect, test, vi } from 'vitest';
import type { ChatMessageRecord, ChatRoomRecord } from '@/lib/api';

const api = vi.hoisted(() => ({
  getChatMessages: vi.fn(() => Promise.resolve([] as ChatMessageRecord[])),
  sendChatMessage: vi.fn(),
  updateChatRoom: vi.fn(),
}));

vi.mock('@/lib/api', () => api);
vi.mock('@/components/AuthContext', () => ({ useAuth: () => ({ user: { id: 1, name: '김데모' } }) }));
vi.mock('@/components/WorkspaceContext', () => ({
  useWorkspace: () => ({ applySnapshot: vi.fn(), aiBudget: null, refresh: vi.fn() }),
}));
vi.mock('@/components/RoomMembers', () => ({ RoomMembers: () => null }));
vi.mock('@/components/ChatIntroNotice', () => ({ ChatIntroNotice: () => null }));

import { ChatWindow } from './ChatWindow';

// jsdom에는 스크롤이 없다. 새 메시지마다 맨 아래로 내리는 effect가 부른다.
beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const ROOM: ChatRoomRecord = {
  id: 7,
  group_id: 1,
  name: 'A사 방',
  ai_mode: false,
  commitment_scan: true,
  member_count: 2,
  created_at: '2026-12-20T00:00:00Z',
  last_message: null,
};

const NOTICE: ChatMessageRecord = {
  id: 99,
  room_id: 7,
  sender: '비서',
  content: '김데모님이 약속 자동 찾기를 껐습니다.',
  is_bot: true,
  created_at: '2026-12-20T00:01:00Z',
};

function renderWindow(onRoomChange = vi.fn()) {
  render(
    <ChatWindow
      room={ROOM}
      onClose={vi.fn()}
      onMessageSent={vi.fn()}
      onMemberCountChange={vi.fn()}
      onLeave={vi.fn()}
      onRoomChange={onRoomChange}
    />,
  );
  return onRoomChange;
}

test('약속 자동 찾기 스위치는 방의 지금 상태를 보여준다', async () => {
  renderWindow();

  const toggle = await screen.findByRole('switch', { name: /약속 자동 찾기/ });
  expect(toggle.getAttribute('aria-checked')).toBe('true');
});

test('스위치를 끄면 서버에 저장하고, 방에 남은 안내를 대화에 붙이고, 목록에도 알린다', async () => {
  const changed = { ...ROOM, commitment_scan: false, last_message: NOTICE };
  api.updateChatRoom.mockResolvedValue({ room: changed, bot_message: NOTICE });
  const onRoomChange = renderWindow();

  fireEvent.click(await screen.findByRole('switch', { name: /약속 자동 찾기/ }));

  expect(await screen.findByText(NOTICE.content)).toBeTruthy();
  expect(api.updateChatRoom).toHaveBeenCalledWith(7, { commitment_scan: false });
  expect(screen.getByRole('switch', { name: /약속 자동 찾기/ }).getAttribute('aria-checked')).toBe(
    'false',
  );
  expect(onRoomChange).toHaveBeenCalledWith(changed);
});

test('저장에 실패하면 스위치는 원래대로 두고 이유를 알린다', async () => {
  api.updateChatRoom.mockRejectedValue(new Error('네트워크 오류'));
  const onRoomChange = renderWindow();

  fireEvent.click(await screen.findByRole('switch', { name: /약속 자동 찾기/ }));

  expect((await screen.findByRole('alert')).textContent).toContain('약속 자동 찾기를 바꾸지 못했습니다');
  expect(screen.getByRole('switch', { name: /약속 자동 찾기/ }).getAttribute('aria-checked')).toBe(
    'true',
  );
  expect(onRoomChange).not.toHaveBeenCalled();
});
