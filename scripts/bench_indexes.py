"""models.py에 선언한 인덱스가 조회와 저장 속도를 얼마나 바꾸는지 잰다.

가짜 데이터를 채운 전용 DB에서 실제 API를 부른다. 그때 나간 SQL을 잡아
EXPLAIN도 돌리므로, 측정용 쿼리가 서비스 코드와 어긋나지 않는다.

    createdb onque_index_bench
    python scripts/bench_indexes.py 결과.json        # 팀 200개
    python scripts/bench_indexes.py 결과.json 4      # 팀 4개

DB 안의 표를 모두 지우고 새로 만든다. 이름이 onque_index_bench가 아니면 멈춘다.
"""

import json
import os
import statistics
import sys
import time
from pathlib import Path

DB_NAME = "onque_index_bench"
os.environ["DATABASE_URL"] = f"postgresql://localhost:5432/{DB_NAME}"
os.environ["GOOGLE_API_KEY"] = "fake"
os.environ["JWT_SECRET"] = "bench-secret-key-not-for-production"
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import logging  # noqa: E402

from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import event, text  # noqa: E402

import main  # noqa: E402
from auth import create_access_token  # noqa: E402
from db import Base, engine  # noqa: E402

logging.disable(logging.INFO)

ROUNDS = 30
WRITES = 2000

SEED = """
INSERT INTO users (email, password_hash, name, role)
  SELECT 'u' || i || '@example.com', 'x', '사용자' || i, 'member' FROM generate_series(1, :teams * 5) i;
INSERT INTO groups (name, created_by, last_swept_at)
  SELECT '팀' || i, i, '2100-01-01' FROM generate_series(1, :teams) i;
INSERT INTO group_memberships (user_id, group_id, role)
  SELECT i, (i - 1) % :teams + 1, 'member' FROM generate_series(1, :teams * 5) i;
INSERT INTO chat_rooms (group_id, name, ai_mode, created_by)
  SELECT (i - 1) % :teams + 1, '방' || i, false, 1 FROM generate_series(1, :teams * 5) i;
INSERT INTO chat_room_members (room_id, user_id)
  SELECT r.id, m.user_id FROM chat_rooms r JOIN group_memberships m USING (group_id);
INSERT INTO clients (group_id, name)
  SELECT (i - 1) % :teams + 1, '고객사' || i FROM generate_series(1, :teams * 10) i;
INSERT INTO chat_messages (room_id, sender, content, is_bot, created_at)
  SELECT 1 + floor(random() * :teams * 5)::int, '사용자', repeat('견적서 일정 확인 부탁드려요. ', 1 + (random() * 4)::int), false,
         timestamptz '2026-01-01' + i * interval '1 minute' * 200 / :teams
  FROM generate_series(1, :teams * 2500) i;
INSERT INTO todos (group_id, content, due_date, is_done, created_at)
  SELECT 1 + floor(random() * :teams)::int, '할 일 ' || i, date '2026-01-01' + (random() * 365)::int, random() < 0.8,
         timestamptz '2026-01-01' + i * interval '5 minutes' * 200 / :teams
  FROM generate_series(1, :teams * 500) i;
INSERT INTO schedules (group_id, title, scheduled_date)
  SELECT CASE WHEN i <= 10 THEN NULL ELSE 1 + floor(random() * :teams)::int END, '일정 ' || i, date '2026-01-01' + (random() * 365)::int
  FROM generate_series(1, :teams * 100) i;
INSERT INTO documents (group_id, is_template, source_type, category, filename, summary, summary_json, created_at)
  SELECT 1 + floor(random() * :teams)::int, false, 'document', '기획', '회의록' || i || '.txt', repeat('회의에서 일정을 정했다. ', 20), '{}',
         timestamptz '2026-01-01' + i * interval '20 minutes' * 200 / :teams
  FROM generate_series(1, :teams * 200) i;
INSERT INTO commitments (group_id, client_id, content, due_date, status, source_type, room_id, evidence, created_at)
  SELECT r.group_id, NULL, '약속 ' || i, date '2026-01-01' + (random() * 365)::int,
         (ARRAY['proposed', 'confirmed', 'fulfilled', 'dismissed'])[1 + floor(random() * 4)::int],
         CASE WHEN i % 2 = 0 THEN 'chat' ELSE 'document' END, CASE WHEN i % 2 = 0 THEN r.id END, '금요일까지 보내드릴게요',
         timestamptz '2026-01-01' + i * interval '5 minutes' * 200 / :teams
  FROM generate_series(1, :teams * 300) i JOIN chat_rooms r ON r.id = 1 + (i * 7919) % (:teams * 5);
INSERT INTO announcements (group_id, title, content, author_id, created_at)
  SELECT 1 + floor(random() * :teams)::int, '공지 ' || i, '내용', 1, timestamptz '2026-01-01' + i * interval '1 hour'
  FROM generate_series(1, :teams * 20) i;
"""

TABLES = ("chat_messages", "todos", "schedules", "documents", "commitments", "announcements", "chat_rooms", "chat_room_members")


def indexes():
    return [ix for table in Base.metadata.sorted_tables for ix in sorted(table.indexes, key=lambda i: i.name)]


def set_indexes(on: bool) -> None:
    for ix in indexes():
        ix.create(engine, checkfirst=True) if on else ix.drop(engine, checkfirst=True)
    with engine.connect().execution_options(isolation_level="AUTOCOMMIT") as conn:
        conn.execute(text("VACUUM ANALYZE"))


