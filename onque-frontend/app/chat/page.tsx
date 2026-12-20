'use client';

import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { ChatWindow } from '@/components/ChatWindow';
import { useWorkspace } from '@/components/WorkspaceContext';
import { PageShell } from '@/components/PageShell';
import { SkeletonList } from '@/components/ui/Skeleton';
import {
  createChatRoom,
  deleteChatRoom,
  listChatRooms,
  type ChatMessageRecord,
  type ChatRoomRecord,
} from '@/lib/api';

function formatRelative(iso: string): string {
  const then = new Date(iso);
  const diffMinutes = Math.floor((Date.now() - then.getTime()) / 60000);
  if (diffMinutes < 1) return '방금';
  if (diffMinutes < 60) return `${diffMinutes}분 전`;
  if (diffMinutes < 60 * 24) return `${Math.floor(diffMinutes / 60)}시간 전`;
  return then.toLocaleDateString('ko-KR', { month: 'numeric', day: 'numeric' });
}

/** 방 이름에서 만든 이니셜. 목록에서 방을 눈으로 빨리 구분하게 해준다. */
function initial(name: string): string {
  return name.trim().slice(0, 1) || '#';
}

const CHAT_DESCRIPTION = (
  <>
    주제별로 방을 나눠 팀원과 대화하세요. 방을 만들면 나만 들어와 있고, 채팅창 오른쪽 위
    인원 버튼으로 같은 그룹 사람을 초대합니다. AI는 평소엔 끼어들지 않고,{' '}
    <span className="font-mono text-blue">/help</span> 로 부를 때만 들어와 요약·문서 작성·할
    일 등록을 대신합니다.
  </>
);

/** useSearchParams는 정적 렌더링되는 페이지에서 Suspense 없이 쓰면 프로덕션
 * 빌드가 실패한다(next/dist/docs .../use-search-params.md). 경계를 여기 둔다. */
export default function ChatPage() {
  return (
    <Suspense fallback={null}>
      <ChatPageContent />
    </Suspense>
  );
}

