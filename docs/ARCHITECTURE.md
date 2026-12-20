# OnQue 구조도

서버와 DB가 어떻게 이어져 있고, 요청 하나가 어떤 길을 지나가는지 그림으로 정리한 문서다.
처음 보는 사람은 [OnQue 이해하기](PROJECT-GUIDE.md)를 먼저 읽는 게 편하다. 이 문서는 그보다
한 단계 자세하고, 실패했을 때 어떻게 되는지까지 담았다.

2026-12-17 `main` 브랜치 기준이다. ERD와 파일 관계는 코드에서 뽑아서 그렸다.

- [1. 전체 구조](#1-전체-구조)
- [2. 배포](#2-배포)
- [3. 서버 안의 구조](#3-서버-안의-구조)
- [4. ERD](#4-erd)
- [5. 문서를 올려서 요약되기까지](#5-문서를-올려서-요약되기까지)
- [6. 채팅에서 약속을 찾기까지](#6-채팅에서-약속을-찾기까지)
- [7. 아직 아쉬운 점](#7-아직-아쉬운-점)

## 1. 전체 구조

```mermaid
flowchart LR
    U["사용자 브라우저"]
    subgraph V["Vercel"]
        F["Next.js 화면"]
    end
    subgraph R["Render"]
        B["FastAPI 서버"]
        G{"AI 호출 장부<br/>오늘 더 써도 되나?"}
    end
    subgraph N["Neon"]
        D[("PostgreSQL")]
    end
    subgraph GG["Google"]
        A["Gemini 2.5 Flash"]
    end

    U -->|"화면 받기"| F
    U -->|"API 요청 + 로그인 토큰"| B
    B -->|"읽기, 쓰기"| D
    B -->|"AI가 필요할 때"| G
    G -->|"된다"| A
    G -->|"안 된다"| X["429로 거절"]
    G -.->|"쓴 횟수 기록"| D
```

- 화면은 Vercel에서 받지만, 데이터는 브라우저가 FastAPI 서버에 직접 요청한다.
- 브라우저는 DB나 Gemini에 직접 붙지 않는다. DB 주소와 Gemini 키가 서버에만 있어야 하기 때문이다.
- AI를 부르는 길은 모두 장부를 지난다. 무료로 하루 20번만 쓸 수 있어서, 부르기 전에 먼저 한 번을 깎는다.
  이유는 [ADR 0001](adr/0001-call-budget-single-ledger.md)과 [ADR 0002](adr/0002-pre-deduction.md)에 있다.

## 2. 배포

```mermaid
flowchart LR
    P["브랜치에 push"] --> C["GitHub Actions<br/>pytest, vitest, 빌드"]
    C -->|"통과하면 사람이 합침"| M["main 브랜치"]
    M --> C2["GitHub Actions<br/>한 번 더 확인"]
    M -->|"자동 배포"| V["Vercel<br/>화면"]
    M -->|"자동 배포"| R["Render<br/>서버"]
    S["scripts/migrate_*.py"] -.->|"사람이 직접 실행"| D[("Neon")]
```

배포만으로는 이미 있는 테이블이 바뀌지 않는다. 서버가 켜질 때 없는 테이블은 새로 만들지만,
있는 테이블에 컬럼이나 인덱스를 더하지는 않는다. 그래서 그런 변경은 마이그레이션 스크립트를 따로 실행한다.

## 3. 서버 안의 구조

```mermaid
flowchart TD
    subgraph API["1. 요청을 받는다"]
        direction LR
        MAIN["main.py<br/>요약, 할 일<br/>일정, 채팅"]
        RT["routers/<br/>로그인, 팀, 약속<br/>비서, 공지"]
    end
    subgraph CHECK["2. 들어와도 되는지 확인한다"]
        direction LR
        LG["login_guard.py<br/>로그인 5번 제한"]
        AUTH["auth.py<br/>로그인 토큰"]
        PERM["permissions.py<br/>이 팀 사람인가"]
    end
    subgraph SVC["3. 기능을 처리한다"]
        direction LR
        AS["assistant_service.py<br/>비서 정보 정리<br/>제안 검사"]
        CS["commitment_service.py<br/>약속 저장<br/>자동 검사"]
        GS["gemini_service.py<br/>Gemini 호출"]
        CB["call_budget.py<br/>AI 호출 장부"]
        AS --> CS --> GS --> CB
    end
    DB[("4. models.py, db.py<br/>테이블과 DB 연결")]

    API --> CHECK --> SVC --> DB
```

큰 흐름만 그렸다. 실제로는 할 일이나 일정처럼 간단한 기능은 3번을 거치지 않고 바로 DB를 읽고 쓴다.
3번 안의 화살표는 어느 파일이 어느 파일을 불러 쓰는지를 나타낸다.

| 파일 | 왜 따로 뒀나 |
|---|---|
| `gemini_service.py` | Gemini를 부르는 코드를 한 곳에 모았다. 장부를 안 거치고 부르는 코드가 생기면 테스트가 잡는다 |
| `call_budget.py` | 요약, 채팅, 비서, 자동 검사가 하루 20번을 나눠 쓴다. 각자 세면 합계가 틀어진다 |
| `permissions.py` | 팀원인지 확인하는 규칙이 파일마다 다르면 한 곳만 빠져도 다른 팀 데이터가 보인다 |

`main.py`에는 초기에 만든 기능이 남아 있고, 나중에 만든 기능은 `routers/`로 나눴다.

## 4. ERD

### 핵심 테이블

기능을 이해하는 데 필요한 테이블 10개와 주요 컬럼만 담았다. 팀과 채팅방을 만든 사람을 잇는 선은 뺐다.

```mermaid
erDiagram
    users ||--o{ group_memberships : "팀원"
    groups ||--o{ group_memberships : "팀원"
    groups |o--o{ documents : "요약 문서"
    groups ||--o{ todos : "할 일"
    groups ||--o{ clients : "고객사"
    groups ||--o{ commitments : "약속"
    clients |o--o{ commitments : "약속"
    chat_rooms |o--o{ commitments : "약속"
    groups ||--o{ chat_rooms : "채팅방"
    chat_rooms ||--o{ chat_room_members : "방 참여자"
    users ||--o{ chat_room_members : "방 참여자"
    chat_rooms ||--o{ chat_messages : "메시지"
    groups {
        integer id PK
        text name
        integer created_by FK
    }
    users {
        integer id PK
        text email UK
        text name
    }
    group_memberships {
        integer user_id PK, FK
        integer group_id PK, FK
        text role
    }
    documents {
        integer id PK
        integer group_id FK
        text source_type
        text summary
        text summary_json
    }
    todos {
        integer id PK
        integer group_id FK
        text content
        date due_date
        boolean is_done
    }
    clients {
        integer id PK
        integer group_id FK
        text name
    }
    commitments {
        integer id PK
        integer group_id FK
        integer client_id FK
        text content
        date due_date
        text status
        text source_type
        integer source_id
        integer room_id FK
        text evidence
    }
    chat_rooms {
        integer id PK
        integer group_id FK
        text name
        boolean ai_mode
        boolean commitment_scan
        integer created_by FK
        integer last_scanned_message_id
    }
    chat_room_members {
        integer room_id PK, FK
        integer user_id PK, FK
    }
    chat_messages {
        integer id PK
        integer room_id FK
        text sender
        text content
        boolean is_bot
    }
```

눈여겨볼 점은 네 가지다.

- 팀이 기준이다. 데이터 대부분에 `group_id`가 있고, 볼 때마다 그 팀 사람인지 확인한다.
- 채팅은 한 번 더 확인한다. 같은 팀이어도 방에 초대받지 않았으면 볼 수 없어서 `chat_room_members`가 따로 있다.
- 약속에는 근거 문장(`evidence`)을 남긴다. AI가 틀릴 수 있으니 사람이 원문을 보고 확정한다.
- 약속의 `source_id`는 문서 번호일 수도, 메시지 번호일 수도 있다. `source_type`에 따라 달라져서 외래키를 걸지 못했다.

### 전체 테이블 15개

관계를 보기 위한 그림이라 키만 담았다. 전체 컬럼은 [models.py](../models.py)에 있다.

```mermaid
erDiagram
    users ||--o{ groups : "만든 사람"
    groups ||--o{ announcements : "공지"
    users ||--o{ announcements : "쓴 사람"
    groups ||--o{ chat_rooms : "채팅방"
    users ||--o{ chat_rooms : "만든 사람"
    groups ||--o{ clients : "고객사"
    groups |o--o{ documents : "요약 문서"
    groups ||--o{ group_invitations : "초대"
    users ||--o{ group_invitations : "초대한 사람"
    users ||--o{ group_memberships : "팀원"
    groups ||--o{ group_memberships : "팀원"
    groups |o--o{ schedules : "일정"
    groups ||--o{ todos : "할 일"
    chat_rooms ||--o{ chat_messages : "메시지"
    chat_rooms ||--o{ chat_room_members : "방 참여자"
    users ||--o{ chat_room_members : "방 참여자"
    groups ||--o{ commitments : "약속"
    clients |o--o{ commitments : "약속"
    chat_rooms |o--o{ commitments : "약속"
    call_budget {
        date day PK
    }
    login_attempts {
        text email PK
    }
    users {
        integer id PK
    }
    groups {
        integer id PK
        integer created_by FK
    }
    announcements {
        integer id PK
        integer group_id FK
        integer author_id FK
    }
    chat_rooms {
        integer id PK
        integer group_id FK
        integer created_by FK
    }
    clients {
        integer id PK
        integer group_id FK
    }
    documents {
        integer id PK
        integer group_id FK
    }
    group_invitations {
        integer id PK
        integer group_id FK
        integer invited_by FK
    }
    group_memberships {
        integer user_id PK, FK
        integer group_id PK, FK
    }
    schedules {
        integer id PK
        integer group_id FK
    }
    todos {
        integer id PK
        integer group_id FK
    }
    chat_messages {
        integer id PK
        integer room_id FK
    }
    chat_room_members {
        integer room_id PK, FK
        integer user_id PK, FK
    }
    commitments {
        integer id PK
        integer group_id FK
        integer client_id FK
        integer room_id FK
    }
```

`call_budget`과 `login_attempts`는 아무 데도 이어지지 않는다. AI 한도는 팀마다가 아니라 서비스 전체에 하나고,
로그인 시도는 가입하지 않은 이메일도 똑같이 세야 해서 사용자 테이블에 연결하지 않았다.

## 5. 문서를 올려서 요약되기까지

```mermaid
sequenceDiagram
    actor U as 사용자
    participant S as FastAPI 서버
    participant L as AI 호출 장부
    participant G as Gemini
    participant D as PostgreSQL

    U->>S: 파일 올리기
    S->>S: 로그인, 팀원, 파일 종류와 크기 확인
    Note over S: 하나라도 안 맞으면 여기서 거절<br/>(401, 403, 400, 413)
    S->>L: AI 1번 써도 되나?
    alt 남은 횟수가 없음
        L-->>S: 안 된다
        S-->>U: 429, 오늘 한도를 다 씀
    else 남아 있음
        L-->>S: 된다 (먼저 1번 깎음)
        S->>G: 파일 + 지시문 + 오늘 날짜
        alt 정해진 형식으로 옴
            G-->>S: 요약, 할 일, 약속, 분류
        else 실패하거나 빈 요약
            S->>L: 1번 더 써도 되나?
            L-->>S: 된다
            S->>G: 형식 없이 다시 요청
            G-->>S: 글로 된 요약만
            Note over S: 할 일과 약속은 못 뽑음
        end
        S->>D: 요약 저장
        opt 자동 등록을 켰을 때
            S->>D: 할 일 저장
        end
        S->>D: 약속을 "확인 필요"로 저장
        S-->>U: 요약 결과
    end
```

- 요약을 먼저 저장하고 약속을 나중에 저장한다. 약속 저장이 실패해도 요약은 남는다.
- 두 번째 요청을 할 때 남은 횟수가 없으면 거기서 429로 끝난다. 그림에서는 줄였다.
- 문서를 글로만 받았을 때는 분류를 정하려고 한 번 더 부를 수 있다. 그래서 문서 하나에 최대 3번이다.
- Gemini가 하루 한도를 넘었다고 답하면 다시 시도하지 않는다. 장부도 "다 씀"으로 맞춘다.
- 요약이 오래 걸려도 다른 사람의 요청은 멈추지 않는다.
  처음에는 멈췄고, 고친 과정은 [업로드 개선 리포트](reports/2026-12-16-upload-blocking.md)에 있다.

## 6. 채팅에서 약속을 찾기까지

아무도 시키지 않아도 채팅에서 "금요일까지 보내드릴게요" 같은 약속을 찾는 기능이다.
무료 서버는 쓰는 사람이 없으면 꺼져서 정해진 시간마다 돌릴 수 없다. 그래서 누가 화면을 볼 때 같이 돌게 했다.

```mermaid
sequenceDiagram
    participant F as 화면
    participant S as FastAPI 서버
    participant D as PostgreSQL
    participant L as AI 호출 장부
    participant G as Gemini

    loop 화면을 보는 동안 30초마다
        F->>S: 약속 목록 주세요
        S->>D: 10분이 지났으면 검사 시각을 지금으로 바꾸기
        alt 아직 10분이 안 지남
            D-->>S: 바뀐 것 없음 (검사 건너뜀)
        else 10분이 지남
            D-->>S: 바뀜 (내가 검사함)
            loop 이 팀의 채팅방마다
                S->>D: 아직 안 읽은 메시지 (최대 100개)
                alt 15개보다 적음
                    Note over S: 다음 방으로
                else 15개 이상
                    S->>L: 자동 검사용으로 1번 써도 되나?
                    L-->>S: 된다
                    S->>G: 대화에서 약속 찾기
                    G-->>S: 약속 목록 (없으면 빈 목록)
                    S->>D: 약속을 "확인 필요"로 저장, 읽은 위치 옮기기
                end
            end
        end
        S->>D: 이 사람이 볼 수 있는 약속만 찾기
        S-->>F: 약속 목록
    end
```

- 두 사람이 동시에 화면을 열어도 검사는 한 번만 돈다. 시각을 먼저 바꾼 쪽만 검사한다.
- 그날 쓴 AI 횟수가 모두 합쳐 8번이 되면 자동 검사는 멈춘다. 남은 12번은 사람이 직접 쓰는 요약, 채팅,
  비서 몫으로 남긴다. 한도에 걸리면 남은 방은 보지 않고 끝낸다.
- AI 호출이 실패하면 읽은 위치를 옮기지 않는다. 다음 검사 때 같은 메시지를 다시 읽는다.
- 검사 중에 문제가 생겨도 약속 목록은 그대로 보여준다.
- 찾은 약속은 그 방에 있는 사람에게만 보인다. 다른 방의 대화 내용이 근거 문장으로 새면 안 되기 때문이다.
  방이 지워지면 확인할 참여자가 없어져서 팀 전체에 보인다.

## 7. 아직 아쉬운 점

- 자동 검사는 아무도 접속하지 않으면 돌지 않는다.
- 채팅방 목록은 방마다 마지막 메시지를 따로 찾는다. 인덱스로 빨라졌지만 방이 많아지면 다시 느려질 수 있다.
  [인덱스 리포트](reports/2026-12-16-db-indexes.md)에 적어 뒀다.
- `main.py`에 여러 기능이 모여 있다. `routers/`로 옮기면 찾기 쉬워진다.
- DB 변경 이력을 도구(Alembic)가 아니라 스크립트로 관리한다. 어느 DB에 무엇을 실행했는지 사람이 기억해야 한다.
