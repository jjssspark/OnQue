"""채점기가 맞게 세는지 본다. 채점기가 틀리면 점수도 믿을 수 없다."""

import json

import gemini_service
from scripts import eval_summary

CASES = eval_summary.load_cases()


def _item(content, due_date="", client_name="", evidence=""):
    return {
        "content": content, "due_date": due_date,
        "client_name": client_name, "evidence": evidence,
    }


def _perfect() -> dict:
    return {
        doc["id"]: {
            "category": doc["category"],
            **{
                kind: [
                    _item(a["content"], a["due_date"], a["client_name"], a["evidence"])
                    for a in doc["answers"] if a["kind"] == kind
                ]
                for kind in eval_summary.KINDS
            },
        }
        for doc in CASES["docs"]
    }


def _score_one(doc_id, action_items=(), commitments=()):
    output = {"category": "기타", "action_items": list(action_items), "commitments": list(commitments)}
    return eval_summary.score(CASES, {doc_id: output})


def test_정답을_그대로_넣으면_만점이다():
    result = eval_summary.score(CASES, _perfect())

    assert result["problems"] == []
    assert result["category"] == 15
    assert result["kinds"]["action_items"]["correct"] == 19
    commitments = result["kinds"]["commitments"]
    assert all(
        commitments[k] == 13 for k in ("answers", "correct", "due_ok", "client_ok", "evidence_ok")
    )


def test_근거와_함정_문장은_모두_본문에_있다():
    for doc in CASES["docs"]:
        for text in [a["evidence"] for a in doc["answers"]] + [t["text"] for t in doc["traps"]]:
            assert text in doc["text"], (doc["id"], text)


def test_아무것도_안_뽑으면_전부_빠뜨린_것이다():
    empty = {d["id"]: {"category": "", "action_items": [], "commitments": []} for d in CASES["docs"]}

    result = eval_summary.score(CASES, empty)

    assert result["kinds"]["action_items"]["correct"] == 0
    assert len(result["problems"]) == 32


def test_고객사가_할_일을_뽑으면_틀린_것이다():
    result = _score_one("D02", action_items=[_item("제품 사진 원본 전달", "2026-12-18")])

    assert result["kinds"]["action_items"]["wrong"] == 1


def test_약속이_할_일에도_나오면_세지_않는다():
    result = _score_one("D04", action_items=[_item("견적서 다시 보내기", "2026-12-23")])

    count = result["kinds"]["action_items"]
    assert (count["correct"], count["wrong"]) == (0, 0)


def test_내부_할_일을_약속으로_뽑으면_틀린_것이다():
    result = _score_one("D07", commitments=[_item("새해 제안서 초안 공유")])

    assert result["kinds"]["commitments"]["wrong"] == 1


def test_애매한_말은_약속으로_뽑았을_때만_틀린_것이다():
    vague = _item("날씨 표시가 가능한지 검토", evidence="가능한지 검토해볼게요.")

    result = _score_one("D04", action_items=[vague], commitments=[vague])

    assert result["kinds"]["action_items"]["wrong"] == 0
    assert result["kinds"]["commitments"]["wrong"] == 1


def test_같은_정답을_두_번_뽑아도_한_번만_센다():
    item = _item("테스트 서버 인증서 갱신", "2026-12-18")

    result = _score_one("D01", action_items=[item, item])

    count = result["kinds"]["action_items"]
    assert (count["correct"], count["wrong"]) == (1, 0)


def test_마감일이_다르면_찾은_것으로_세되_따로_알린다():
    result = _score_one("D10", action_items=[_item("설문 문항 만들기", "2026-12-18")])

    count = result["kinds"]["action_items"]
    assert (count["correct"], count["due_ok"]) == (1, 0)
    assert any(p[2] == "마감일 다름" for p in result["problems"])


def test_상대_이름에_담당자가_붙으면_맞은_것으로_세지_않는다():
    # 서비스는 등록된 고객사와 이름이 똑같을 때만 연결한다.
    def client_ok(name):
        result = _score_one("D04", commitments=[_item("견적서 보내기", "2026-12-23", name)])
        return result["kinds"]["commitments"]["client_ok"]

    assert client_ok("모아여행") == 1
    assert client_ok("모아여행 강수아 대리") == 0


def test_정답표에_없는_항목은_사람이_보도록_알린다():
    result = _score_one("D03", action_items=[_item("복사 용지 주문")])

    assert result["kinds"]["action_items"]["wrong"] == 1
    assert result["problems"][0][2] == "사람 확인 필요"


def test_실행은_받은_문서를_건너뛰고_문서마다_한_번만_부른다(tmp_path, monkeypatch):
    path = tmp_path / "out.json"
    path.write_text(json.dumps({"D01": {}}), encoding="utf-8")
    called = []

    def fake(file, prompt, *, claim):
        called.append((file.filename, claim(), claim(), gemini_service.korean_date_context()))
        return {"headline": "x"}, "x"

    # run이 기준일 함수를 바꿔 끼우므로, 다른 테스트로 새지 않게 되돌릴 값을 등록한다.
    monkeypatch.setattr(gemini_service, "korean_date_context", gemini_service.korean_date_context)
    models = gemini_service.client.models
    monkeypatch.setattr(models, "generate_content", models.generate_content)
    monkeypatch.setattr(gemini_service, "summarize_upload", fake)
    monkeypatch.setattr(eval_summary.time, "sleep", lambda _: None)

    eval_summary.run(path)

    assert len(called) == 14
    assert called[0] == ("D02.txt", True, False, "오늘 날짜는 2026-12-17(목)이다.")
    assert len(json.loads(path.read_text(encoding="utf-8"))) == 15
