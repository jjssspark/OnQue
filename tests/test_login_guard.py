"""비밀번호를 계속 넣어보는 공격을 막는다."""

from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import select

import login_guard
from models import LoginAttempt
from routers import auth as auth_router

EMAIL = "kim@onque.dev"
PASSWORD = "password123"
START = datetime(2026, 12, 16, 9, 0, tzinfo=timezone.utc)


@pytest.fixture()
def clock(monkeypatch):
    now = {"value": START}
    monkeypatch.setattr(login_guard, "_now", lambda: now["value"])

    def advance(**kwargs):
        now["value"] += timedelta(**kwargs)

    return advance


@pytest.fixture()
def account(client):
    res = client.post(
        "/api/v1/auth/signup", json={"email": EMAIL, "password": PASSWORD, "name": "김담당"}
    )
    return res.json()["data"]["token"]


def _login(client, password="wrong-password", email=EMAIL):
    return client.post("/api/v1/auth/login", json={"email": email, "password": password})


def _fail(client, times, email=EMAIL):
    return [_login(client, email=email).status_code for _ in range(times)]


def test_다섯_번_틀리면_맞는_비밀번호도_막는다(client, account, clock):
    assert _fail(client, 5) == [401] * 5

    res = _login(client, PASSWORD)

    assert res.status_code == 429
    assert res.json()["error"]["code"] == "AUTH_LOGIN_LOCKED"
    assert "15분" in res.json()["error"]["message"]
    assert res.headers["retry-after"] == "900"


def test_다섯_번째에_맞히면_로그인된다(client, account, clock):
    _fail(client, 4)

    assert _login(client, PASSWORD).status_code == 200


def test_막힌_지_15분이_지나면_풀린다(client, account, clock):
    _fail(client, 5)

    clock(minutes=14, seconds=59)
    assert _login(client, PASSWORD).status_code == 429
    clock(seconds=1)
    assert _login(client, PASSWORD).status_code == 200


def test_막힌_동안_더_시도해도_시간이_늘지_않는다(client, account, clock):
    """늘어나면 공격자가 가끔 찔러보는 것만으로 본인을 영영 못 들어오게 한다."""
    _fail(client, 5)
    clock(minutes=10)
    assert _fail(client, 3) == [429] * 3
    clock(minutes=5)

    assert _login(client, PASSWORD).status_code == 200


def test_첫_실패에서_15분이_지나면_횟수를_새로_센다(client, account, clock):
    _fail(client, 4)
    clock(minutes=15)

    assert _fail(client, 4) == [401] * 4


def test_로그인에_성공하면_횟수를_지운다(client, account, clock, db_session):
    _fail(client, 4)
    _login(client, PASSWORD)

    assert db_session.scalars(select(LoginAttempt)).all() == []
    assert _fail(client, 4) == [401] * 4


def test_없는_이메일도_똑같이_막는다(client, account, clock):
    """가입된 이메일만 막히면 그걸로 가입 여부를 알 수 있다."""
    real = [_login(client) for _ in range(6)]
    ghost = [_login(client, email="nobody@onque.dev") for _ in range(6)]

    assert [r.status_code for r in ghost] == [401] * 5 + [429]
    assert [r.json() for r in ghost] == [r.json() for r in real]


def test_대소문자와_공백을_바꿔도_같은_이메일로_센다(client, account, clock):
    _fail(client, 3)
    _fail(client, 2, email=" KIM@OnQue.dev ")

    assert _login(client, PASSWORD).status_code == 429


def test_다른_사람의_로그인에는_영향이_없다(client, account, clock):
    _fail(client, 5, email="other@onque.dev")

    assert _login(client, PASSWORD).status_code == 200


def test_막혀도_이미_로그인한_사람은_계속_쓴다(client, account, clock):
    _fail(client, 5)

    res = client.get("/api/v1/me", headers={"Authorization": f"Bearer {account}"})

    assert res.status_code == 200


def test_지난_기록은_치운다(client, clock, db_session):
    """아무 이메일이나 넣어도 행이 생기므로 치우지 않으면 끝없이 쌓인다."""
    for i in range(3):
        _login(client, email=f"ghost{i}@onque.dev")
    clock(minutes=15)
    _login(client, email="new@onque.dev")

    assert db_session.scalars(select(LoginAttempt.email)).all() == ["new@onque.dev"]


def test_지나치게_긴_이메일은_기록하지_않고_거절한다(client, db_session):
    assert _login(client, email="a" * 321).status_code == 422
    assert db_session.scalars(select(LoginAttempt)).all() == []


def test_없는_이메일도_비밀번호_확인을_똑같이_거친다(client, monkeypatch):
    """건너뛰면 응답이 훨씬 빨라서(실측 186ms와 3ms) 시간만 재도 가입 여부가 보인다."""
    checked = []
    monkeypatch.setattr(
        auth_router, "verify_password", lambda pw, hashed: checked.append(hashed) or False
    )

    assert _login(client, email="nobody@onque.dev").status_code == 401
    assert len(checked) == 1
