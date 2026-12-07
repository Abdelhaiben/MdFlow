import http.client
import importlib.util
from io import BytesIO
import json
import os
from pathlib import Path
import socket
import sys
from tempfile import TemporaryDirectory
from threading import Thread
import unittest
from unittest.mock import patch
from uuid import uuid4

APP_DIR = Path(__file__).resolve().parents[1] / "app"
with patch.object(sys, "path", [str(APP_DIR), *sys.path]):
    spec = importlib.util.spec_from_file_location("mdflow_ai_test_app", APP_DIR / "app.py")
    application = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(application)
    from ai_providers import AIError, PROVIDERS, endpoint, generate, list_models, public_ip
    from ai_studio import Guard, Studio, SYSTEM

KEY = "fixture-never-a-real-key"
MESSAGES = [{"role": "system", "content": SYSTEM}, {"role": "user", "content": "Rewrite the text."}]


class MockResponse(BytesIO):
    status = 200

    def getheader(self, name, default=""):
        return "text/event-stream" if name == "Content-Type" else default


def sse(*events):
    return MockResponse(b"".join(
        b"data: " + (event if isinstance(event, bytes) else json.dumps(event, ensure_ascii=False).encode()) + b"\r\n\r\n"
        for event in events))


def chat(*texts, usage=True):
    return sse(*({"choices": [{"delta": {"content": text, "reasoning_content": "hidden"}}]} for text in texts),
               {"choices": [{"delta": {}, "finish_reason": "stop"}]},
               {"usage": {"prompt_tokens": 8, "completion_tokens": 4, "completion_tokens_details": {"reasoning_tokens": 1}}}
               if usage else {}, b"[DONE]")


def response_for(kind):
    if kind == "openai":
        return sse({"type": "response.reasoning_text.delta", "delta": "hidden"},
                   {"type": "response.output_text.delta", "delta": "Résumé "},
                   {"type": "response.output_text.delta", "delta": "東京"},
                   {"type": "response.completed", "response": {"status": "completed", "usage": {
                       "input_tokens": 8, "output_tokens": 4, "input_tokens_details": {"cached_tokens": 2}}}})
    if kind == "anthropic":
        return sse({"type": "message_start", "message": {"usage": {"input_tokens": 6, "cache_read_input_tokens": 2}}},
                   {"type": "content_block_delta", "delta": {"type": "thinking_delta", "thinking": "hidden"}},
                   {"type": "content_block_delta", "delta": {"type": "text_delta", "text": "Résumé 東京"}},
                   {"type": "message_delta", "delta": {"stop_reason": "end_turn"}, "usage": {"output_tokens": 4}},
                   {"type": "message_stop"})
    if kind == "gemini":
        return sse({"candidates": [{"content": {"parts": [{"thought": True, "text": "hidden"}, {"text": "Résumé "}]}}]},
                   {"candidates": [{"content": {"parts": [{"text": "東京"}]}, "finishReason": "STOP"}],
                    "usageMetadata": {"promptTokenCount": 8, "candidatesTokenCount": 3, "thoughtsTokenCount": 1}})
    return chat("Résumé ", "東京")


