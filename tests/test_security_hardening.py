"""보안 점검에서 찾은 문제가 다시 생기지 않는지 지킨다."""

from datetime import date

import pytest
from sqlalchemy import select

import gemini_service
import main
from models import ChatMessage, Schedule, Todo

PROD_ORIGIN = "https://onque-frontend.vercel.app"


def _setup(client):
    token = client.post(
        "/api/v1/auth/signup",
        json={"email": "admin@onque.dev", "password": "password123", "name": "관리자"},
    ).json()["data"]["token"]
    auth = {"Authorization": f"Bearer {token}"}
    group_id = client.post(
        "/api/v1/groups", json={"name": "A팀"}, headers=auth
    ).json()["data"]["id"]
    room_id = client.get(
        "/chat/rooms", params={"group_id": group_id}, headers=auth
    ).json()[0]["id"]
    return auth, group_id, room_id


def _upload(client, auth, group_id, content=b"text"):
    return client.post(
        "/summarize-document",
        params={"group_id": group_id},
        files={"file": ("meeting.txt", content, "text/plain")},
        headers=auth,
    )


# ── 1. 보낸 사람 위조 ─────────────────────────────────────────


@pytest.mark.parametrize("body", [{"sender": "대표님", "content": "승인합니다"}, {"content": "승인합니다"}])
def test_보낸_사람은_로그인한_계정_이름으로_저장된다(client, db_session, body):
    auth, _, room_id = _setup(client)

    res = client.post("/chat/messages", params={"room_id": room_id}, json=body, headers=auth)

    assert res.status_code == 200
    assert res.json()["message"]["sender"] == "관리자"
    assert db_session.scalars(select(ChatMessage)).one().sender == "관리자"


# ── 2. 승인 없는 삭제 ─────────────────────────────────────────


@pytest.mark.parametrize("reply", ["네, 알겠습니다.", ""])
def test_채팅의_AI는_할_일과_일정을_지우지_않고_안내한다(client, db_session, monkeypatch, reply):
    auth, group_id, room_id = _setup(client)
    db_session.add(Todo(group_id=group_id, content="견적서 보내기"))
    db_session.add(Schedule(group_id=group_id, title="견적 회의", scheduled_date=date(2026, 12, 20)))
    db_session.commit()

    monkeypatch.setattr(
        gemini_service,
        "chat_reply_with_actions",
        lambda h, m, **kw: {
            "add_todos": [],
            "complete_todo_hints": [],
            "delete_todo_hints": ["견적"],
            "add_schedules": [],
            "delete_schedule_hints": ["견적"],
            "reply": reply,
        },
    )
    client.post("/chat/messages", params={"room_id": room_id}, json={"sender": "관리자", "content": "/help"}, headers=auth)

    res = client.post(
        "/chat/messages",
        params={"room_id": room_id},
        json={"sender": "관리자", "content": "견적 건은 취소됐어요"},
        headers=auth,
    ).json()

    assert [t["content"] for t in res["todos"]] == ["견적서 보내기"]
    assert [s["title"] for s in res["schedules"]] == ["견적 회의"]
    assert main.CHAT_DELETE_NOTICE in res["bot_message"]["content"]


# ── 3. 업로드 크기 ────────────────────────────────────────────


def _forbid_gemini(monkeypatch):
    def explode(*args, **kwargs):
        raise AssertionError("크기 초과 파일로 AI 예산을 쓰면 안 된다")

    monkeypatch.setattr(gemini_service, "summarize_upload", explode)


def test_한도를_넘는_파일은_AI를_부르기_전에_거절한다(client, monkeypatch):
    auth, group_id, _ = _setup(client)
    _forbid_gemini(monkeypatch)
    monkeypatch.setattr(main, "MAX_UPLOAD_BYTES", 10)

    res = _upload(client, auth, group_id, b"x" * 11)

    assert res.status_code == 413
    assert res.json()["error"]["code"] == "UPLOAD_FILE_TOO_LARGE"


def test_너무_큰_요청은_본문을_받기_전에_거절한다(client):
    """본문은 로그인 확인보다 먼저 읽힌다. 헤더만 보고 끊지 않으면 로그인하지
    않은 사람도 큰 파일을 서버 디스크에 쌓을 수 있다."""
    res = client.post(
        "/summarize-document",
        params={"group_id": 1},
        content=b"x",
        headers={
            "Content-Type": "multipart/form-data; boundary=x",
            "Content-Length": str(10 * 1024 * 1024 * 1024),
            "Origin": PROD_ORIGIN,
        },
    )

    assert res.status_code == 413
    assert res.json()["error"]["code"] == "UPLOAD_FILE_TOO_LARGE"
    # CORS 헤더가 없으면 브라우저가 이 안내를 읽지 못한다.
    assert res.headers["access-control-allow-origin"] == PROD_ORIGIN


# ── 4. 내부 에러 노출 ─────────────────────────────────────────


def test_요약_실패_응답에_내부_에러_내용이_없다(client, monkeypatch, caplog):
    auth, group_id, _ = _setup(client)

    def boom(**kwargs):
        raise RuntimeError("secret-internal-detail /var/app/main.py")

    monkeypatch.setattr(gemini_service.client.models, "generate_content", boom)
    monkeypatch.setattr(gemini_service.client.files, "upload", boom)

    res = _upload(client, auth, group_id)

    assert res.status_code == 500
    assert "secret-internal-detail" not in res.text
    assert "secret-internal-detail" in caplog.text


def test_파일_저장_실패_응답에_내부_에러_내용이_없다(client, monkeypatch, caplog):
    auth, group_id, _ = _setup(client)

    def boom(**kwargs):
        raise OSError("secret-internal-detail /tmp/x")

    monkeypatch.setattr(gemini_service.tempfile, "NamedTemporaryFile", boom)

    res = _upload(client, auth, group_id)

    assert res.status_code == 500
    assert "secret-internal-detail" not in res.text
    assert "secret-internal-detail" in caplog.text


# ── 5. CORS ──────────────────────────────────────────────────


def _preflight(client, origin):
    return client.options(
        "/todos",
        headers={
            "Origin": origin,
            "Access-Control-Request-Method": "GET",
            "Access-Control-Request-Headers": "authorization",
        },
    )


@pytest.mark.parametrize("origin", [PROD_ORIGIN, "http://localhost:3000"])
def test_우리_화면_주소는_API를_부를_수_있다(client, origin):
    res = _preflight(client, origin)

    assert res.status_code == 200
    assert res.headers["access-control-allow-origin"] == origin


def test_모르는_주소는_API를_부를_수_없다(client):
    res = _preflight(client, "https://evil.example")

    assert "access-control-allow-origin" not in res.headers


def test_api_docs_are_hidden_unless_enabled(client):
    """운영에서 API 구조 전체를 남에게 보여주지 않는다. 로컬에서만 켠다."""
    for path in ("/docs", "/redoc", "/openapi.json"):
        assert client.get(path).status_code == 404


def test_api_docs_can_be_enabled_for_local_development(monkeypatch):
    import main

    monkeypatch.setenv("API_DOCS_ENABLED", "true")
    assert main.openapi_url_from_env() == "/openapi.json"
    monkeypatch.setenv("API_DOCS_ENABLED", "false")
    assert main.openapi_url_from_env() is None
    monkeypatch.delenv("API_DOCS_ENABLED")
    assert main.openapi_url_from_env() is None
