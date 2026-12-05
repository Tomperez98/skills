from typing import Any, Dict


class UserClient:
    """Client for the users service. `transport` is described in userclient/http.py."""

    def __init__(self, transport: Any) -> None:
        self._transport = transport

    def fetch_user(self, user_id: str) -> Dict[str, Any]:
        return self._transport.get(f"/users/{user_id}").json()

    def create_user(self, name: str) -> Dict[str, Any]:
        return self._transport.post("/users", {"name": name}).json()
