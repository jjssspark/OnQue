"""문서 요약이 할 일과 약속을 얼마나 맞히는지 잰다.

호출과 채점을 나눴다. Gemini 무료 한도가 하루 20건이라, 채점 기준을 고칠
때마다 다시 부를 수는 없다. 응답은 문서마다 바로 저장하고, 이미 받은 문서는
건너뛴다. 중간에 한도가 끝나면 다음 날 같은 명령으로 이어서 하면 된다.

실행:
    python -m scripts.eval_summary run output/eval/before.json    # Gemini 호출
    python -m scripts.eval_summary run output/eval/before.json 8  # 최대 8건만
    python -m scripts.eval_summary score output/eval/before.json  # 호출 없음
"""

import io
import json
import re
import sys
import time
from datetime import date
from pathlib import Path

CASES = Path(__file__).resolve().parent.parent / "evals" / "summary_cases.json"
KINDS = {"action_items": "할 일", "commitments": "약속"}
# 무료 한도는 분당 횟수도 제한한다.
CALL_INTERVAL_SECONDS = 13


def load_cases() -> dict:
    return json.loads(CASES.read_text(encoding="utf-8"))


def _matches(target: dict, text: str) -> bool:
    return all(re.search(group, text) for group in target["match"])


def _squash(text: str) -> str:
    return re.sub(r"[\s\"'“”.]", "", text)


def judge(doc: dict, kind: str, item: dict) -> tuple[str, dict | None]:
    """뽑은 항목 하나를 판정한다. (판정, 짝이 된 정답이나 함정)

    unknown은 정답에도 함정에도 없는 항목이다. 틀린 것으로 세지만, 단어가 달라
    못 알아본 것일 수 있어 사람이 봐야 한다.
    """
    text = item["content"]
    for answer in doc["answers"]:
        if answer["kind"] == kind and _matches(answer, text):
            return "correct", answer
    for answer in doc["answers"]:
        if _matches(answer, text):
            # 약속은 우리가 할 일이기도 하므로 할 일에 또 나와도 세지 않는다.
            # 반대로 내부 할 일을 고객사 약속이라고 하면 틀린 것이다.
            return ("ignored" if kind == "action_items" else "wrong"), answer
    evidence = _squash(item.get("evidence", ""))
    for trap in doc["traps"]:
        if _matches(trap, text) or (evidence and _squash(trap["text"]) in evidence):
            return ("wrong" if kind in trap["kinds"] else "ignored"), trap
    return "unknown", None


def score(cases: dict, outputs: dict) -> dict:
    """응답을 받은 문서만 채점한다."""
    docs = [d for d in cases["docs"] if d["id"] in outputs]
    result = {
        "docs": len(docs),
        "category": sum(outputs[d["id"]]["category"] == d["category"] for d in docs),
        "kinds": {},
        "problems": [],
    }
    for kind in KINDS:
        count = dict.fromkeys(
            ("answers", "correct", "wrong", "due_ok", "client_ok", "evidence_ok", "extracted"), 0
        )
        for doc in docs:
            found: set[str] = set()
            for item in outputs[doc["id"]][kind]:
                count["extracted"] += 1
                if kind == "commitments":
                    count["evidence_ok"] += _squash(item["evidence"]) in _squash(doc["text"])
                verdict, target = judge(doc, kind, item)
                if verdict == "correct" and target["id"] not in found:
                    found.add(target["id"])
                    count["correct"] += 1
                    if item["due_date"] == target["due_date"]:
                        count["due_ok"] += 1
                    else:
                        result["problems"].append(
                            (doc["id"], kind, "마감일 다름", item["content"],
                             f"{item['due_date'] or '없음'} (정답 {target['due_date'] or '없음'})")
                        )
                    if kind == "commitments":
                        # 서비스(resolve_client_id)처럼 이름이 똑같아야 맞은 것이다.
                        if item["client_name"] == target["client_name"]:
                            count["client_ok"] += 1
                        else:
                            result["problems"].append(
                                (doc["id"], kind, "상대 이름 다름", item["content"],
                                 f"{item['client_name'] or '없음'} (정답 {target['client_name']})")
                            )
                elif verdict in ("wrong", "unknown"):
                    count["wrong"] += 1
                    label = "잘못 뽑음" if verdict == "wrong" else "사람 확인 필요"
                    why = (target.get("reason") or "내부 할 일") if target else "정답표에 없음"
                    result["problems"].append((doc["id"], kind, label, item["content"], why))
            for answer in doc["answers"]:
                if answer["kind"] != kind:
                    continue
                count["answers"] += 1
                if answer["id"] not in found:
                    result["problems"].append(
                        (doc["id"], kind, "빠뜨림", answer["content"], answer["evidence"])
                    )
        result["kinds"][kind] = count
    return result


