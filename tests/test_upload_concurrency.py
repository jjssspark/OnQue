"""파일 요약이 이벤트 루프를 붙잡지 않는지 지킨다.

Gemini 호출은 몇 초씩 걸리는 동기 호출이다. 이벤트 루프 위에서 부르면 그동안
서버가 다른 사람의 요청을 하나도 처리하지 못한다.
"""

import asyncio
import json
from types import SimpleNamespace

import pytest

import gemini_service


@pytest.mark.parametrize(
    ("path", "upload"),
    [
        ("/summarize-call", ("call.mp3", b"audio", "audio/mpeg")),
        ("/summarize-document", ("meeting.txt", b"text", "text/plain")),
    ],
)
def test_요약하는_동안_이벤트_루프를_붙잡지_않는다(client, monkeypatch, path, upload):
    token = client.post(
        "/api/v1/auth/signup",
        json={"email": "admin@onque.dev", "password": "password123", "name": "관리자"},
    ).json()["data"]["token"]
    headers = {"Authorization": f"Bearer {token}"}
    group_id = client.post(
        "/api/v1/groups", json={"name": "A팀"}, headers=headers
    ).json()["data"]["id"]

    called_on_event_loop = []

    def fake_generate(**kwargs):
        try:
            asyncio.get_running_loop()
            called_on_event_loop.append(True)
        except RuntimeError:
            called_on_event_loop.append(False)
        return SimpleNamespace(text=json.dumps({"headline": "요약", "category": "기타"}))

    monkeypatch.setattr(gemini_service.client.models, "generate_content", fake_generate)

    res = client.post(
        path, params={"group_id": group_id}, files={"file": upload}, headers=headers
    )

    assert res.status_code == 200
    assert called_on_event_loop == [False]
