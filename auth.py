import hashlib
import hmac
import os
from datetime import datetime, timedelta, timezone
from typing import TYPE_CHECKING

import bcrypt
import jwt
from fastapi import Depends, Header, HTTPException
from sqlalchemy.orm import Session

from db import get_db

if TYPE_CHECKING:
    from models import User

JWT_SECRET = os.environ["JWT_SECRET"]
JWT_ALGORITHM = "HS256"
JWT_EXPIRES_HOURS = 24 * 7


def hash_password(password: str) -> str:
    return bcrypt.hashpw(password.encode("utf-8"), bcrypt.gensalt()).decode("utf-8")


def verify_password(password: str, password_hash: str) -> bool:
    return bcrypt.checkpw(password.encode("utf-8"), password_hash.encode("utf-8"))


def password_fingerprint(password_hash: str) -> str:
    """토큰에 넣을 비밀번호 지문. 비밀번호가 바뀌면 지문도 바뀌어 예전 토큰이 막힌다.

    JWT 본문은 누구나 읽을 수 있어서 해시를 그대로 넣지 않고 서버 비밀키로 한 번 더 감싼다.
    """
    digest = hmac.new(JWT_SECRET.encode(), password_hash.encode(), hashlib.sha256).hexdigest()
    return digest[:16]


def create_access_token(user_id: int, password_hash: str) -> str:
    payload = {
        "sub": str(user_id),
        "pwd": password_fingerprint(password_hash),
        "exp": datetime.now(timezone.utc) + timedelta(hours=JWT_EXPIRES_HOURS),
    }
    return jwt.encode(payload, JWT_SECRET, algorithm=JWT_ALGORITHM)


def _decode_payload(token: str) -> dict:
    try:
        return jwt.decode(token, JWT_SECRET, algorithms=[JWT_ALGORITHM])
    except jwt.ExpiredSignatureError:
        raise HTTPException(
            status_code=401,
            detail={"code": "AUTH_TOKEN_EXPIRED", "message": "인증 토큰이 만료되었습니다."},
        )
    except jwt.PyJWTError:
        raise HTTPException(
            status_code=401,
            detail={"code": "AUTH_TOKEN_INVALID", "message": "인증 토큰이 유효하지 않습니다."},
        )


def decode_access_token(token: str) -> int:
    return int(_decode_payload(token)["sub"])


def get_current_user(
    authorization: str = Header(default=""), db: Session = Depends(get_db)
) -> "User":
    from models import User

    if not authorization.startswith("Bearer "):
        raise HTTPException(
            status_code=401,
            detail={"code": "AUTH_TOKEN_INVALID", "message": "인증 토큰이 유효하지 않습니다."},
        )
    token = authorization.removeprefix("Bearer ")
    payload = _decode_payload(token)
    user = db.get(User, int(payload["sub"]))
    if not user:
        raise HTTPException(
            status_code=401,
            detail={"code": "AUTH_TOKEN_INVALID", "message": "인증 토큰이 유효하지 않습니다."},
        )
    if not hmac.compare_digest(payload.get("pwd", ""), password_fingerprint(user.password_hash)):
        raise HTTPException(
            status_code=401,
            detail={"code": "AUTH_TOKEN_REVOKED", "message": "비밀번호가 바뀌어 다시 로그인해야 합니다."},
        )
    return user
