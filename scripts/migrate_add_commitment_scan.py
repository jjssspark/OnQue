"""chat_rooms에 commitment_scan 칸 추가 (방마다 약속 자동 찾기 켜기/끄기).

추가 전용이다. 기존 칸과 행을 건드리지 않는다. 기존 방은 모두 켜진 상태로 시작한다.
지금까지 모든 방을 훑어 왔으니 동작이 그대로 이어진다.
되돌리려면 ALTER TABLE chat_rooms DROP COLUMN commitment_scan.

새 코드를 배포하기 전에 먼저 돌려야 한다. 새 코드는 이 칸을 읽으므로 칸이 없으면
채팅방 조회가 전부 실패한다. 반대로 칸만 먼저 있고 옛 코드가 돌아도 문제없다.
"""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from sqlalchemy import inspect, text  # noqa: E402

from db import engine  # noqa: E402

with engine.begin() as conn:
    existing = {c["name"] for c in inspect(conn).get_columns("chat_rooms")}
    if "commitment_scan" in existing:
        print("commitment_scan: 이미 있음")
    else:
        conn.execute(
            text("ALTER TABLE chat_rooms ADD COLUMN commitment_scan BOOLEAN NOT NULL DEFAULT TRUE")
        )
        print("commitment_scan: 추가함")
    after = {c["name"] for c in inspect(conn).get_columns("chat_rooms")}
    rooms, scanning = conn.execute(
        text("SELECT count(*), count(*) FILTER (WHERE commitment_scan) FROM chat_rooms")
    ).one()

print(f"방 {rooms}개 중 켜진 방 {scanning}개")
assert "commitment_scan" in after, "칸이 만들어지지 않았다"
