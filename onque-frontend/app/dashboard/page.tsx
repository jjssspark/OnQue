'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '@/components/AuthContext';
import { useWorkspace } from '@/components/WorkspaceContext';
import CommitmentPanel from '@/components/CommitmentPanel';
import ClientPanel from '@/components/ClientPanel';
import { ReceivedInvitations } from '@/components/ReceivedInvitations';
import { PriorityStream } from '@/components/dashboard/PriorityStream';
import { FilterBar } from '@/components/dashboard/FilterBar';
import { DetailPanel } from '@/components/dashboard/DetailPanel';
import { Surface } from '@/components/ui/Surface';
import { Skeleton } from '@/components/ui/Skeleton';
import { PageShell } from '@/components/PageShell';
import { buildPriorityStream } from '@/lib/priority';
import { applyFilter, countByFilter, type FilterKey } from '@/lib/dashboard-filter';
import {
  getCommitmentsPage,
  getDocuments,
  type CommitmentRecord,
  type DocumentRecord,
} from '@/lib/api';

const MODULES = [
  { href: '/calls', title: '통화 요약', description: '녹음 파일을 콜 리포트로' },
  { href: '/documents', title: '문서·회의록 요약', description: 'PDF·텍스트에서 핵심만' },
  { href: '/chat', title: '팀 채팅', description: '/help로 AI를 불러 할 일 정리' },
  { href: '/history', title: '이력 조회', description: '지난 요약 검색' },
];

const UPCOMING_WINDOW_DAYS = 7;

// CommitmentPanel.tsx의 MAX_LIMIT과 같은 이유. 서버 기본 limit(20)에 걸리면
// 스트림이 실제보다 적어 보이는데, 아무 표시도 없이 그렇게 된다.
const COMMITMENTS_MAX_LIMIT = 100;

function toDateKey(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

function shiftDays(date: Date, days: number): Date {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

// 목록과 상세가 나란히 보이는 폭(lg). 이보다 좁으면 상세가 목록 아래에 있다.
const SIDE_BY_SIDE_QUERY = '(min-width: 1024px)';

const GAP_BELOW_STICKY_HEADER_PX = 16;

function revealOnNarrowScreen(target: HTMLElement | null, block: ScrollLogicalPosition = 'start') {
  if (!target || window.matchMedia(SIDE_BY_SIDE_QUERY).matches) return;
  // 좁은 화면은 위에 메뉴 바가 붙어 있다. 그 높이만큼 띄우지 않으면 상세 첫 줄과
  // 목록으로 버튼이 메뉴 밑에 가려져, 누르면 메뉴 링크가 눌린다. 메뉴를 펼치면 높이가 바뀌어 매번 잰다.
  const header = document.querySelector<HTMLElement>('[data-sticky-header]');
  const headerHeight = header ? header.getBoundingClientRect().height : 0;
  target.style.scrollMarginTop = `${Math.ceil(headerHeight) + GAP_BELOW_STICKY_HEADER_PX}px`;
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  target.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block });
  target.focus({ preventScroll: true });
}

export default function DashboardPage() {
  const { refreshMe } = useAuth();
  const { currentGroupId } = useWorkspace();

  if (currentGroupId === null) {
    return (
      <PageShell eyebrow="Dashboard" title="업무 현황" width="wide">
        <ReceivedInvitations onChanged={refreshMe} />
        <p className="text-sm text-ink-2">
          아직 소속된 팀이 없습니다. 받은 초대를 수락하거나 팀 관리에서 팀을 만들어 보세요.
        </p>
      </PageShell>
    );
  }

  // key가 바뀌면 화면 상태를 통째로 새로 만든다. 그룹을 바꿨을 때 이전 그룹의
  // 목록이나 고른 항목이 잠깐이라도 남아 있으면 안 되기 때문이다.
  return <GroupDashboard key={currentGroupId} groupId={currentGroupId} />;
}

