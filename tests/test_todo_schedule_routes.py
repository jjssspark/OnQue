"""할 일과 일정의 기본 동작.

막아야 할 요청을 막는 테스트만 있고, 정상 요청이 실제로 저장되는지 보는
테스트가 없었다. 응답만 믿지 않고 목록을 다시 불러 확인한다.
"""

import pytest


def _signup(client, email):
    res = client.post(
        "/api/v1/auth/signup", json={"email": email, "password": "password123", "name": "팀원"}
    )
    return {"Authorization": f"Bearer {res.json()['data']['token']}"}


@pytest.fixture()
def team(client):
    """(로그인 헤더, 팀 id)"""
    headers = _signup(client, "owner@onque.dev")
    group = client.post("/api/v1/groups", json={"name": "A팀"}, headers=headers).json()["data"]
    return headers, group["id"]


def _add_todo(client, team, content="견적서 보내기", due_date="2026-12-23"):
    headers, group_id = team
    res = client.post(
        "/todos",
        json={"group_id": group_id, "content": content, "due_date": due_date},
        headers=headers,
    )
    assert res.status_code == 200
    return res.json()


def _add_schedule(client, team, title="주간 회의", scheduled_date="2026-12-24"):
    headers, group_id = team
    res = client.post(
        "/schedules",
        json={"group_id": group_id, "title": title, "scheduled_date": scheduled_date},
        headers=headers,
    )
    assert res.status_code == 200
    return res.json()


def _list(client, team, path):
    headers, group_id = team
    res = client.get(path, params={"group_id": group_id}, headers=headers)
    assert res.status_code == 200
    return res.json()


def test_할_일을_완료했다가_되돌릴_수_있다(client, team):
    todo = _add_todo(client, team)

    for is_done in (True, False):
        res = client.patch(f"/todos/{todo['id']}", json={"is_done": is_done}, headers=team[0])

        assert res.status_code == 200
        # 완료 표시만 바뀌고 내용과 마감일은 그대로여야 한다.
        assert _list(client, team, "/todos") == [{**todo, "is_done": is_done}]


def test_할_일의_내용과_마감일을_고친다(client, team):
    todo = _add_todo(client, team)

    res = client.patch(
        f"/todos/{todo['id']}",
        json={"content": "견적서 다시 보내기", "due_date": "2026-12-28"},
        headers=team[0],
    )

    assert res.status_code == 200
    assert _list(client, team, "/todos") == [
        {**todo, "content": "견적서 다시 보내기", "due_date": "2026-12-28"}
    ]


def test_완료한_할_일은_목록_뒤로_간다(client, team):
    _add_todo(client, team, "남은 일")
    done = _add_todo(client, team, "끝난 일")

    client.patch(f"/todos/{done['id']}", json={"is_done": True}, headers=team[0])

    assert [t["content"] for t in _list(client, team, "/todos")] == ["남은 일", "끝난 일"]


def test_할_일을_지우면_그것만_사라진다(client, team):
    target = _add_todo(client, team, "지울 일")
    kept = _add_todo(client, team, "남길 일")

    res = client.delete(f"/todos/{target['id']}", headers=team[0])

    assert res.status_code == 200
    assert _list(client, team, "/todos") == [kept]


def test_일정을_등록하면_날짜_순서로_보인다(client, team):
    _add_schedule(client, team, "나중 일정", "2027-01-05")
    _add_schedule(client, team, "먼저 일정", "2026-12-24")

    assert [(s["title"], s["scheduled_date"]) for s in _list(client, team, "/schedules")] == [
        ("먼저 일정", "2026-12-24"),
        ("나중 일정", "2027-01-05"),
    ]


def test_일정은_보낸_항목만_바뀐다(client, team):
    schedule = _add_schedule(client, team)
    path = f"/schedules/{schedule['id']}"

    assert client.patch(path, json={"title": "월간 회의"}, headers=team[0]).status_code == 200
    assert _list(client, team, "/schedules") == [{**schedule, "title": "월간 회의"}]

    res = client.patch(path, json={"scheduled_date": "2026-12-30"}, headers=team[0])
    assert res.status_code == 200
    assert _list(client, team, "/schedules") == [
        {**schedule, "title": "월간 회의", "scheduled_date": "2026-12-30"}
    ]