def seed(teams: int) -> None:
    Base.metadata.drop_all(engine)
    Base.metadata.create_all(engine)
    with engine.begin() as conn:
        conn.execute(text("SELECT setseed(0.42)"))
        for statement in SEED.split(";\n"):
            if statement.strip():
                conn.execute(text(statement), {"teams": teams} if ":teams" in statement else {})


def scans(plan: dict) -> list[str]:
    own = []
    if "Scan" in plan["Node Type"]:
        own = [f"{plan['Node Type']} {plan.get('Index Name') or plan.get('Relation Name') or ''}".strip()]
    return own + [s for child in plan.get("Plans", []) for s in scans(child)]


def slowest_query(captured: list) -> dict:
    """요청 하나가 보낸 SELECT 중 DB에서 가장 오래 걸린 것."""
    results = []
    with engine.connect() as conn:
        for sql, params in captured:
            if not sql.lstrip().upper().startswith("SELECT"):
                continue
            raw = conn.connection.cursor()
            raw.execute("EXPLAIN (ANALYZE, FORMAT JSON) " + sql, params)
            top = raw.fetchone()[0][0]
            results.append({"db_ms": top["Execution Time"], "scans": sorted(set(scans(top["Plan"]))), "sql": " ".join(sql.split())[:300]})
    worst = max(results, key=lambda r: r["db_ms"])
    return {**worst, "queries": len(results), "db_total_ms": sum(r["db_ms"] for r in results)}


def measure_reads(client: TestClient, headers: dict) -> dict:
    captured: list = []

    @event.listens_for(engine, "before_cursor_execute")
    def capture(conn, cursor, statement, parameters, context, executemany):
        captured.append((statement, parameters))

    out = {}
    for name, path in {
        "채팅 메시지": "/chat/messages?room_id=1",
        "채팅방 목록": "/chat/rooms?group_id=1",
        "할 일": "/todos?group_id=1",
        "일정": "/schedules?group_id=1",
        "문서 이력": "/documents?group_id=1",
        "약속": "/api/v1/commitments?group_id=1",
        "공지": "/api/v1/announcements?group_id=1",
    }.items():
        samples = []
        for _ in range(ROUNDS + 3):
            captured.clear()
            started = time.perf_counter()
            res = client.get(path, headers=headers)
            samples.append((time.perf_counter() - started) * 1000)
            assert res.status_code == 200, (path, res.text)
        samples = sorted(samples[3:])  # 처음 몇 번은 연결과 캐시가 데워지는 구간이다
        out[name] = {
            "api_p50_ms": statistics.median(samples),
            "api_p95_ms": samples[int(len(samples) * 0.95)],
            **slowest_query(list(captured)),
        }
    event.remove(engine, "before_cursor_execute", capture)
    return out


def measure_writes() -> dict:
    """한 건씩 저장할 때의 시간. 인덱스가 늘면 저장할 때마다 같이 고쳐야 한다."""
    statements = {
        "chat_messages": "INSERT INTO chat_messages (room_id, sender, content, is_bot) VALUES (1 + floor(random() * 5)::int, 'a', '확인했습니다', false)",
        "todos": "INSERT INTO todos (group_id, content, is_done) VALUES (1 + floor(random() * 4)::int, '할 일', false)",
    }
    out = {}
    with engine.connect() as conn:
        for table, sql in statements.items():
            rounds = []
            for _ in range(5):
                started = time.perf_counter()
                for _ in range(WRITES):
                    conn.execute(text(sql))
                rounds.append((time.perf_counter() - started) * 1e6 / WRITES)
                conn.rollback()
            out[table] = statistics.median(rounds)
    return out


def sizes() -> dict:
    with engine.connect() as conn:
        return {
            t: dict(conn.execute(text(
                f"SELECT count(*) AS rows, pg_table_size('{t}') AS table_bytes, pg_indexes_size('{t}') AS index_bytes FROM {t}"
            )).mappings().one())
            for t in TABLES
        }


def run(teams: int) -> dict:
    assert engine.url.database == DB_NAME, "측정용 DB가 아니다"
    seed(teams)
    headers = {"Authorization": f"Bearer {create_access_token(1, 'x')}"}
    out = {"teams": teams, "indexes": [ix.name for ix in indexes()]}
    with TestClient(main.app) as client:
        for phase, on in (("before", False), ("after", True)):
            set_indexes(on)
            out[phase] = {"reads": measure_reads(client, headers), "writes_us": measure_writes(), "sizes": sizes()}
    return out


if __name__ == "__main__":
    result = run(int(sys.argv[2]) if len(sys.argv) > 2 else 200)
    Path(sys.argv[1]).write_text(json.dumps(result, ensure_ascii=False, indent=1))
    for name, before in result["before"]["reads"].items():
        after = result["after"]["reads"][name]
        print(f"{name}: API {before['api_p50_ms']:.1f} -> {after['api_p50_ms']:.1f}ms | DB 합계 {before['db_total_ms']:.2f} -> {after['db_total_ms']:.2f}ms ({after['queries']}개)")
        print(f"    {before['scans']} -> {after['scans']}")
    print("저장(us)", {t: (round(v, 1), round(result['after']['writes_us'][t], 1)) for t, v in result["before"]["writes_us"].items()})
