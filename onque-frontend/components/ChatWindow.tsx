'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useAuth } from '@/components/AuthContext';
import { useWorkspace } from '@/components/WorkspaceContext';
import { RoomMembers } from '@/components/RoomMembers';
import { ChatIntroNotice } from '@/components/ChatIntroNotice';
import { SkeletonList } from '@/components/ui/Skeleton';
import { BudgetNotice } from '@/components/ui/BudgetNotice';
import { useDialogFocus } from '@/lib/use-dialog-focus';
import {
  budgetExhaustedText,
  chatSendRecovery,
  isBudgetExhausted,
  isChatSendBlocked,
  CHAT_BUDGET_ESCAPE_HINT,
} from '@/lib/ai-budget';
import {
  getChatMessages,
  sendChatMessage,
  updateChatRoom,
  type ChatMessageRecord,
  type ChatRoomRecord,
} from '@/lib/api';

type ChatWindowProps = {
  room: ChatRoomRecord;
  onClose: () => void;
  /** 목록의 미리보기와 AI 상태를 갱신하기 위해 부모에 알린다. */
  onMessageSent: (roomId: number, message: ChatMessageRecord, aiMode: boolean) => void;
  onMemberCountChange: (roomId: number, count: number) => void;
  /** 본인이 방을 나가면 목록에서도 빼야 한다. */
  onLeave: (roomId: number) => void;
  /** 방 설정이 바뀌면 목록의 방도 같이 바꿔야 다시 열 때 옛 값이 안 보인다. */
  onRoomChange: (room: ChatRoomRecord) => void;
};

function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' });
}

