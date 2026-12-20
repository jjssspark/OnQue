import os

os.environ.setdefault("DATABASE_URL", "postgresql://unused:unused@localhost/unused")
os.environ.setdefault("JWT_SECRET", "test-secret-key-not-for-production")
os.environ.setdefault("GOOGLE_API_KEY", "test-key")

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool
from fastapi.testclient import TestClient

from sqlalchemy.engine import make_url

# TEST_DATABASE_URL이 있으면 그 PostgreSQL에서, 없으면 메모리 SQLite에서 돈다.
# 운영 DB가 PostgreSQL이라 SQLite에서만 돌면 질의 방언 차이를 놓친다(TS-043).
TEST_DATABASE_URL = os.environ.get("TEST_DATABASE_URL")

if TEST_DATABASE_URL:
    url = make_url(TEST_DATABASE_URL).set(drivername="postgresql+psycopg")
    # 테스트마다 모든 표를 지운다. 개발·운영 DB를 잘못 넣으면 데이터가 날아가므로 이름으로 막는다.
    if not (url.database or "").endswith("_test"):
        raise RuntimeError("TEST_DATABASE_URL의 DB 이름은 _test로 끝나야 합니다. 테스트가 모든 표를 지웁니다.")
    TEST_ENGINE = create_engine(url)
else:
    # 모든 스레드가 같은 메모리 DB를 보도록 연결 하나를 공유한다.
    TEST_ENGINE = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )

# Import db first
import db

# Replace the engine in db module BEFORE importing main
# This ensures main.py uses our test engine when it runs Base.metadata.create_all()
db.engine = TEST_ENGINE

# Now import main which will use the replaced engine
from db import Base, get_db
from main import app

TestSessionLocal = sessionmaker(bind=TEST_ENGINE, autoflush=False, autocommit=False)


@pytest.fixture()
def client():
    Base.metadata.create_all(bind=TEST_ENGINE)

    def override_get_db():
        db_session = TestSessionLocal()
        try:
            yield db_session
        finally:
            db_session.close()

    app.dependency_overrides[get_db] = override_get_db
    with TestClient(app) as test_client:
        yield test_client

    app.dependency_overrides.clear()
    Base.metadata.drop_all(bind=TEST_ENGINE)


@pytest.fixture()
def db_session(client):
    """Direct DB session sharing the same in-memory engine as `client`, for
    seeding rows that the HTTP API has no endpoint to create (e.g. a Todo
    inserted directly rather than extracted from a chat message)."""
    session = TestSessionLocal()
    try:
        yield session
    finally:
        session.close()


@pytest.fixture()
def two_groups(db_session):
    """group_id 1, 2를 쓰는 테스트용 그룹. 없는 그룹을 가리키면 Postgres가 외래키로 거절한다.

    표를 테스트마다 새로 만들기 때문에 처음 넣은 두 그룹은 1, 2번이 된다.
    """
    from models import Group, User

    owner = User(email="owner@test.dev", password_hash="x", name="그룹주인")
    db_session.add(owner)
    db_session.flush()
    groups = [Group(name="1팀", created_by=owner.id), Group(name="2팀", created_by=owner.id)]
    db_session.add_all(groups)
    db_session.commit()
    assert [g.id for g in groups] == [1, 2]
    return groups
