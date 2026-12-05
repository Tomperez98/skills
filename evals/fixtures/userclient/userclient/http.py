"""The transport seam. Production passes an object that talks to the users service.

A transport has `get(path, *, timeout=None)` and `post(path, body, *, timeout=None)`.
Each returns a Response, or raises:
- ConnectionError when the connection fails or resets,
- TimeoutError when `timeout` seconds pass with no response,
- HttpError for a non-2xx status.
"""

from dataclasses import dataclass, field
from typing import Any, Dict


class HttpError(Exception):
    def __init__(self, status: int, body: str = "") -> None:
        super().__init__(f"HTTP {status}: {body}")
        self.status = status
        self.body = body


@dataclass
class Response:
    status: int
    payload: Dict[str, Any] = field(default_factory=dict)

    def json(self) -> Dict[str, Any]:
        return self.payload