class Adapters(unittest.TestCase):
    def call(self, kind, fixture, models=False):
        base = PROVIDERS[kind].base or "https://example.com/v1"
        profile = {"kind": kind, "base": base, "model": "acme/model:free" if kind == "openrouter" else "fixture-model",
                   "routing": "acme", "denyCollection": True}
        guard = Guard(2)
        with patch("ai_providers.LocalHTTP" if PROVIDERS[kind].local else "ai_providers.PinnedHTTPS") as transport:
            connection = transport.return_value
            connection.getresponse.return_value = fixture
            try:
                result = list_models(profile, KEY, guard) if models else list(generate(profile, KEY, guard, MESSAGES, 100))
                return result, connection.request.call_args.args, connection.request.call_args.kwargs
            finally:
                guard.close()

    def test_adapter_mappings_and_usage(self):
        for kind, provider in PROVIDERS.items():
            with self.subTest(kind=kind):
                result, (method, path, raw, headers), _ = self.call(kind, response_for(kind))
                body = json.loads(raw)
                self.assertEqual(method, "POST")
                self.assertEqual("".join(event.get("text", "") for event in result), "Résumé 東京")
                self.assertEqual(result[-1]["usage"]["input"], 8)
                self.assertEqual(result[-1]["usage"]["output"], 4)
                if kind == "anthropic":
                    self.assertEqual(headers["x-api-key"], KEY)
                    self.assertEqual(headers["anthropic-version"], "2023-06-01")
                    self.assertEqual(path, "/v1/messages")
                    self.assertEqual(body["system"], SYSTEM)
                    self.assertEqual(body["max_tokens"], 100)
                elif kind == "gemini":
                    self.assertEqual(headers["x-goog-api-key"], KEY)
                    self.assertTrue(path.endswith("/fixture-model:streamGenerateContent?alt=sse"))
                    self.assertEqual(body["generationConfig"]["maxOutputTokens"], 100)
                    self.assertEqual(body["systemInstruction"]["parts"][0]["text"], SYSTEM)
                else:
                    self.assertEqual(headers["Authorization"], "Bearer " + KEY)
                    if kind == "openai":
                        self.assertEqual(path, "/v1/responses")
                        self.assertIs(body["store"], False)
                        self.assertEqual(body["max_output_tokens"], 100)
                    else:
                        self.assertTrue(path.endswith("/chat/completions"))
                        self.assertEqual(body[provider.limit], 100)
                self.assertNotIn("tools", body)
                self.assertNotIn("models", body)
                if kind == "openrouter":
                    self.assertEqual(body["provider"], {"only": ["acme"], "allow_fallbacks": False,
                        "data_collection": "deny", "max_price": {"prompt": 0, "completion": 0, "request": 0}})

    def test_discovery_all_adapters_and_redaction(self):
        for kind in PROVIDERS:
            with self.subTest(kind=kind):
                payload = {"models": [{"name": "models/local-é", "supportedGenerationMethods": ["generateContent"]},
                                      {"name": "models/embed", "supportedGenerationMethods": ["embedContent"]}]} if kind == "gemini" else {
                           "data": [{"id": "local-é"}, {"id": KEY}]}
                result, (method, path, raw, _), __ = self.call(kind, MockResponse(json.dumps(payload).encode()), True)
                self.assertEqual(result, ["local-é"])
                self.assertEqual(method, "GET")
                self.assertTrue(path.endswith("/models"))
                self.assertIsNone(raw)
        with self.assertRaisesRegex(AIError, "manually"):
            self.call("compatible", MockResponse(b"{}"), True)

    def test_stream_safety(self):
        result, *_ = self.call("compatible", chat("Plain <thi", "nk>secret thought</th",
                              "ink>" + KEY[:11], KEY[11:] + " text", usage=False))
        self.assertEqual(result[-1], {"type": "done", "usage": {}})
        self.assertEqual("".join(event.get("text", "") for event in result), "Plain [credential removed] text")
        for response in (sse(b"{broken"), sse({"choices": [{"delta": {"content": "partial"}}]}),
                         sse({"choices": [{"delta": {"content": "truncated"}, "finish_reason": "length"}]}, b"[DONE]"),
                         sse(b"x" * (257 * 1024))):
            with self.assertRaises(AIError):
                self.call("compatible", response)

    def test_http_errors_are_redacted_and_redirects_do_not_retry(self):
        for status, message in [(301, "redirected"), (401, "API key"), (402, "quota"), (429, "rate limited")]:
            fixture = MockResponse(KEY.encode())
            fixture.status = status
            fixture.getheader = lambda *args: "12"
            with self.subTest(status=status), self.assertRaisesRegex(AIError, message) as failure:
                self.call("compatible", fixture)
            self.assertNotIn(KEY, str(failure.exception))
            self.assertEqual(failure.exception.retry, 12)

    def test_timeout_cooperatively_closes_upstream(self):
        left, right = socket.socketpair()
        with left, right:
            guard = Guard(0.02)
            guard.attach(left)
            right.settimeout(1)
            self.assertEqual(right.recv(1), b"")
            with self.assertRaisesRegex(AIError, "timed out"):
                guard.check()
            guard.close()

    def test_restricted_destinations_and_dns_validation(self):
        import ipaddress
        from ai_providers import PinnedHTTPS
        self.assertTrue(public_ip(ipaddress.ip_address("1.1.1.1")))
        for url in ("https://127.0.0.1/v1", "https://169.254.169.254/v1", "http://example.com/v1",
                    "https://name:key@example.com/v1", "https://example.com/path?secret=1", "https://example.com/a/../v1"):
            with self.subTest(url=url), self.assertRaises(AIError):
                endpoint("compatible", url)
        with self.assertRaises(AIError):
            endpoint("ollama", "http://localhost:1234/v1")
        self.assertEqual(endpoint("openai", "https://wrong.example/v1"), PROVIDERS["openai"].base)
        guard = Guard(2)
        with patch("socket.getaddrinfo", return_value=[
            (socket.AF_INET, 1, 6, "", ("1.1.1.1", 443)), (socket.AF_INET, 1, 6, "", ("127.0.0.1", 443)),
        ]), patch("socket.socket") as connect:
            with self.assertRaisesRegex(AIError, "restricted"):
                PinnedHTTPS("example.com", 443, guard).connect()
            connect.assert_not_called()
        guard.close()