def _ratio(part: int, whole: int) -> str:
    return f"{part}/{whole} ({part / whole:.0%})" if whole else "-"


def print_report(result: dict) -> None:
    print(f"채점한 문서 {result['docs']}개, 분류 맞음 {_ratio(result['category'], result['docs'])}")
    for kind, c in result["kinds"].items():
        print(f"\n[{KINDS[kind]}]")
        print(f"  재현율(정답 중 찾은 것)     {_ratio(c['correct'], c['answers'])}")
        print(f"  정밀도(뽑은 것 중 맞은 것)  {_ratio(c['correct'], c['correct'] + c['wrong'])}")
        print(f"  마감일 맞음                 {_ratio(c['due_ok'], c['correct'])}")
        if kind == "commitments":
            print(f"  상대 이름 맞음              {_ratio(c['client_ok'], c['correct'])}")
            print(f"  근거가 원문 그대로          {_ratio(c['evidence_ok'], c['extracted'])}")
    print("\n[확인할 것]")
    for doc_id, kind, label, content, detail in result["problems"]:
        print(f"  {doc_id} {KINDS[kind]} | {label} | {content} | {detail}")


def _show_failures(call):
    """실패 이유를 화면에 남긴다. summarize_upload는 429가 아닌 실패를 기록 없이 넘긴다."""

    def wrapped(**kwargs):
        try:
            response = call(**kwargs)
        except Exception as exc:
            print(f"  호출 실패: {type(exc).__name__} {str(exc)[:200]}")
            raise
        try:
            json.loads(response.text)
        except (TypeError, ValueError):
            reason = response.candidates[0].finish_reason if response.candidates else None
            print(f"  응답이 JSON이 아님: finish_reason={reason}, 길이={len(response.text or '')}")
        return response

    return wrapped


def run(path: Path, max_calls: int | None = None) -> None:
    from starlette.datastructures import UploadFile

    import gemini_service

    cases = load_cases()
    base = date.fromisoformat(cases["base_date"])
    # 기준일을 고정해야 다른 날 다시 재도 정답이 같다.
    gemini_service.korean_date_context = (
        lambda: f"오늘 날짜는 {base}({'월화수목금토일'[base.weekday()]})이다."
    )
    models = gemini_service.client.models
    models.generate_content = _show_failures(models.generate_content)
    path.parent.mkdir(parents=True, exist_ok=True)
    outputs = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}

    todo = [d for d in cases["docs"] if d["id"] not in outputs][:max_calls]
    print(f"부를 횟수: {len(todo)}건")
    for index, doc in enumerate(todo):
        if index:
            time.sleep(CALL_INTERVAL_SECONDS)
        # 문서마다 한 번만 부른다. 실패했을 때의 재호출까지 허용하면 한도를
        # 예상보다 많이 쓴다.
        grants = iter([True])
        file = UploadFile(io.BytesIO(doc["text"].encode()), filename=f"{doc['id']}.txt")
        try:
            structured, _ = gemini_service.summarize_upload(
                file, gemini_service.DOCUMENT_SUMMARY_PROMPT, claim=lambda: next(grants, False)
            )
        except gemini_service.QuotaExceeded:
            print(f"{doc['id']} 실패. 이유를 보고 같은 명령으로 이어서 한다.")
            break
        outputs[doc["id"]] = structured
        path.write_text(json.dumps(outputs, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"{doc['id']} 저장")


if __name__ == "__main__":
    if len(sys.argv) not in (3, 4) or sys.argv[1] not in ("run", "score"):
        sys.exit(__doc__)
    target_path = Path(sys.argv[2])
    if sys.argv[1] == "run":
        run(target_path, int(sys.argv[3]) if len(sys.argv) == 4 else None)
    else:
        print_report(score(load_cases(), json.loads(target_path.read_text(encoding="utf-8"))))