function ChatPageContent() {
  const { currentGroupId } = useWorkspace();
  const searchParams = useSearchParams();
  // 약속 카드의 "대화 보기"가 붙여 보내는 값. 숫자가 아니면 없는 것으로 친다.
  const requestedRoomId = Number(searchParams.get('room')) || null;
  const [rooms, setRooms] = useState<ChatRoomRecord[]>([]);
  const [openRoom, setOpenRoom] = useState<ChatRoomRecord | null>(null);
  const [newRoomName, setNewRoomName] = useState('');
  const [creating, setCreating] = useState(false);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');

  const load = useCallback(async (groupId: number) => {
    try {
      setRooms(await listChatRooms(groupId));
      setErrorMsg('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '채팅방을 불러오지 못했습니다.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (currentGroupId === null) {
      setRooms([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    load(currentGroupId);
  }, [currentGroupId, load]);

  // 링크로 들어왔으면 그 방을 열어준다. 한 번만 소비하는 이유: 창을 닫으면
  // openRoom이 null이 되는데, 파라미터에 계속 반응하면 곧바로 다시 열려서
  // 닫을 수 없는 창이 된다.
  const roomOpenedFromLinkRef = useRef(false);
  useEffect(() => {
    if (roomOpenedFromLinkRef.current) return;
    if (requestedRoomId === null || currentGroupId === null || loading) return;

    roomOpenedFromLinkRef.current = true;
    const target = rooms.find((r) => r.id === requestedRoomId);
    if (target) {
      setOpenRoom(target);
      return;
    }
    // 조용히 목록만 보여주면 링크가 고장 난 것처럼 보인다. 왜 못 여는지 말한다.
    setErrorMsg('그 대화방을 열 수 없습니다. 삭제됐거나 초대받지 않은 방입니다.');
  }, [requestedRoomId, currentGroupId, loading, rooms]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = newRoomName.trim();
    if (!name || creating || currentGroupId === null) return;

    setCreating(true);
    setErrorMsg('');
    try {
      const room = await createChatRoom(currentGroupId, name);
      setRooms((prev) => [...prev, room]);
      setNewRoomName('');
      setOpenRoom(room);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '채팅방 생성에 실패했습니다.');
    } finally {
      setCreating(false);
    }
  };

  const handleDelete = async (room: ChatRoomRecord) => {
    setErrorMsg('');
    try {
      await deleteChatRoom(room.id);
      setRooms((prev) => prev.filter((r) => r.id !== room.id));
      if (openRoom?.id === room.id) setOpenRoom(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '채팅방 삭제에 실패했습니다.');
    }
  };

  const handleRoomChange = useCallback((changed: ChatRoomRecord) => {
    setRooms((prev) => prev.map((r) => (r.id === changed.id ? changed : r)));
  }, []);

  const handleMessageSent = useCallback(
    (roomId: number, message: ChatMessageRecord, aiMode: boolean) => {
      setRooms((prev) =>
        prev.map((r) => (r.id === roomId ? { ...r, last_message: message, ai_mode: aiMode } : r)),
      );
    },
    [],
  );

  const handleMemberCountChange = useCallback((roomId: number, count: number) => {
    setRooms((prev) => prev.map((r) => (r.id === roomId ? { ...r, member_count: count } : r)));
  }, []);

  // 나간 방은 더 이상 조회할 수 없다. 창을 닫고 목록에서도 뺀다.
  const handleLeave = useCallback((roomId: number) => {
    setRooms((prev) => prev.filter((r) => r.id !== roomId));
    setOpenRoom(null);
  }, []);

  if (currentGroupId === null) {
    return (
      <PageShell
        eyebrow="Team Chat"
        title="팀 채팅"
        description={CHAT_DESCRIPTION}
        width="narrow"
      >
        <p className="text-sm text-ink-2">
          아직 소속된 그룹이 없습니다. 관리자가 그룹에 초대하면 이용할 수 있습니다.
        </p>
      </PageShell>
    );
  }

  return (
    <PageShell
      eyebrow="Team Chat"
      title="팀 채팅"
      description={CHAT_DESCRIPTION}
      width="narrow"
    >
      <div className="relative">
        <div
          className="pointer-events-none absolute -top-20 left-1/3 h-72 w-72 rounded-full bg-blue/10 blur-[120px]"
          aria-hidden
        />

        <form onSubmit={handleCreate} className="flex gap-2">
          <input
            type="text"
            value={newRoomName}
            onChange={(e) => setNewRoomName(e.target.value)}
            placeholder="새 채팅방 이름 (예: 디자인 리뷰)"
            className="flex-1 rounded-md border border-rule bg-card px-4 py-2.5 text-sm text-ink placeholder:text-ink-3 focus:border-blue focus:outline-none sm:max-w-xs"
          />
          <button
            type="submit"
            disabled={creating || !newRoomName.trim()}
            className={`shrink-0 rounded-md px-4 py-2.5 text-sm font-semibold transition-all ${
              creating || !newRoomName.trim()
                ? 'cursor-not-allowed bg-rule text-ink-3'
                : 'bg-blue text-card-2 hover:bg-blue-deep hover:-translate-y-px'
            }`}
          >
            방 만들기
          </button>
        </form>

        {errorMsg && (
          <p role="alert" className="mt-4 text-sm text-late">
            {errorMsg}
          </p>
        )}

        <div className="mt-6 space-y-2">
          {loading && <SkeletonList rows={3} rowClassName="h-16" label="채팅방 불러오는 중" />}

          {!loading && rooms.length === 0 && (
            <div className="rounded-md border border-dashed border-rule p-10 text-center">
              <p className="text-sm text-ink-2">아직 채팅방이 없습니다.</p>
              <p className="mt-1.5 text-xs text-ink-2">
                위에서 첫 방을 만들어 대화를 시작하세요.
              </p>
            </div>
          )}

          {rooms.map((room, i) => (
            <div
              key={room.id}
              className="group relative flex items-center gap-3 overflow-hidden rounded-md border border-rule bg-card transition-all hover:-translate-y-0.5 hover:border-blue/40 [animation:summary-in_0.4s_ease-out_backwards]"
              style={{ animationDelay: `${i * 50}ms` }}
            >
              <button
                type="button"
                onClick={() => setOpenRoom(room)}
                className="flex min-w-0 flex-1 items-center gap-3.5 px-4 py-3.5 text-left"
              >
                <span
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md bg-blue-wash text-base font-bold text-blue ring-1 ring-blue/20 transition-transform group-hover:scale-105"
                  aria-hidden
                >
                  {initial(room.name)}
                </span>

                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline justify-between gap-2">
                    <span className="flex min-w-0 items-center gap-1.5">
                      <span className="truncate text-sm font-semibold text-ink">
                        {room.name}
                      </span>
                      <span className="shrink-0 font-mono text-[11px] text-ink-3">
                        {room.member_count}
                      </span>
                      {room.ai_mode && (
                        <span className="shrink-0 rounded-full bg-blue-wash px-1.5 py-0.5 font-mono text-[10px] font-bold text-blue ring-1 ring-blue/25">
                          AI
                        </span>
                      )}
                    </span>
                    {room.last_message && (
                      <span className="shrink-0 font-mono text-[11px] text-ink-3">
                        {formatRelative(room.last_message.created_at)}
                      </span>
                    )}
                  </span>
                  <span className="mt-0.5 block truncate text-xs text-ink-3">
                    {room.last_message ? (
                      <>
                        {room.last_message.is_bot && (
                          <span className="mr-1 font-semibold text-blue">비서</span>
                        )}
                        {room.last_message.content.replace(/\n/g, ' ')}
                      </>
                    ) : (
                      <span className="text-ink-3">대화를 시작해보세요</span>
                    )}
                  </span>
                </span>
              </button>

              <button
                type="button"
                onClick={() => handleDelete(room)}
                className="hover-reveal mr-3 shrink-0 rounded-lg px-2 py-1 text-[11px] text-ink-3 transition-all hover:bg-late-wash hover:text-late"
              >
                삭제
              </button>
            </div>
          ))}
        </div>
      </div>

      {openRoom && (
        <ChatWindow
          key={openRoom.id}
          room={openRoom}
          onClose={() => setOpenRoom(null)}
          onMessageSent={handleMessageSent}
          onMemberCountChange={handleMemberCountChange}
          onLeave={handleLeave}
          onRoomChange={handleRoomChange}
        />
      )}
    </PageShell>
  );
}
