import json
import sys
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import icd as icd_module  # noqa: E402
from icd import IcdClient, IcdError  # noqa: E402

CALLS = []


class FakeWho(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def _json(self, code, body):
        data = json.dumps(body).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_POST(self):
        CALLS.append(("POST", self.path, dict(self.headers)))
        self.rfile.read(int(self.headers.get("Content-Length") or 0))
        if self.headers.get("Authorization") != "Basic aWQ6c2VjcmV0":  # id:secret
            return self._json(401, {"error": "invalid_client"})
        self._json(200, {"access_token": "tok", "expires_in": 3600})

    def do_GET(self):
        CALLS.append(("GET", self.path, dict(self.headers)))
        if self.headers.get("Authorization") != "Bearer tok" or self.headers.get("API-Version") != "v2":
            return self._json(401, {})
        if self.path.startswith("/icd/release/11/mms"):
            return self._json(200, {"latestRelease": "http://id.who.int/icd/release/11/2026-01/mms"})
        if self.path.startswith("/icd/release/11/2026-01/mms/search"):
            return self._json(200, {"destinationEntities": [
                {"id": "http://id.who.int/icd/release/11/2026-01/mms/1", "title": "<em class='found'>Acute</em> nasopharyngitis", "theCode": "CA07.0", "score": 0.9},
                {"id": "x", "title": "Chapter heading", "theCode": None},
            ]})
        self._json(404, {})


class IcdClientTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.srv = HTTPServer(("127.0.0.1", 0), FakeWho)
        threading.Thread(target=cls.srv.serve_forever, daemon=True).start()
        cls.url = f"http://127.0.0.1:{cls.srv.server_port}"

    @classmethod
    def tearDownClass(cls):
        cls.srv.shutdown()

    def client(self, cid="id", secret="secret"):
        class FakeCloud(IcdClient):
            cloud = True  # behave as the WHO cloud (auth on) while talking to the fake server

        c = FakeCloud("https://id.who.int", cid, secret)
        c.base = self.url
        icd_module.TOKEN_URL = self.url + "/connect/token"
        return c

    def test_search_with_token_and_release_discovery(self):
        CALLS.clear()
        c = self.client()
        res = c.search("acute nasopharyngitis")
        self.assertEqual(res, [{"code": "CA07.0", "title": "Acute nasopharyngitis", "uri": "http://id.who.int/icd/release/11/2026-01/mms/1", "score": 0.9}])
        self.assertEqual(c.describe()["release"], "2026-01")
        c.search("acute nasopharyngitis")  # cached
        c.search("something else")  # token reused
        self.assertEqual(sum(1 for m, *_ in CALLS if m == "POST"), 1)

    def test_bad_keys(self):
        c = self.client("id", "wrong")
        with self.assertRaises(IcdError) as e:
            c.search("fever")
        self.assertIn("rejected", str(e.exception))

    def test_not_configured(self):
        c = IcdClient("https://id.who.int", "", "")
        self.assertFalse(c.describe()["enabled"])
        with self.assertRaises(IcdError):
            c.search("fever")
        self.assertTrue(IcdClient("http://localhost:8382").describe()["enabled"])  # local ICD-API needs no keys


if __name__ == "__main__":
    unittest.main()
