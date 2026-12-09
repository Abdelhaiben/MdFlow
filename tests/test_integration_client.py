import importlib.util
from io import BytesIO
import json
from pathlib import Path
import queue
import struct
import sys
import threading
import unittest


PATH = Path(__file__).resolve().parents[1] / "app" / "integration_client.py"
SPEC = importlib.util.spec_from_file_location("phase5_client", PATH)
integration = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(integration)


class Stdio:
    def __init__(self):
        self.messages = queue.Queue()

    def readline(self, limit):
        return self.messages.get(timeout=5)

    def write(self, data):
        self.messages.put(data)

    def flush(self):
        pass


class MockBroker:
    def __init__(self):
        self.calls = []

    def call(self, op, args=None, request_id=None):
        self.calls.append((op, args, request_id))
        if op == "status":
            return {"v": 1, "status": "completed", "permissions": ["read_document", "export_document"]}
        if op == "export_document":
            return {"v": 1, "status": "pending", "id": "11111111-0000-0000-0000-000000000000"}
        if op == "operation_status":
            return {"v": 1, "status": "completed", "artifact": {"name": "report.pdf", "mediaType": "application/pdf",
                                                              "base64": "privateArtifactBytes"}}
        return {"v": 1, "status": "completed"}


class IntegrationClientTests(unittest.TestCase):
    def test_binary_pipe_framing_limits_and_roundtrip(self):
        stream = BytesIO()
        expected = {"v": 1, "status": "completed", "text": "測試"}
        integration.frame(stream, expected)
        data = stream.getvalue()
        self.assertEqual(struct.unpack("<I", data[:4])[0], len(data[4:]))
        stream.seek(0)
        self.assertEqual(integration.read_frame(stream), expected)
        with self.assertRaises(ValueError):
            integration.read_frame(BytesIO(struct.pack("<I", integration.LIMIT + 1)))
        with self.assertRaises(EOFError):
            integration.read_frame(BytesIO(struct.pack("<I", 1024) + b"{"))
        with self.assertRaises(ValueError):
            integration.frame(BytesIO(), {"text": " " * integration.LIMIT})

    def test_mcp_versions_scoped_listing_pending_and_graceful_disconnect(self):
        broker = MockBroker()
        incoming, outgoing = Stdio(), Stdio()
        server = threading.Thread(target=integration.mcp, args=(broker, incoming, outgoing), daemon=True)
        server.start()
        serial = 0

        def rpc(method, params=None):
            nonlocal serial
            serial += 1
            incoming.messages.put(integration.encode({"jsonrpc": "2.0", "id": serial, "method": method,
                                                       "params": params or {}}) + b"\n")
            answer = json.loads(outgoing.messages.get(timeout=3))
            self.assertEqual(answer["id"], serial)
            return answer

        try:
            metadata = {"io.modelcontextprotocol/protocolVersion": integration.CURRENT,
                        "io.modelcontextprotocol/clientCapabilities": {}}
            discovery = rpc("server/discover", {"_meta": metadata})["result"]
            self.assertEqual(discovery["supportedVersions"], [integration.CURRENT])
            self.assertEqual(discovery["resultType"], "complete")
            self.assertEqual((discovery["ttlMs"], discovery["cacheScope"]), (0, "private"))
            bad = {**metadata, "io.modelcontextprotocol/protocolVersion": "2099-01-01"}
            self.assertEqual(rpc("ping", {"_meta": bad})["error"]["code"], -32022)
            tools = rpc("tools/list", {"_meta": metadata})["result"]
            self.assertEqual(tools["resultType"], "complete")
            self.assertEqual((tools["ttlMs"], tools["cacheScope"]), (0, "private"))
            self.assertIn("mdflow_read_document", {tool["name"] for tool in tools["tools"]})
            self.assertNotIn("mdflow_compile_latex", {tool["name"] for tool in tools["tools"]})
            self.assertIn("error", rpc("tools/list"))
            self.assertEqual(rpc("initialize", {"protocolVersion": "2024-11-05"})["result"]["protocolVersion"], "2024-11-05")
            result = rpc("tools/call", {"name": "mdflow_export_document", "arguments": {
                "id": "00000000-0000-0000-0000-000000000000", "revision": 1, "format": "pdf"}})["result"]
            self.assertFalse(result["isError"])
            receipt = json.loads(result["content"][0]["text"])
            self.assertEqual(receipt["status"], "pending")
            args = {"name": "mdflow_operation_status", "arguments": {"id": "22222222-0000-0000-0000-000000000000"}}
            answer = rpc("tools/call", args)["result"]["content"][0]["text"]
            self.assertNotIn("privateArtifactBytes", answer)
            self.assertIn("CLI", answer)
        finally:
            incoming.messages.put(b"")
            server.join(timeout=4)
        self.assertFalse(server.is_alive())
        self.assertIn(("cancel_operation", {"id": receipt["id"]}, None), broker.calls)


if __name__ == "__main__":
    unittest.main()
