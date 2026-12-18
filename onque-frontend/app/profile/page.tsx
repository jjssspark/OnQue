'use client';

import { useState } from 'react';
import { useAuth } from '@/components/AuthContext';
import { ReceivedInvitations } from '@/components/ReceivedInvitations';
import { PageShell } from '@/components/PageShell';
import { changeMyPassword, updateMyName } from '@/lib/api';
import { setToken } from '@/lib/auth-storage';

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString('ko-KR');
}

export default function ProfilePage() {
  const { user, groups, refreshMe } = useAuth();

  const [name, setName] = useState(user?.name ?? '');
  const [nameBusy, setNameBusy] = useState(false);
  const [nameNotice, setNameNotice] = useState<string | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordNotice, setPasswordNotice] = useState<string | null>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);

  async function handleSaveName(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || nameBusy) return;

    setNameBusy(true);
    setNameError(null);
    setNameNotice(null);
    try {
      await updateMyName(trimmed);
      await refreshMe();
      setNameNotice('이름을 저장했습니다.');
    } catch (err) {
      setNameError(err instanceof Error ? err.message : '이름 저장에 실패했습니다.');
    } finally {
      setNameBusy(false);
    }
  }

  async function handleChangePassword(e: React.FormEvent) {
    e.preventDefault();
    if (!currentPassword || !newPassword || passwordBusy) return;

    setPasswordBusy(true);
    setPasswordError(null);
    setPasswordNotice(null);
    try {
      // 예전 토큰은 서버에서 막히므로, 새로 받은 토큰으로 바꿔야 로그인이 유지된다.
      const { token } = await changeMyPassword(currentPassword, newPassword);
      setToken(token);
      setCurrentPassword('');
      setNewPassword('');
      setPasswordNotice('비밀번호를 변경했습니다.');
    } catch (err) {
      setPasswordError(err instanceof Error ? err.message : '비밀번호 변경에 실패했습니다.');
    } finally {
      setPasswordBusy(false);
    }
  }

  return (
    <PageShell eyebrow="Profile" title="내 프로필" description="계정 정보와 비밀번호를 관리합니다.">
      <div className="space-y-6">
        <section className="rounded-md border border-rule bg-card p-5">
          <h2 className="text-sm font-bold text-ink">내 정보</h2>

          <form onSubmit={handleSaveName} className="mt-4 space-y-3">
            <div>
              <label htmlFor="profile-name" className="mb-1 block text-xs font-semibold text-ink-2">
                이름
              </label>
              <input
                id="profile-name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full max-w-xs rounded-md border border-rule bg-card-2 px-3 py-2 text-sm"
              />
            </div>

            <div>
              <span className="mb-1 block text-xs font-semibold text-ink-2">이메일</span>
              <p className="text-sm text-ink-2">{user?.email}</p>
            </div>

            <div>
              <span className="mb-1 block text-xs font-semibold text-ink-2">가입일</span>
              <p className="text-sm text-ink-2">{user ? formatDate(user.created_at) : '-'}</p>
            </div>

            {nameError && <p className="text-sm text-late">{nameError}</p>}
            {nameNotice && (
              <p className="rounded-md border border-blue/20 bg-blue-wash px-3 py-2 text-sm text-blue-deep">
                {nameNotice}
              </p>
            )}

            <button
              type="submit"
              disabled={nameBusy || !name.trim()}
              className="rounded-md bg-blue px-4 py-2 text-sm font-semibold text-card-2 transition hover:bg-blue-deep disabled:cursor-not-allowed disabled:opacity-50"
            >
              {nameBusy ? '저장 중...' : '이름 저장'}
            </button>
          </form>
        </section>

        <section className="rounded-md border border-rule bg-card p-5">
          <h2 className="text-sm font-bold text-ink">비밀번호 변경</h2>

          <form onSubmit={handleChangePassword} className="mt-4 space-y-3">
            <div>
              <label htmlFor="profile-current-password" className="mb-1 block text-xs font-semibold text-ink-2">
                현재 비밀번호
              </label>
              <input
                id="profile-current-password"
                type="password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                className="w-full max-w-xs rounded-md border border-rule bg-card-2 px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label htmlFor="profile-new-password" className="mb-1 block text-xs font-semibold text-ink-2">
                새 비밀번호
              </label>
              <input
                id="profile-new-password"
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="w-full max-w-xs rounded-md border border-rule bg-card-2 px-3 py-2 text-sm"
              />
            </div>

            {passwordError && <p className="text-sm text-late">{passwordError}</p>}
            {passwordNotice && (
              <p className="rounded-md border border-blue/20 bg-blue-wash px-3 py-2 text-sm text-blue-deep">
                {passwordNotice}
              </p>
            )}

            <button
              type="submit"
              disabled={passwordBusy || !currentPassword || !newPassword}
              className="rounded-md bg-blue px-4 py-2 text-sm font-semibold text-card-2 transition hover:bg-blue-deep disabled:cursor-not-allowed disabled:opacity-50"
            >
              {passwordBusy ? '변경 중...' : '비밀번호 변경'}
            </button>
          </form>
        </section>

        <ReceivedInvitations onChanged={refreshMe} />

        <section className="rounded-md border border-rule bg-card p-5">
          <h2 className="text-sm font-bold text-ink">소속 팀</h2>

          {groups.length === 0 ? (
            <p className="mt-3 text-sm text-ink-3">아직 소속된 팀이 없습니다.</p>
          ) : (
            <ul className="mt-3 divide-y divide-rule">
              {groups.map((g) => (
                <li key={g.id} className="flex items-center justify-between gap-3 py-2.5">
                  <p className="text-sm text-ink">{g.name}</p>
                  <span
                    className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                      g.role === 'admin'
                        ? 'bg-blue-wash text-blue-deep'
                        : 'bg-paper text-ink-2'
                    }`}
                  >
                    {g.role === 'admin' ? '관리자' : '멤버'}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </PageShell>
  );
}
