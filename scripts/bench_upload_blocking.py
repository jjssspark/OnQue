"""파일 요약 중에 다른 요청이 얼마나 기다리는지 잰다.

실제 uvicorn을 띄우고 Gemini 호출만 DELAY초 걸리는 가짜로 바꾼다.
하루 20건 한도를 쓰지 않고, 예산 장부도 건드리지 않는 전용 DB에서 돌린다.

    createdb onque_bench
    python scripts/bench_upload_blocking.py 결과.json
"""

import json
import os
import socket
import statistics
import subprocess
import sys
import threading
import time
from pathlib import Path

import httpx

ROOT = Path(__file__).resolve().parent.parent
DELAY = 5.0
PROBE_INTERVAL = 0.1
ROUNDS = 3


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def serve(port: int) -> None:
    sys.path.insert(0, str(ROOT))
    import uvicorn

    import call_budget
    import gemini_service
    import main

    class FakeResponse:
        text = json.dumps(
            {"headline": "측정용", "key_points": ["측정용"], "requests": [],
             "action_items": [], "notes": "", "category": "기타", "commitments": []}
        )

    def slow_generate(**_kwargs):
        time.sleep(DELAY)
        return FakeResponse()

    gemini_service.client.models.generate_content = slow_generate
    call_budget.user_claimer = lambda: (lambda: True)
    uvicorn.run(main.app, port=port, log_level="warning")


def probe(client: httpx.Client, headers: dict, group_id: int, seconds: float) -> list[float]:
    """PROBE_INTERVAL마다 할 일 목록을 요청한다. 앞 요청이 막혀도 다음 요청은 제때
    나가야 "그 순간 들어온 사람"이 기다린 시간이 잡힌다. 그래서 스레드로 쏜다."""
    latencies: list[float] = []

    def hit() -> None:
        started = time.perf_counter()
        client.get("/todos", params={"group_id": group_id}, headers=headers).raise_for_status()
        latencies.append(time.perf_counter() - started)

    threads = []
    end = time.perf_counter() + seconds
    while time.perf_counter() < end:
        thread = threading.Thread(target=hit)
        thread.start()
        threads.append(thread)
        time.sleep(PROBE_INTERVAL)
    for thread in threads:
        thread.join()
    return latencies


def describe(latencies: list[float]) -> dict:
    ordered = sorted(latencies)
    return {
        "count": len(ordered),
        "p50_ms": round(statistics.median(ordered) * 1000, 1),
        "p95_ms": round(ordered[int(len(ordered) * 0.95)] * 1000, 1),
        "max_ms": round(ordered[-1] * 1000, 1),
        "samples_ms": [round(v * 1000, 1) for v in latencies],
    }


def upload(client: httpx.Client, headers: dict, group_id: int) -> float:
    started = time.perf_counter()
    client.post(
        "/summarize-document", params={"group_id": group_id}, headers=headers,
        files={"file": ("bench.txt", b"bench", "text/plain")},
    ).raise_for_status()
    return time.perf_counter() - started


def measure(port: int) -> dict:
    with httpx.Client(base_url=f"http://127.0.0.1:{port}", timeout=120, limits=httpx.Limits(max_connections=200)) as client:
        for _ in range(100):
            try:
                client.get("/")
                break
            except httpx.ConnectError:
                time.sleep(0.2)
        email = f"bench{time.time_ns()}@example.com"
        token = client.post(
            "/api/v1/auth/signup", json={"email": email, "password": "bench-pass-1", "name": "측정"}
        ).json()["data"]["token"]
        headers = {"Authorization": f"Bearer {token}"}
        group_id = client.post("/api/v1/groups", json={"name": "측정"}, headers=headers).json()["data"]["id"]

        probe(client, headers, group_id, 1)  # 커넥션을 미리 열어 첫 연결 시간을 뺀다
        result = {"delay_s": DELAY, "idle": describe(probe(client, headers, group_id, DELAY)), "rounds": []}
        for _ in range(ROUNDS):
            took: list[float] = []
            uploader = threading.Thread(target=lambda: took.append(upload(client, headers, group_id)))
            uploader.start()
            time.sleep(0.3)
            during = probe(client, headers, group_id, DELAY - 0.5)
            uploader.join()
            result["rounds"].append({"upload_s": round(took[0], 2), "todos": describe(during)})

        # 세 명이 동시에 올리면 차례로 기다리는지, 같이 끝나는지
        started = time.perf_counter()
        uploads = [threading.Thread(target=upload, args=(client, headers, group_id)) for _ in range(3)]
        for thread in uploads:
            thread.start()
        for thread in uploads:
            thread.join()
        result["three_uploads_s"] = round(time.perf_counter() - started, 2)
        return result


if __name__ == "__main__":
    if sys.argv[1] == "serve":
        serve(int(sys.argv[2]))
    else:
        env = {
            **os.environ,
            "DATABASE_URL": os.getenv("BENCH_DATABASE_URL", "postgresql://localhost:5432/onque_bench"),
            "GOOGLE_API_KEY": "fake", "JWT_SECRET": "bench-only-" + "x" * 32,
        }
        port = free_port()
        server = subprocess.Popen([sys.executable, __file__, "serve", str(port)], env=env, cwd=ROOT)
        try:
            measured = measure(port)
        finally:
            server.terminate()
            server.wait()
        Path(sys.argv[1]).write_text(json.dumps(measured, ensure_ascii=False, indent=2))
        print("평소", {k: v for k, v in measured["idle"].items() if k != "samples_ms"})
        for r in measured["rounds"]:
            print("요약 중", r["upload_s"], {k: v for k, v in r["todos"].items() if k != "samples_ms"})
        print("3명 동시 업로드", measured["three_uploads_s"], "초")
