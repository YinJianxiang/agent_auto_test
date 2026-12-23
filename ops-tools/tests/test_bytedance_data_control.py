import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

import requests

from market_job import trigger_bytedance_data_control as tool


class ByteDanceControlTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.out = Path(self.temp.name) / "receipt.json"

    def test_ids_are_positive_java_integers_not_empty_or_injected(self):
        for values in ([], [""], ["0"], ["-1"], ["all"], ["1,,2"], ["1_2"],
                       ["1/other"], ["１２"], ["2147483648"]):
            with self.subTest(values=values), self.assertRaises(ValueError):
                tool.parse_ids(values)
        self.assertEqual(tool.parse_ids(["001,2", "2，3"]), ["1", "2", "3"])

    def test_url_keeps_ids_in_one_reflection_argument(self):
        for base in ("https://example.test", "https://example.test/market-job/"):
            self.assertEqual(tool.build_url(base, ["1", "2"]),
                             f"https://example.test/market-job/api/doJob/DATACONTROL/{tool.SERVICE}:1_2")
        for base in ("", "ftp://example.test", "https://u:p@example.test", "https://example.test/?token=x",
                     "https://example.test/#x", "https://example.test/market-admin", "https://example.test:bad"):
            with self.subTest(base=base), self.assertRaises(ValueError):
                tool.build_url(base, ["1"])

    @patch.object(tool.requests, "get")
    def test_dry_run_is_entirely_offline(self, get):
        r = tool.submit(["1"], "https://example.test", self.out, dry_run=True)
        self.assertEqual(r["status"], "dry-run")
        self.assertEqual(r["request_count"], 0)
        self.assertEqual(json.loads(self.out.read_text(encoding="utf-8"))["verification"], "NOT_VERIFIED")
        get.assert_not_called()

    @patch.object(tool.requests, "get")
    def test_existing_receipt_prevents_request(self, get):
        self.out.write_text("existing", encoding="utf-8")
        with self.assertRaises(FileExistsError):
            tool.submit(["1"], "https://example.test", self.out)
        get.assert_not_called()
        self.assertEqual(self.out.read_text(), "existing")

    @patch.object(tool.requests, "get")
    def test_acknowledgement_is_not_business_success_and_intent_precedes_dispatch(self, get):
        def respond(*args, **kwargs):
            intent = json.loads(self.out.read_text(encoding="utf-8"))
            self.assertEqual(intent["status"], "dispatching")
            return Mock(status_code=200, text="OK", content=b"OK")
        get.side_effect = respond
        r = tool.submit(["1", "2"], "https://example.test", self.out)
        self.assertEqual(r["status"], "submitted-not-verified")
        self.assertEqual(r["verification"], "NOT_VERIFIED")
        get.assert_called_once_with(tool.build_url("https://example.test", ["1", "2"]),
                                    timeout=60, allow_redirects=False)

    @patch.object(tool.requests, "get")
    def test_unknown_responses_and_transport_errors_are_not_retried(self, get):
        responses = [Mock(status_code=302, text="login", content=b"login"),
                     Mock(status_code=500, text="OK", content=b"OK"),
                     Mock(status_code=200, text="not OK", content=b"not OK"),
                     requests.Timeout("sensitive transport detail"), requests.ConnectionError("secret")]
        for i, response in enumerate(responses):
            with self.subTest(response=i):
                get.reset_mock()
                get.side_effect = response if isinstance(response, Exception) else None
                get.return_value = response
                receipt = self.out.with_name(f"unknown-{i}.json")
                r = tool.submit(["1"], "https://example.test", receipt)
                self.assertEqual(r["status"], "submission-unknown")
                self.assertTrue(r["reconciliation_required"])
                self.assertFalse(r["ok"])
                get.assert_called_once()
                self.assertNotIn("sensitive transport detail", receipt.read_text(encoding="utf-8"))

    @patch.object(tool.requests, "get")
    def test_interrupt_leaves_reconciliation_receipt(self, get):
        get.side_effect = KeyboardInterrupt
        with self.assertRaises(KeyboardInterrupt):
            tool.submit(["1"], "https://example.test", self.out)
        self.assertTrue(json.loads(self.out.read_text(encoding="utf-8"))["reconciliation_required"])


if __name__ == "__main__":
    unittest.main()