function GroupDashboard({ groupId }: { groupId: number }) {
  const { user, groups } = useAuth();
  const {
    todos,
    schedules,
    toggleTodo,
    error: workspaceError,
    loading: workspaceLoading,
  } = useWorkspace();
  const [documents, setDocuments] = useState<DocumentRecord[]>([]);
  const [documentsError, setDocumentsError] = useState<string | null>(null);
  const [commitments, setCommitments] = useState<CommitmentRecord[]>([]);
  const [commitmentsError, setCommitmentsError] = useState<string | null>(null);
  const [commitmentsLoading, setCommitmentsLoading] = useState(true);
  // 열린 약속이 COMMITMENTS_MAX_LIMIT을 넘겨 서버가 잘랐는지. 잘렸으면 가장
  // 오래된 것부터 빠지므로 스트림이 "지금 제일 급한 것"인 척하면 안 된다.
  const [commitmentsTruncated, setCommitmentsTruncated] = useState(false);

  // 그룹이 정해진 뒤 브라우저에서만 그려지므로 서버와 시각이 어긋날 일이 없다.
  const [today] = useState(() => new Date());

  const [filter, setFilter] = useState<FilterKey>('all');
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const detailRef = useRef<HTMLElement>(null);

  useEffect(() => {
    let ignore = false;
    getDocuments(groupId)
      .then((docs) => {
        if (ignore) return;
        setDocuments(docs);
        setDocumentsError(null);
      })
      .catch((err: unknown) => {
        if (ignore) return;
        setDocuments([]);
        setDocumentsError(
          err instanceof Error ? err.message : '요약 이력을 불러오지 못했습니다.',
        );
      });
    return () => {
      ignore = true;
    };
  }, [groupId]);

  // proposed·confirmed를 함께 조회해 하나로 합친다. meta.hasNext가 있으면
  // 서버가 잘랐다는 뜻이라 그 사실도 같이 돌려준다.
  const fetchCommitments = useCallback(async () => {
    const [proposed, confirmed] = await Promise.all([
      getCommitmentsPage(groupId, 'proposed', COMMITMENTS_MAX_LIMIT),
      getCommitmentsPage(groupId, 'confirmed', COMMITMENTS_MAX_LIMIT),
    ]);
    return {
      items: [...proposed.data, ...confirmed.data],
      truncated: Boolean(proposed.meta?.hasNext || confirmed.meta?.hasNext),
    };
  }, [groupId]);

  // CommitmentPanel에서 확정·무시가 끝난 뒤 호출된다. 패널은 자기 목록만
  // 다시 불러오므로, 스트림(본류)이 따라오려면 여기서도 다시 조회해야 한다.
  const refreshCommitments = useCallback(() => {
    fetchCommitments()
      .then(({ items, truncated }) => {
        setCommitments(items);
        setCommitmentsTruncated(truncated);
        setCommitmentsError(null);
      })
      .catch((err: unknown) => {
        setCommitments([]);
        setCommitmentsError(err instanceof Error ? err.message : '약속을 불러오지 못했습니다.');
      });
  }, [fetchCommitments]);

  useEffect(() => {
    let ignore = false;
    fetchCommitments()
      .then(({ items, truncated }) => {
        if (ignore) return;
        setCommitments(items);
        setCommitmentsTruncated(truncated);
        setCommitmentsError(null);
      })
      .catch((err: unknown) => {
        if (ignore) return;
        setCommitments([]);
        setCommitmentsError(err instanceof Error ? err.message : '약속을 불러오지 못했습니다.');
      })
      .finally(() => {
        if (ignore) return;
        setCommitmentsLoading(false);
      });
    return () => {
      ignore = true;
    };
  }, [fetchCommitments]);

  const todayKey = toDateKey(today);
  const groupName = groups.find((g) => g.id === groupId)?.name;

  const upcomingSchedules = useMemo(() => {
    const limitKey = toDateKey(shiftDays(today, UPCOMING_WINDOW_DAYS));
    return schedules
      .filter((s) => s.scheduled_date >= todayKey && s.scheduled_date <= limitKey)
      .slice(0, 5);
  }, [schedules, today, todayKey]);

  // slice(0, 8)을 뺐다. 두 단 구성에서는 목록이 세로로 스크롤되므로 자를 이유가
  // 없고, 자르면 필터 버튼의 숫자와 실제 보이는 개수가 어긋난다.
  const priorityStream = useMemo(
    () => buildPriorityStream(commitments, todos, todayKey),
    [commitments, todos, todayKey],
  );

  const counts = useMemo(
    () => countByFilter(priorityStream, todayKey),
    [priorityStream, todayKey],
  );

  const visibleItems = useMemo(
    () => applyFilter(priorityStream, filter, todayKey),
    [priorityStream, filter, todayKey],
  );

  // 고른 항목이 필터에 걸려 사라졌거나 완료 처리로 목록에서 빠지면 상세는
  // 없는 것을 계속 보여준다. 목록에서 찾아 없으면 오늘 개요로 되돌린다.
  const selectedItem = useMemo(
    () => visibleItems.find((i) => i.key === selectedKey) ?? null,
    [visibleItems, selectedKey],
  );

  // 할 일·약속 조회가 안 끝났으면 빈 배열이 "처리할
  // 것 없음"이 아니라 "아직 모른다"는 뜻이다. PriorityStream이 둘을 구분하게 한다.
  const isPriorityStreamLoading = workspaceLoading || commitmentsLoading;

  return (
    <PageShell
      eyebrow="Dashboard"
      title="업무 현황"
      width="wide"
      actions={
        <p className="text-xs text-ink-2">
          {user?.name}
          {groupName && ` · ${groupName}`}
          {` · ${todayKey}`}
        </p>
      }
    >
      {(workspaceError || documentsError || commitmentsError) && (
        <div
          role="alert"
          className="mt-5 rounded-md border border-late/40 bg-late-wash px-4 py-3 text-sm text-late"
        >
          <p className="font-semibold">일부 데이터를 불러오지 못했습니다.</p>
          {/* opacity-80/70은 late(빨강)를 late-wash 위에서 옅게 흐려 4.5:1
              밑으로 떨어뜨렸다(각 4.35:1, 3.59:1). 불투명도로 흐리는 대신
              ink-2로 색 자체를 바꾼다 — late-wash 위 5.70:1이라 여유 있게
              통과하면서도 굵은 제목(text-late)과는 확실히 구분된다. */}
          <p className="mt-1 text-xs leading-relaxed text-ink-2">
            아래 수치와 목록이 비어 보이는 것은 실제로 항목이 없어서가 아니라 조회에 실패했기
            때문일 수 있습니다.
          </p>
          <ul className="mt-2 space-y-0.5 font-mono text-[11px] text-ink-2">
            {workspaceError && <li>할 일·일정: {workspaceError}</li>}
            {commitmentsError && <li>약속: {commitmentsError}</li>}
            {documentsError && <li>요약 이력: {documentsError}</li>}
          </ul>
        </div>
      )}

      <div className="mt-6 grid gap-4 lg:grid-cols-[minmax(0,1fr)_380px] xl:grid-cols-[minmax(0,1fr)_420px]">
        <div className="min-w-0">
          {/* 할 일·약속 조회가 안 끝났으면 counts가 전부 0이다. 그 상태로 FilterBar를 그리면 숫자 0이 "처리할 것
              없음"처럼 읽혀 옆의 PriorityStream 스켈레톤과 다른 말을 하게 된다.
              로딩 중에는 필터 대신 자리만 잡는 스켈레톤을 보여준다. */}
          {isPriorityStreamLoading ? (
            <div role="status" aria-label="필터 불러오는 중" className="flex flex-wrap gap-1.5">
              <Skeleton className="h-7 w-14" />
              <Skeleton className="h-7 w-14" />
              <Skeleton className="h-7 w-14" />
              <Skeleton className="h-7 w-16" />
              <Skeleton className="h-7 w-20" />
            </div>
          ) : (
            <FilterBar counts={counts} value={filter} onChange={setFilter} />
          )}
          <Surface level="card" className="mt-3 overflow-hidden">
            <div ref={listRef}>
              <PriorityStream
                items={visibleItems}
                isLoading={isPriorityStreamLoading}
                selectedKey={selectedKey}
                onSelect={(item) => {
                  setSelectedKey(item.key);
                  revealOnNarrowScreen(detailRef.current);
                }}
              />
            </div>
          </Surface>
          {commitmentsTruncated && (
            <p className="mt-2 text-[11px] leading-relaxed text-ink-3">
              오래된 약속 일부가 이 목록에 없습니다. 확인 필요에서 전체를 볼 수 있습니다.
            </p>
          )}
        </div>

        {/* 좁은 화면에서는 상세가 목록 아래로 내려간다. 두 단을 억지로 유지하면
            둘 다 못 읽을 폭이 된다. 대신 항목을 누르면 여기로 스크롤하고 포커스를 옮겨,
            눌러도 아무 일이 없는 것처럼 보이지 않게 한다. */}
        <section
          ref={detailRef}
          tabIndex={-1}
          aria-label="선택한 항목 상세"
          className="self-start focus:outline-none lg:sticky lg:top-6"
        >
          <Surface level="raised">
            {selectedItem && (
              <button
                type="button"
                onClick={() => {
                  const selected = listRef.current?.querySelector<HTMLElement>('[aria-current="true"]');
                  revealOnNarrowScreen(selected ?? null, 'center');
                }}
                className="mx-5 mt-4 text-xs font-semibold text-blue underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue lg:hidden"
              >
                목록으로
              </button>
            )}
            <DetailPanel
              item={selectedItem}
              schedules={upcomingSchedules}
              documents={documents}
              onCompleteTodo={(id) => toggleTodo(id, true)}
            />
          </Surface>
        </section>
      </div>

      <div id="commitments" className="mt-8 scroll-mt-6">
        <CommitmentPanel groupId={groupId} onChanged={refreshCommitments} />
      </div>

      <div className="mt-6 grid gap-5 lg:grid-cols-[1fr_260px] xl:grid-cols-[1fr_280px]">
        <div className="grid gap-3 sm:grid-cols-2">
          {MODULES.map((mod) => (
            <Link
              key={mod.href}
              href={mod.href}
              className="group rounded-md bg-card px-4 py-3.5 transition-[transform,background-color] duration-300 ease-[cubic-bezier(.16,1,.3,1)] hover:-translate-y-[3px] hover:bg-blue-wash focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue focus-visible:ring-offset-2 focus-visible:ring-offset-paper"
            >
              <p className="text-xs font-bold text-ink group-hover:text-blue">{mod.title}</p>
              <p className="mt-0.5 text-[11px] text-ink-3">{mod.description}</p>
            </Link>
          ))}
        </div>
        <ClientPanel groupId={groupId} />
      </div>
    </PageShell>
  );
}
