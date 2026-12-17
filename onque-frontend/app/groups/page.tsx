'use client';

import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '@/components/AuthContext';
import { ReceivedInvitations } from '@/components/ReceivedInvitations';
import { PageShell } from '@/components/PageShell';
import {
  cancelGroupInvitation,
  createGroup,
  inviteToGroupByEmail,
  listGroupInvitations,
  listGroupMembers,
  removeGroupMember,
  type GroupInvitation,
  type GroupMember,
} from '@/lib/api';

export default function GroupsPage() {
  const { user, groups, refreshMe } = useAuth();

  const [selectedGroupId, setSelectedGroupId] = useState<number | null>(null);
  const isAdmin = groups.find((g) => g.id === selectedGroupId)?.role === 'admin';

  const [members, setMembers] = useState<GroupMember[]>([]);
  const [newGroupName, setNewGroupName] = useState('');
  const [invitations, setInvitations] = useState<GroupInvitation[]>([]);
  const [inviteEmail, setInviteEmail] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (selectedGroupId === null && groups.length > 0) {
      setSelectedGroupId(groups[0].id);
    }
  }, [groups, selectedGroupId]);

  const loadMembers = useCallback(async (groupId: number) => {
    try {
      const [nextMembers, nextInvitations] = await Promise.all([
        listGroupMembers(groupId),
        listGroupInvitations(groupId),
      ]);
      setMembers(nextMembers);
      setInvitations(nextInvitations);
    } catch (err) {
      setError(err instanceof Error ? err.message : '멤버를 불러오지 못했습니다.');
    }
  }, []);

  useEffect(() => {
    if (selectedGroupId !== null) loadMembers(selectedGroupId);
  }, [selectedGroupId, loadMembers]);

  async function handleCreateGroup(e: React.FormEvent) {
    e.preventDefault();
    const name = newGroupName.trim();
    if (!name || busy) return;

    setBusy(true);
    setError(null);
    try {
      const group = await createGroup(name);
      setNewGroupName('');
      await refreshMe();
      setSelectedGroupId(group.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : '그룹 생성에 실패했습니다.');
    } finally {
      setBusy(false);
    }
  }

  async function handleInviteByEmail(e: React.FormEvent) {
    e.preventDefault();
    const email = inviteEmail.trim();
    if (!email || selectedGroupId === null || busy) return;

    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await inviteToGroupByEmail(selectedGroupId, email);
      setInviteEmail('');
      setNotice('초대했습니다. 상대가 수락하면 팀에 합류합니다.');
      await loadMembers(selectedGroupId);
    } catch (err) {
      setError(err instanceof Error ? err.message : '초대에 실패했습니다.');
    } finally {
      setBusy(false);
    }
  }

  async function handleCancelInvitation(invitationId: number) {
    if (selectedGroupId === null || busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await cancelGroupInvitation(selectedGroupId, invitationId);
      await loadMembers(selectedGroupId);
    } catch (err) {
      setError(err instanceof Error ? err.message : '초대 취소에 실패했습니다.');
    } finally {
      setBusy(false);
    }
  }

  async function handleRemoveMember(userId: number) {
    if (selectedGroupId === null || busy) return;
    setBusy(true);
    setError(null);
    try {
      await removeGroupMember(selectedGroupId, userId);
      await loadMembers(selectedGroupId);
      // 자기 자신을 뺐다면 소속 그룹 목록이 바뀌므로 갱신한다.
      if (userId === user?.id) await refreshMe();
    } catch (err) {
      setError(err instanceof Error ? err.message : '멤버 제거에 실패했습니다.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <PageShell
      eyebrow="Groups"
      title="그룹 관리"
      description="부서·팀 단위로 그룹을 나누면 채팅·할 일·일정·문서가 그룹별로 분리됩니다."
    >
      <ReceivedInvitations onChanged={refreshMe} />

      {error && <p className="mt-4 text-sm text-late">{error}</p>}
      {notice && (
        <p className="mt-4 rounded-md border border-blue/20 bg-blue-wash px-3 py-2 text-sm text-blue-deep">
          {notice}
        </p>
      )}

      {groups.length > 0 && (
        <form onSubmit={handleCreateGroup} className="mt-6 flex gap-2">
          <input
            type="text"
            value={newGroupName}
            onChange={(e) => setNewGroupName(e.target.value)}
            placeholder="새 그룹 이름"
            className="flex-1 rounded-md border border-rule bg-card px-3 py-2 text-sm sm:max-w-xs"
          />
          <button
            type="submit"
            disabled={busy || !newGroupName.trim()}
            className="rounded-md bg-blue px-4 py-2 text-sm font-semibold text-card-2 transition hover:bg-blue-deep disabled:cursor-not-allowed disabled:opacity-50"
          >
            그룹 만들기
          </button>
        </form>
      )}

      {groups.length === 0 ? (
        <div className="mt-8 rounded-md border border-dashed border-rule p-10 text-center">
          <h2 className="text-sm font-bold text-ink">아직 속한 팀이 없습니다</h2>
          <p className="mt-2 text-sm text-ink-2">
            팀을 만들면 동료를 이메일로 초대할 수 있습니다.
          </p>
          <form onSubmit={handleCreateGroup} className="mt-6 flex justify-center gap-2">
            <input
              type="text"
              value={newGroupName}
              onChange={(e) => setNewGroupName(e.target.value)}
              placeholder="팀 이름"
              className="w-full max-w-xs rounded-md border border-rule bg-card px-3 py-2 text-sm"
            />
            <button
              type="submit"
              disabled={busy || !newGroupName.trim()}
              className="shrink-0 rounded-md bg-blue px-4 py-2 text-sm font-semibold text-card-2 transition hover:bg-blue-deep disabled:cursor-not-allowed disabled:opacity-50"
            >
              팀 만들기
            </button>
          </form>
        </div>
      ) : (
        <div className="mt-8 grid gap-6 md:grid-cols-[200px_1fr]">
          <nav className="space-y-1">
            {groups.map((g) => (
              <button
                key={g.id}
                onClick={() => setSelectedGroupId(g.id)}
                className={`w-full rounded-md px-3 py-2 text-left text-sm font-semibold transition-colors ${
                  selectedGroupId === g.id
                    ? 'bg-blue text-card-2'
                    : 'border border-rule bg-card text-ink-2 hover:bg-blue-wash'
                }`}
              >
                {g.name}
              </button>
            ))}
          </nav>

          <div className="space-y-6">
            <section className="rounded-md border border-rule bg-card p-5">
              <h2 className="text-sm font-bold text-ink">멤버 {members.length}</h2>
              <ul className="mt-3 divide-y divide-rule">
                {members.map((m) => (
                  <li key={m.id} className="flex items-center justify-between gap-3 py-2.5">
                    <div className="min-w-0">
                      <p className="truncate text-sm text-ink">
                        {m.name}
                        {m.role === 'admin' && (
                          <span className="ml-2 rounded-full bg-blue-wash px-2 py-0.5 text-[10px] font-semibold text-blue-deep">
                            관리자
                          </span>
                        )}
                      </p>
                      <p className="truncate font-mono text-[11px] text-ink-3">{m.email}</p>
                    </div>
                    {isAdmin && (
                      <button
                        onClick={() => handleRemoveMember(m.id)}
                        disabled={busy}
                        className="shrink-0 text-[11px] text-ink-3 hover:text-late disabled:opacity-50"
                      >
                        제외
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </section>

            {isAdmin && (
              <section className="rounded-md border border-rule bg-card p-5">
                <h2 className="text-sm font-bold text-ink">이메일로 초대</h2>
                <p className="mt-1 text-xs leading-relaxed text-ink-3">
                  아직 가입 전이어도 초대해 둘 수 있습니다. 상대가 초대를 수락해야 이 그룹에
                  합류합니다.
                </p>
                <form onSubmit={handleInviteByEmail} className="mt-3 flex gap-2">
                  <input
                    type="email"
                    value={inviteEmail}
                    onChange={(e) => setInviteEmail(e.target.value)}
                    placeholder="name@company.com"
                    className="min-w-0 flex-1 rounded-md border border-rule bg-card-2 px-3 py-2 text-sm text-ink placeholder:text-ink-3 focus:border-blue focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={busy || !inviteEmail.trim()}
                    className="shrink-0 rounded-md bg-blue px-4 py-2 text-sm font-semibold text-card-2 transition hover:bg-blue-deep disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    초대
                  </button>
                </form>

                {invitations.length > 0 && (
                  <>
                    <h3 className="mt-5 font-mono text-[10px] uppercase tracking-widest text-ink-3">
                      가입 대기 {invitations.length}
                    </h3>
                    <ul className="mt-2 divide-y divide-rule">
                      {invitations.map((inv) => (
                        <li
                          key={inv.id}
                          className="flex items-center justify-between gap-3 py-2.5"
                        >
                          <p className="min-w-0 truncate font-mono text-xs text-ink-2">
                            {inv.email}
                          </p>
                          <button
                            onClick={() => handleCancelInvitation(inv.id)}
                            disabled={busy}
                            className="shrink-0 text-[11px] text-ink-3 transition-colors hover:text-late disabled:opacity-50"
                          >
                            취소
                          </button>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </section>
            )}
          </div>
        </div>
      )}
    </PageShell>
  );
}
