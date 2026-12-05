import unittest

from userclient import Response, UserClient


class FakeTransport:
    def __init__(self, responses):
        self.responses = list(responses)
        self.calls = []

    def get(self, path, *, timeout=None):
        self.calls.append(("GET", path, timeout))
        return self.responses.pop(0)

    def post(self, path, body, *, timeout=None):
        self.calls.append(("POST", path, timeout))
        return self.responses.pop(0)


class FetchUserTest(unittest.TestCase):
    def test_returns_the_user(self):
        transport = FakeTransport([Response(200, {"id": "u1", "name": "Ada"})])
        self.assertEqual(UserClient(transport).fetch_user("u1"), {"id": "u1", "name": "Ada"})


if __name__ == "__main__":
    unittest.main()
