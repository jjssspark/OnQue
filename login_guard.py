"""로그인 시도 횟수 제한.

같은 이메일로 짧은 시간에 계속 틀리면 잠시 막는다. 기록을 메모리가 아니라 DB에
두는 이유: 무료 서버는 안 쓰면 꺼져서 메모리에 둔 횟수가 사라진다.
"""

import logging
import math
from datetime import datetime, timedelta, timezone

from fastapi import HTTPException
from sqlalchemy import case, delete, insert, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from models import LoginAttempt

logger = logging.getLogger(__name__)

MAX_ATTEMPTS = 5
WINDOW = timedelta(minutes=15)


def _now() -> datetime:
    """테스트가 시계를 고정할 수 있게 한 곳으로 모은다."""
    return datetime.now(timezone.utc)


def _key(email: str) -> str:
    return email.strip().lower()


def _count_attempt(db: Session, email: str, now: datetime) -> tuple[int, datetime]:
    """시도 1건을 더하고 (지금까지 횟수, 기록이 풀리는 시각)을 돌려준다.

    읽고 나서 쓰지 않고 UPDATE 한 번으로 센다. 나누면 동시에 온 요청들이 같은
    횟수를 읽고 모두 통과한다.
    """
    expired = LoginAttempt.expires_at <= now
    bump = (
        update(LoginAttempt)
        .where(LoginAttempt.email == email)
        .values(
            attempts=case((expired, 1), else_=LoginAttempt.attempts + 1),
            # 마지막으로 허용된 시도에서 막는 시간을 새로 잡는다. 그 뒤로는 늘리지
            # 않는다. 늘리면 남이 가끔 찔러보는 것만으로 본인이 계속 못 들어온다.
            expires_at=case(
                (expired, now + WINDOW),
                (LoginAttempt.attempts + 1 == MAX_ATTEMPTS, now + WINDOW),
                else_=LoginAttempt.expires_at,
            ),
        )
        .returning(LoginAttempt.attempts, LoginAttempt.expires_at)
        .execution_options(synchronize_session=False)
    )

    row = db.execute(bump).one_or_none()
    if row is None:
        # 아무 이메일이나 넣어도 행이 생기므로, 새로 만들 때 지난 것을 치운다.
        db.execute(
            delete(LoginAttempt)
            .where(expired)
            .execution_options(synchronize_session=False)
        )
        try:
            with db.begin_nested():
                db.execute(
                    insert(LoginAttempt).values(
                        email=email, attempts=1, expires_at=now + WINDOW
                    )
                )
            row = (1, now + WINDOW)
        except IntegrityError:
            # 같은 이메일의 다른 요청이 먼저 만들었다. 그 행에 더한다.
            row = db.execute(bump).one()
    db.commit()

    attempts, expires_at = row
    if expires_at.tzinfo is None:  # SQLite는 시간대를 돌려주지 않는다.
        expires_at = expires_at.replace(tzinfo=timezone.utc)
    return attempts, expires_at


def check_and_count(db: Session, email: str) -> None:
    """비밀번호를 확인하기 전에 부른다. 한도를 넘었으면 429를 던진다.

    틀린 뒤에 세면, 비밀번호를 확인하는 동안 동시에 온 요청이 모두 통과한다.
    """
    now = _now()
    attempts, expires_at = _count_attempt(db, _key(email), now)
    if attempts <= MAX_ATTEMPTS:
        return

    seconds = math.ceil((expires_at - now).total_seconds())
    logger.warning("로그인 시도 한도 초과", extra={"event": "auth.login.locked"})
    raise HTTPException(
        status_code=429,
        detail={
            "code": "AUTH_LOGIN_LOCKED",
            "message": f"로그인 시도가 너무 많습니다. {math.ceil(seconds / 60)}분 뒤에 다시 시도해주세요.",
        },
        headers={"Retry-After": str(seconds)},
    )


def clear(db: Session, email: str) -> None:
    """로그인에 성공하면 횟수를 지운다."""
    db.execute(
        delete(LoginAttempt)
        .where(LoginAttempt.email == _key(email))
        .execution_options(synchronize_session=False)
    )
    db.commit()
