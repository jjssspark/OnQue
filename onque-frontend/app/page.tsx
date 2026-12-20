import Link from 'next/link';

const FEATURES = [
  {
    title: '통화 요약',
    description: '녹음 파일을 업로드하면 Gemini AI가 핵심 내용과 액션 아이템을 콜 리포트로 정리합니다.',
  },
  {
    title: '문서·회의록 요약',
    description: 'PDF, 텍스트 문서를 업로드하면 핵심만 추려 팀이 바로 확인할 수 있는 형태로 정리합니다.',
  },
  {
    title: '팀 채팅',
    description: '채팅방에서 /help로 AI를 부르면 대화 내용에서 할 일과 일정을 자동으로 추출해 등록합니다.',
  },
  {
    title: '그룹별 워크스페이스',
    description: '부서·팀 단위로 그룹을 나누고, 문서 템플릿은 모든 그룹이 함께 씁니다.',
  },
];

export default function LandingPage() {
  return (
    <div className="relative min-h-screen overflow-hidden bg-navy text-paper">
      <header className="relative flex items-center justify-between px-6 py-6 sm:px-10">
        <p className="text-lg font-bold text-card-2">
          On<span className="text-blue-wash">Que</span>
        </p>
        <nav className="flex items-center gap-3">
          <Link href="/login" className="text-sm font-semibold text-paper/80 hover:text-card-2">
            로그인
          </Link>
          <Link
            href="/signup"
            className="rounded-md bg-card-2 px-4 py-2 text-sm font-semibold text-navy transition hover:bg-blue-wash"
          >
            시작하기
          </Link>
        </nav>
      </header>

      <section className="relative px-6 pb-20 pt-16 sm:px-10 sm:pt-24">
        <div className="mx-auto max-w-3xl">
          <p className="font-mono text-xs uppercase tracking-widest text-blue-wash">Workspace for agencies</p>
          <h1 className="mt-3 break-keep text-3xl font-bold leading-tight text-card-2 sm:text-5xl">
            반복되는 업무 문서 정리,
            <br />
            팀 대신 AI가 처리합니다
          </h1>
          <p className="mt-5 max-w-xl text-sm leading-relaxed text-paper/80 sm:text-base">
            통화 녹음, 회의록, 팀 채팅 속 할 일과 일정을 Gemini AI가 자동으로 정리해주는
            회사 업무 워크스페이스입니다. 반복 업무가 많은 대행업체 팀을 위해 만들었습니다.
          </p>

          <div className="mt-6 inline-flex items-center gap-2 rounded-full border border-navy-2 bg-navy-2 px-4 py-2 font-mono text-xs text-paper/80">
            {/* 무료 한도가 하루 20건이라 "상시"라고 쓰지 않는다. 깜빡이는 점도 늘 켜져 있는 것처럼 보여 뺐다. */}
            <span className="h-1.5 w-1.5 rounded-full bg-blue-wash" aria-hidden />
            Gemini AI 연동 · 하루 사용량 안에서 동작
          </div>

          <div className="mt-8 flex flex-wrap gap-3">
            <Link
              href="/signup"
              className="rounded-md bg-card-2 px-5 py-2.5 text-sm font-semibold text-navy transition hover:bg-blue-wash"
            >
              무료로 시작하기
            </Link>
            <Link
              href="/login"
              className="rounded-md border border-paper/40 px-5 py-2.5 text-sm font-semibold text-card-2 transition hover:bg-navy-2"
            >
              로그인
            </Link>
          </div>
        </div>
      </section>

      <section className="relative mx-auto max-w-4xl px-6 pb-24 sm:px-10">
        <p className="font-mono text-xs uppercase tracking-widest text-blue-wash">Features</p>
        <h2 className="mt-2 text-xl font-bold text-card-2">네 가지 업무를 한 곳에서</h2>

        <div className="mt-8 grid gap-4 sm:grid-cols-2">
          {FEATURES.map((f, i) => (
            <div key={f.title} className="rounded-md border border-navy-2 bg-navy-2 p-6">
              <span className="font-mono text-xs text-paper/80">
                {String(i + 1).padStart(2, '0')}
              </span>
              <h3 className="mt-3 text-sm font-bold text-card-2">{f.title}</h3>
              <p className="mt-1.5 text-xs leading-relaxed text-paper/80">{f.description}</p>
            </div>
          ))}
        </div>
      </section>

      <footer className="relative border-t border-navy-2 px-6 py-8 text-center sm:px-10">
        <p className="font-mono text-[11px] text-paper/80">© 2026 OnQue</p>
      </footer>
    </div>
  );
}
