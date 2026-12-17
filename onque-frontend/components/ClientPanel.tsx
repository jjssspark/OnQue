'use client';

import { useCallback, useEffect, useState } from 'react';

import { SkeletonList } from '@/components/ui/Skeleton';
import { createClient, getClients, type Client } from '@/lib/api';

export default function ClientPanel({ groupId }: { groupId: number }) {
  const [clients, setClients] = useState<Client[]>([]);
  const [name, setName] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setIsLoading(true);
    try {
      setClients(await getClients(groupId));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : '클라이언트를 불러오지 못했습니다.');
    } finally {
      setIsLoading(false);
    }
  }, [groupId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || isSubmitting) return;

    setIsSubmitting(true);
    setError(null);
    try {
      const created = await createClient(groupId, trimmed);
      setClients((prev) => [...prev, created].sort((a, b) => a.name.localeCompare(b.name)));
      setName('');
    } catch (e) {
      // 중복 이름(409 CLIENT_NAME_DUPLICATE)도 request()가 서버 메시지를
      // 그대로 던져주므로 여기서 별도 분기 없이 그대로 보여주면 된다.
      setError(e instanceof Error ? e.message : '등록에 실패했습니다.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <section className="rounded-md border border-rule bg-card p-5">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-sm font-bold text-ink">클라이언트</h2>
        <span className="rounded-full px-2 py-0.5 font-mono text-[11px] font-semibold text-ink-3">
          {clients.length}곳
        </span>
      </div>
      <p className="mt-1 text-[11px] leading-relaxed text-ink-3">
        등록된 클라이언트만 약속에 연결됩니다. 없으면 모든 약속이 클라이언트 미지정으로 남습니다.
      </p>

      <form onSubmit={handleSubmit} className="mt-3 flex gap-2">
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="클라이언트 이름"
          className="min-w-0 flex-1 rounded-md border border-rule bg-card-2 px-3 py-2 text-sm text-ink placeholder:text-ink-3 focus:border-blue focus:outline-none"
        />
        <button
          type="submit"
          disabled={isSubmitting || !name.trim()}
          className="shrink-0 rounded-md bg-blue px-3 py-2 text-xs font-semibold text-card-2 transition hover:bg-blue-deep disabled:cursor-not-allowed disabled:opacity-30"
        >
          등록
        </button>
      </form>

      {error && (
        <p role="alert" className="mt-2 text-xs leading-relaxed text-late">
          {error}
        </p>
      )}

      {isLoading ? (
        <SkeletonList rows={3} rowClassName="h-8" className="mt-3" label="클라이언트 불러오는 중" />
      ) : clients.length === 0 ? (
        <p className="mt-4 rounded-md border border-dashed border-rule p-4 text-center text-xs text-ink-3">
          등록된 클라이언트가 없습니다.
        </p>
      ) : (
        <ul className="mt-3 space-y-1.5">
          {clients.map((c) => (
            <li
              key={c.id}
              className="truncate rounded-md border border-rule bg-card-2 px-3 py-2 text-xs text-ink"
            >
              {c.name}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