class Policy(unittest.TestCase):
    def configure(self, studio, **values):
        return studio.configure("settings", {"enabled": True, "output": 256, "input": 1000,
            "budget": 1024, "track": True, **values})

    def save(self, studio, **values):
        return studio.configure("save", {"kind": "ollama", "name": "Fixture connection", "model": "fixture",
            "confirmDestination": True, "secret": KEY, **values})["profiles"][0]

    def test_explicit_consent_budget_cancellation_and_destination_revision(self):
        studio = Studio()
        profile = self.save(studio)
        data = {**profile, "request": uuid4().hex, "prompt": "Question", "history": [], "output": 256}
        with self.assertRaisesRegex(AIError, "Enable"):
            with studio.begin(data, True): pass
        self.configure(studio)
        with self.assertRaisesRegex(AIError, "confirm"):
            with studio.begin(data, True): pass
        data["approved"] = True
        with self.assertRaisesRegex(AIError, "locality"):
            with studio.begin(data, True): pass
        data["locality"] = True
        with studio.begin(data, True) as (_, key, guard, __, ___):
            self.assertEqual(key, KEY)
            with self.assertRaisesRegex(AIError, "current"):
                with studio.begin(data, True): pass
            studio.configure("cancel", data)
            with self.assertRaisesRegex(AIError, "stopped"):
                guard.check()
        with self.assertRaisesRegex(AIError, "already been stopped"):
            with studio.begin(data, True): pass
        self.assertGreater(studio.state()["reserved"], 256)
        with self.assertRaisesRegex(AIError, "estimate limit"):
            with studio.begin({**data, "request": uuid4().hex, "prompt": "x" * 6000}, True): pass
        running = {**data, "request": uuid4().hex, "prompt": "x" * 3000}
        with self.assertRaisesRegex(AIError, "estimate limit"):
            with studio.begin(running, True): pass
        with self.assertRaisesRegex(AIError, "budget"):
            with studio.begin({**running, "prompt": "x" * 1600}, True): pass
        changed = self.save(studio, id=profile["id"], base="http://127.0.0.1:54321/v1", secret="")
        self.assertEqual(changed["key"], "No API key")
        with self.assertRaisesRegex(AIError, "changed"):
            with studio.begin(data, True): pass
        self.assertNotIn(KEY, json.dumps(studio.state()))
        self.assertEqual(studio.configure("remove", changed)["profiles"], [])
        studio.close()

    @unittest.skipUnless(os.name == "nt", "Windows DPAPI is required")
    def test_dpapi_persistence_and_removal(self):
        with TemporaryDirectory() as temporary:
            file = Path(temporary) / "settings.dpapi"
            studio = Studio(file)
            profile = self.save(studio, saveKey=True)
            self.assertTrue(file.is_file())
            self.assertNotIn(KEY.encode(), file.read_bytes())
            self.assertNotIn(KEY, json.dumps(studio.state()))
            reloaded = Studio(file)
            self.assertEqual(reloaded.state()["profiles"][0]["key"], "Saved securely")
            self.assertEqual(reloaded.settings["secrets"][profile["id"]], KEY)
            reloaded.configure("remove", profile)
            self.assertEqual(Studio(file).settings["secrets"], {})

    def test_http_origin_host_token_and_content_type(self):
        server = application.ConverterServer(("127.0.0.1", 0), application.ConverterHandler)
        worker = Thread(target=server.serve_forever, daemon=True)
        worker.start()
        host = f"127.0.0.1:{server.server_port}"
        valid = {"Host": host, "Origin": f"http://{host}", "Content-Type": "application/json", "X-MdFlow-AI": server.ai.token}
        try:
            for overrides, expected in [({}, 200), ({"Origin": "null"}, 403), ({"Host": "example.com"}, 403),
                    ({"X-MdFlow-AI": "invalid"}, 403), ({"Content-Type": "text/plain"}, 415),
                    ({"Sec-Fetch-Site": "cross-site"}, 403)]:
                with self.subTest(expected=expected):
                    client = http.client.HTTPConnection("127.0.0.1", server.server_port, timeout=3)
                    try:
                        client.request("POST", "/api/ai/state", "{}", {**valid, **overrides})
                        response = client.getresponse()
                        self.assertEqual(response.status, expected)
                        self.assertNotIn(server.ai.token.encode(), response.read())
                    finally:
                        client.close()
        finally:
            server.shutdown()
            server.server_close()
            worker.join()


if __name__ == "__main__":
    unittest.main()