def test_일정을_지우면_그것만_사라진다(client, team):
    target = _add_schedule(client, team, "지울 일정")
    kept = _add_schedule(client, team, "남길 일정")

    res = client.delete(f"/schedules/{target['id']}", headers=team[0])

    assert res.status_code == 200
    assert _list(client, team, "/schedules") == [kept]


@pytest.mark.parametrize(("path", "add"), [("/todos", _add_todo), ("/schedules", _add_schedule)])
def test_다른_팀_사람은_지울_수_없다(client, team, path, add):
    item = add(client, team)
    outsider = _signup(client, "outsider@onque.dev")

    res = client.delete(f"{path}/{item['id']}", headers=outsider)

    assert res.status_code == 403
    assert _list(client, team, path) == [item]


@pytest.mark.parametrize("path", ["/todos/999", "/schedules/999"])
def test_없는_것을_고치거나_지우면_404다(client, team, path):
    assert client.patch(path, json={}, headers=team[0]).status_code == 404
    assert client.delete(path, headers=team[0]).status_code == 404


@pytest.mark.parametrize(
    ("body", "code"),
    [
        ({"due_date": "2026-13-45"}, "TODO_DATE_INVALID"),
        ({"content": "  "}, "TODO_CONTENT_REQUIRED"),
        # 하나라도 틀리면 같이 보낸 맞는 값도 저장하지 않는다.
        ({"is_done": True, "due_date": "내일"}, "TODO_DATE_INVALID"),
    ],
)
def test_할_일을_잘못된_값으로_고치면_거절하고_그대로_둔다(client, team, body, code):
    todo = _add_todo(client, team)

    res = client.patch(f"/todos/{todo['id']}", json=body, headers=team[0])

    assert res.status_code == 400
    assert res.json()["error"]["code"] == code
    assert _list(client, team, "/todos") == [todo]


def test_마감일에_빈_문자열을_보내면_마감일을_지운다(client, team):
    todo = _add_todo(client, team)

    res = client.patch(f"/todos/{todo['id']}", json={"due_date": ""}, headers=team[0])

    assert res.status_code == 200
    assert _list(client, team, "/todos") == [{**todo, "due_date": None}]


def test_AI가_이상한_날짜를_줘도_할_일_등록은_된다(client, team):
    # 요약 화면이 AI가 뽑은 날짜를 그대로 보낸다. 날짜 때문에 등록까지 막지 않는다.
    assert _add_todo(client, team, due_date="12월 말쯤")["due_date"] is None


@pytest.mark.parametrize(
    ("body", "code"),
    [
        ({"scheduled_date": "2026-13-45"}, "SCHEDULE_DATE_INVALID"),
        ({"scheduled_date": ""}, "SCHEDULE_DATE_INVALID"),
        ({"title": "  "}, "SCHEDULE_TITLE_REQUIRED"),
    ],
)
def test_일정을_잘못된_값으로_고치면_거절하고_그대로_둔다(client, team, body, code):
    schedule = _add_schedule(client, team)

    res = client.patch(f"/schedules/{schedule['id']}", json=body, headers=team[0])

    assert res.status_code == 400
    assert res.json()["error"]["code"] == code
    assert _list(client, team, "/schedules") == [schedule]


def test_제목이_공백인_일정은_등록하지_않는다(client, team):
    headers, group_id = team

    res = client.post(
        "/schedules",
        json={"group_id": group_id, "title": "  ", "scheduled_date": "2026-12-24"},
        headers=headers,
    )

    assert res.status_code == 400
    assert res.json()["error"]["code"] == "SCHEDULE_TITLE_REQUIRED"
    assert _list(client, team, "/schedules") == []
