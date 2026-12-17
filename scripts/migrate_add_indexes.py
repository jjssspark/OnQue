"""기존 DB에 조회용 인덱스를 추가한다.

create_all은 이미 있는 테이블에 인덱스를 만들지 않는다. models.py에 선언된
인덱스 중 DB에 없는 것만 만들며, 여러 번 실행해도 안전하다.

CONCURRENTLY로 만들어 그동안에도 저장이 막히지 않는다. 이 방식은 트랜잭션
안에서 쓸 수 없고, 중간에 실패하면 못 쓰는 인덱스가 이름만 남는다. 그래서
못 쓰는 상태로 남은 것은 지우고 다시 만든다.

실행:
    python -m scripts.migrate_add_indexes

되돌리기:
    DROP INDEX CONCURRENTLY <인덱스 이름>;
"""

from sqlalchemy import inspect, text
from sqlalchemy.schema import CreateIndex

import models  # noqa: F401  Base.metadata에 테이블을 등록한다
from db import Base, engine


def migrate() -> None:
    with engine.connect().execution_options(isolation_level="AUTOCOMMIT") as conn:
        broken = set(
            conn.scalars(
                text(
                    "SELECT c.relname FROM pg_index i "
                    "JOIN pg_class c ON c.oid = i.indexrelid WHERE NOT i.indisvalid"
                )
            )
        )
        for table in Base.metadata.sorted_tables:
            existing = {ix["name"] for ix in inspect(engine).get_indexes(table.name)}
            for index in sorted(table.indexes, key=lambda i: i.name):
                if index.name in broken:
                    conn.execute(text(f'DROP INDEX CONCURRENTLY "{index.name}"'))
                elif index.name in existing:
                    print(f"이미 있음: {index.name}")
                    continue
                index.dialect_options["postgresql"]["concurrently"] = True
                conn.execute(CreateIndex(index))
                print(f"만듦: {index.name}")


if __name__ == "__main__":
    migrate()
