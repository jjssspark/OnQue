"""방마다 약속 자동 찾기를 켜고 끄는 설정.

AI 비서(/help, /exit)와 따로 둔다. 비서를 내보내는 것과 대화를 약속 찾기에 쓰지 않는 것은
사용자에게 다른 일이다.
"""


def _signup(client, email, name):
    return client.post(
        "/api/v1/auth/signup",
        json={"email": email, "password": "password123", "name": name},
    ).json()["data"]


def _setup(client):
    admin = _signup(client, "admin@onque.dev", "관리자")
    auth = {"Authorization": f"Bearer {admin['token']}"}
    group_id = client.post("/api/v1/groups", json={"name": "A팀"}, headers=auth).json()["data"]["id"]
    room = client.post("/chat/rooms", json={"group_id": group_id, "name": "A사 방"}, headers=auth).json()
    return auth, group_id, room


def _join_group(client, group_id, admin_auth, email, name):
    member = _signup(client, email, name)
    client.post(f"/api/v1/groups/{group_id}/invitations", json={"email": email}, headers=admin_auth)
    member_auth = {"Authorization": f"Bearer {member['token']}"}
    inv_id = client.get("/api/v1/me/invitations", headers=member_auth).json()["data"][0]["id"]
    client.post(f"/api/v1/me/invitations/{inv_id}/accept", headers=member_auth)
    return member, member_auth


def test_new_room_has_commitment_scan_on(client):
    auth, group_id, room = _setup(client)

    assert room["commitment_scan"] is True
    listed = client.get("/chat/rooms", params={"group_id": group_id}, headers=auth).json()
    assert all(r["commitment_scan"] is True for r in listed)


def test_member_turns_commitment_scan_off_and_room_is_told(client):
    auth, _, room = _setup(client)

    res = client.patch(f"/chat/rooms/{room['id']}", json={"commitment_scan": False}, headers=auth)

    assert res.status_code == 200
    body = res.json()
    assert body["room"]["commitment_scan"] is False
    # 방에 있는 모두가 알아야 한다. 한 사람이 조용히 바꾸면 다른 사람은 모른다.
    assert body["bot_message"]["is_bot"] is True
    assert "관리자" in body["bot_message"]["content"]
    assert "껐" in body["bot_message"]["content"]
    messages = client.get("/chat/messages", params={"room_id": room["id"]}, headers=auth).json()
    assert messages[-1]["id"] == body["bot_message"]["id"]


def test_turning_on_again_posts_a_notice_too(client):
    auth, _, room = _setup(client)
    client.patch(f"/chat/rooms/{room['id']}", json={"commitment_scan": False}, headers=auth)

    body = client.patch(
        f"/chat/rooms/{room['id']}", json={"commitment_scan": True}, headers=auth
    ).json()

    assert body["room"]["commitment_scan"] is True
    assert "켰" in body["bot_message"]["content"]


def test_same_value_changes_nothing_and_posts_nothing(client):
    auth, _, room = _setup(client)

    body = client.patch(
        f"/chat/rooms/{room['id']}", json={"commitment_scan": True}, headers=auth
    ).json()

    assert body["room"]["commitment_scan"] is True
    assert body["bot_message"] is None
    assert client.get("/chat/messages", params={"room_id": room["id"]}, headers=auth).json() == []


def test_group_member_outside_the_room_cannot_change_it(client):
    auth, group_id, room = _setup(client)
    _, outsider_auth = _join_group(client, group_id, auth, "out@onque.dev", "방밖사람")

    res = client.patch(
        f"/chat/rooms/{room['id']}", json={"commitment_scan": False}, headers=outsider_auth
    )

    assert res.status_code == 403
    assert res.json()["error"]["code"] == "CHAT_ROOM_FORBIDDEN"


def test_commitment_scan_must_be_a_boolean(client):
    auth, _, room = _setup(client)

    res = client.patch(f"/chat/rooms/{room['id']}", json={"commitment_scan": "off"}, headers=auth)

    assert res.status_code == 422
