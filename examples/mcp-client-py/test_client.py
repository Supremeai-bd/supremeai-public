"""Offline checks for the MCP client's session initialization."""

import unittest
from unittest.mock import patch

import client


class InitializationTests(unittest.TestCase):
    def test_initialization_completes_handshake_with_session(self):
        transport = client.McpHttpClient("https://example.invalid")
        response = b'{"jsonrpc":"2.0","id":1,"result":{}}'
        with patch.object(client, "_request", side_effect=[
            (200, {"Mcp-Session-Id": "session-1"}, response),
            (202, {}, b""),
        ]) as request:
            transport.initialize()
        self.assertEqual(transport.session_id, "session-1")
        self.assertEqual(request.call_args.kwargs["headers"], {"Mcp-Session-Id": "session-1"})
        self.assertEqual(request.call_args.kwargs["body"]["method"], "notifications/initialized")

    def test_failed_handshake_does_not_leave_a_usable_session(self):
        transport = client.McpHttpClient("https://example.invalid")
        response = b'{"jsonrpc":"2.0","id":1,"result":{}}'
        with patch.object(client, "_request", side_effect=[
            (200, {"Mcp-Session-Id": "session-1"}, response),
            client.TowerForbidden("forbidden", status_code=403),
        ]):
            with self.assertRaises(client.TowerForbidden):
                transport.initialize()
        self.assertIsNone(transport.session_id)
        with self.assertRaises(client.TowerSessionLost):
            transport.list_tools()


if __name__ == "__main__":
    unittest.main()