export function ChatWindow({
  room,
  onClose,
  onMessageSent,
  onMemberCountChange,
  onLeave,
  onRoomChange,
}: ChatWindowProps) {
  const { user } = useAuth();
  const { applySnapshot, aiBudget, refresh } = useWorkspace();
  const senderName = user?.name ?? '나';
  const budgetNoticeId = useId();

  const [messages, setMessages] = useState<ChatMessageRecord[]>([]);
  const [aiMode, setAiMode] = useState(room.ai_mode);
  const [commitmentScan, setCommitmentScan] = useState(room.commitment_scan);
  const [savingScan, setSavingScan] = useState(false);
  const [memberCount, setMemberCount] = useState(room.member_count);
  const [showMembers, setShowMembers] = useState(false);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const bottomRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  // 아래 effect들보다 먼저 불러야 입력칸으로 포커스가 옮겨지기 전, 방을 연 버튼을 기억한다.
  const handleDialogKeyDown = useDialogFocus(dialogRef);

  // 예산은 AI 기능의 한도이지 채팅방의 한도가 아니다. 방을 통째로 잠그면
  // 비서를 내보내는 /exit 조차 칠 수 없어 사람끼리의 대화까지 하루를 잃는다.
  // 그래서 입력창은 열어두고 비서에게 가는 메시지만 막는다.
  const budgetExhausted = aiMode && isBudgetExhausted(aiBudget);
  const sendBlocked = isChatSendBlocked(input, aiMode, aiBudget);
  const sendDisabled = sending || !input.trim() || sendBlocked;

  useEffect(() => {
    let cancelled = false;
    getChatMessages(room.id)
      .then((next) => {
        if (!cancelled) setMessages(next);
      })
      .catch(() => {
        if (!cancelled) setErrorMsg('대화 이력을 불러오지 못했습니다.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [room.id]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  useEffect(() => {
    inputRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const handleMemberCount = useCallback(
    (roomId: number, count: number) => {
      setMemberCount(count);
      onMemberCountChange(roomId, count);
    },
    [onMemberCountChange],
  );

  const handleToggleScan = async () => {
    if (savingScan) return;
    setSavingScan(true);
    setErrorMsg('');
    try {
      const result = await updateChatRoom(room.id, { commitment_scan: !commitmentScan });
      setCommitmentScan(result.room.commitment_scan);
      const notice = result.bot_message;
      if (notice) setMessages((prev) => [...prev, notice]);
      onRoomChange(result.room);
    } catch (err: unknown) {
      const reason = err instanceof Error ? ` ${err.message}` : '';
      setErrorMsg(`약속 자동 찾기를 바꾸지 못했습니다.${reason}`);
    } finally {
      setSavingScan(false);
    }
  };

  const handleSend = async () => {
    const content = input.trim();
    // 입력창이 열려 있으므로 Enter로도 들어온다. 버튼만 막으면 새 나간다.
    if (!content || sending || sendBlocked) return;

    setSending(true);
    setErrorMsg('');
    setInput('');

    try {
      const result = await sendChatMessage(room.id, content);
      setMessages((prev) => [
        ...prev,
        result.message,
        ...(result.bot_message ? [result.bot_message] : []),
      ]);
      applySnapshot(result.todos, result.schedules);
      setAiMode(result.ai_mode);
      onMessageSent(room.id, result.bot_message ?? result.message, result.ai_mode);
    } catch (err: unknown) {
      if (chatSendRecovery(err) === 'resync') {
        // 화면의 잔량은 마지막 조회 시점의 것이라 연달아 보내면 실제보다 낙관적이다.
        // 사전 차단이 놓친 요청은 여기서 받고, 서버 값을 다시 받아 입력구를 잠근다.
        setErrorMsg(budgetExhaustedText(aiBudget));
        refresh();
        // 서버는 이 메시지를 Gemini에 넘기기 전에 이미 확정했다. 입력창으로
        // 되돌리면 화면에서만 사라져 "실패했으니 다시"로 읽히고, 다시 보내면
        // 서버에 그대로 중복된다. 그래서 목록을 서버와 다시 맞춘다.
        try {
          setMessages(await getChatMessages(room.id));
        } catch {
          setErrorMsg(
            `${budgetExhaustedText(aiBudget)} 보낸 메시지는 저장됐습니다. 방을 다시 열면 보입니다.`,
          );
        }
      } else {
        setErrorMsg(err instanceof Error ? err.message : '메시지 전송에 실패했습니다.');
        // 정말 안 보내진 경우다. 입력을 되돌려줘야 다시 타이핑하지 않는다.
        setInput(content);
      }
    } finally {
      setSending(false);
    }
  };

  return (
    <div
      ref={dialogRef}
      onKeyDown={handleDialogKeyDown}
      className="fixed inset-0 z-50 flex items-center justify-center p-0 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="chat-window-title"
    >
      <button
        type="button"
        onClick={onClose}
        aria-label="채팅창 닫기"
        className="absolute inset-0 bg-ink/70 backdrop-blur-sm [animation:fade-in_0.2s_ease-out]"
      />

      <div className="relative flex h-full w-full flex-col overflow-hidden border border-rule-strong bg-card-2 shadow-2xl [animation:chat-pop_0.28s_cubic-bezier(0.16,1,0.3,1)] sm:h-[min(85vh,720px)] sm:max-w-lg sm:rounded-md">
        <div
          className={`pointer-events-none absolute -top-24 left-1/2 h-56 w-56 -translate-x-1/2 rounded-full blur-[90px] transition-opacity duration-500 ${
            aiMode ? 'bg-blue/40' : 'bg-blue/15'
          }`}
          aria-hidden
        />

        <header
          className={`relative flex items-center justify-between gap-3 border-b px-5 py-4 transition-colors ${
            aiMode ? 'border-blue/40 bg-blue-wash' : 'border-rule'
          }`}
        >
          <div className="min-w-0">
            <h2 id="chat-window-title" className="truncate text-sm font-bold text-ink">
              {room.name}
            </h2>
            {aiMode ? (
              <p className="mt-0.5 flex items-center gap-1.5 font-mono text-[11px] font-semibold text-blue">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-blue" aria-hidden />
                AI 비서 참여 중 · /exit 로 내보내기
              </p>
            ) : (
              <p className="mt-0.5 font-mono text-[11px] text-ink-3">
                사람들끼리의 대화 · /help 로 AI 부르기
              </p>
            )}
            {/* AI 비서와 따로 둔다. /exit는 "비서가 나간다"로 읽히지 "약속 찾기도 멈춘다"로 읽히지 않는다. */}
            <button
              type="button"
              role="switch"
              aria-checked={commitmentScan}
              onClick={handleToggleScan}
              disabled={savingScan}
              className="mt-1.5 flex items-center gap-1.5 rounded text-[11px] font-semibold text-ink-2 transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue disabled:opacity-60"
            >
              <span
                className={`relative h-3.5 w-6 rounded-full transition-colors ${
                  commitmentScan ? 'bg-blue' : 'bg-rule-strong'
                }`}
                aria-hidden
              >
                <span
                  className={`absolute left-0 top-0.5 h-2.5 w-2.5 rounded-full bg-card-2 transition-transform ${
                    commitmentScan ? 'translate-x-3' : 'translate-x-0.5'
                  }`}
                />
              </span>
              약속 자동 찾기 {commitmentScan ? '켜짐' : '꺼짐'}
            </button>
          </div>
          <button
            type="button"
            onClick={() => setShowMembers((v) => !v)}
            aria-expanded={showMembers}
            className={`ml-auto flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors ${
              showMembers ? 'bg-blue text-card-2' : 'text-ink-2 hover:text-ink'
            }`}
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={1.8}
              strokeLinecap="round"
              strokeLinejoin="round"
              className="h-3.5 w-3.5"
              aria-hidden
            >
              <circle cx="9" cy="8" r="3" />
              <path d="M3 19a6 6 0 0 1 12 0M16.5 5.5a3 3 0 0 1 0 5.8M18 19a5.5 5.5 0 0 0-3-4.9" />
            </svg>
            {memberCount}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="shrink-0 rounded-lg p-2 text-ink-2 transition-colors hover:text-ink"
            aria-label="닫기"
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={1.8}
              strokeLinecap="round"
              className="h-4 w-4"
              aria-hidden
            >
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </header>

        {showMembers && (
          <RoomMembers room={room} onCountChange={handleMemberCount} onLeft={onLeave} />
        )}

        <div className="relative flex-1 space-y-3 overflow-y-auto px-5 py-5">
          <ChatIntroNotice />

          {loading && <SkeletonList rows={4} rowClassName="h-12" label="메시지 불러오는 중" />}

          {!loading && messages.length === 0 && (
            <div className="rounded-md border border-dashed border-rule px-5 py-8 text-center">
              <p className="text-sm text-ink-2">아직 대화가 없습니다.</p>
              <p className="mt-2 text-xs leading-relaxed text-ink-3">
                팀원과 편하게 대화하세요. AI가 필요해지면
                <br />
                <span className="font-mono text-blue">/help</span> 를 입력해 비서를 부를 수
                있습니다.
              </p>
            </div>
          )}

          {messages.map((m) => {
            const isMine = !m.is_bot && m.sender === senderName;
            return (
              <div
                key={m.id}
                className={`flex [animation:bubble-in_0.3s_ease-out_backwards] ${
                  isMine ? 'justify-end' : 'justify-start'
                }`}
              >
                <div className={`max-w-[80%] ${isMine ? 'text-right' : ''}`}>
                  <p className="mb-1 text-[11px] text-ink-3">
                    {m.is_bot ? '비서' : m.sender} · {formatTime(m.created_at)}
                  </p>
                  <div
                    className={`inline-block whitespace-pre-wrap rounded-md px-4 py-2.5 text-left text-sm leading-relaxed ${
                      m.is_bot
                        ? 'border border-blue/30 bg-blue-wash text-ink'
                        : isMine
                          ? 'bg-blue font-medium text-card-2'
                          : 'border border-rule bg-paper text-ink'
                    }`}
                  >
                    {m.content}
                  </div>
                </div>
              </div>
            );
          })}

          <div ref={bottomRef} />
        </div>

        {errorMsg && (
          <p role="alert" className="px-5 pb-2 text-xs text-late">
            {errorMsg}
          </p>
        )}

        <div
          className={`relative flex flex-col gap-2 border-t p-3 transition-colors ${
            aiMode ? 'border-blue/40 bg-blue-wash' : 'border-rule'
          }`}
        >
          {/* AI가 없는 방은 한도와 무관하니 안내도 띄우지 않는다. */}
          {aiMode && <BudgetNotice id={budgetNoticeId} hint={CHAT_BUDGET_ESCAPE_HINT} />}

          <div className="flex items-end gap-2">
            <input
              ref={inputRef}
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSend();
                }
              }}
              placeholder={
                aiMode ? '비서에게 말하거나 /exit 로 내보내기' : '메시지 입력 · /help 로 AI 부르기'
              }
              disabled={sending}
              aria-describedby={budgetExhausted ? budgetNoticeId : undefined}
              className={`flex-1 rounded-md border bg-paper px-4 py-2.5 text-sm text-ink placeholder:text-ink-2 focus:outline-none disabled:opacity-60 ${
                aiMode ? 'border-blue/50 focus:border-blue' : 'border-rule focus:border-blue'
              }`}
            />
            <button
              type="button"
              onClick={handleSend}
              disabled={sendDisabled}
              aria-describedby={budgetExhausted ? budgetNoticeId : undefined}
              className={`shrink-0 rounded-md px-4 py-2.5 text-sm font-semibold transition-all ${
                sendDisabled
                  ? 'cursor-not-allowed bg-rule text-ink-3'
                  : 'bg-blue text-card-2 hover:bg-blue-deep hover:-translate-y-px'
              }`}
            >
              {sending ? '전송 중' : '전송'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
