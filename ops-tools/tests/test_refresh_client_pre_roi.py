import unittest
from unittest.mock import Mock

import requests

from market_admin.client import MarketAdminAuthError
from market_admin.refresh_client_pre_roi import refresh


class RefreshTests(unittest.TestCase):
    def setUp(self):
        self.client = Mock(base_url="https://example.invalid/market-admin/", timeout=30)

    def test_preview(self):
        self.assertEqual(refresh(self.client)["request_count"], 0)
        self.client.login.assert_not_called()
        self.client.session.get.assert_not_called()

    def test_submit(self):
        trace = "abc_CLIENTREFRESHPREROI20261216010199"
        self.client.session.get.return_value = Mock(status_code=200, text="OK,TraceId:" + trace)
        result = refresh(self.client, True)
        self.assertEqual(result["trace_id"], trace)
        self.assertEqual(result["status"], "submitted-not-verified")
        self.assertEqual(result["verification"], "NOT_VERIFIED")
        self.client.session.get.assert_called_once_with(
            "https://example.invalid/market-admin/cmd/doMethod/CLIENTREFRESHPREROI/"
            "com.dz.market.schedule.ClientPreRoiRefreshSchedule%23run",
            timeout=30, allow_redirects=False)

    def test_json_string_trace_and_invalid_wrappers(self):
        for text, accepted in [('"OK,TraceId:abc_CLIENTREFRESHPREROI20261216010199"', True),
                               ('"OK,TraceId:OTHER"', False), ('"OK,TraceId:CLIENTREFRESHPREROI', False),
                               ('{"message":"OK,TraceId:CLIENTREFRESHPREROI"}', False)]:
            with self.subTest(text=text):
                self.client.session.get = Mock(return_value=Mock(status_code=200, text=text))
                result = refresh(self.client, True)
                self.assertEqual(result['status'], 'submitted-not-verified' if accepted else 'submission-unknown')
                self.assertEqual(result['reconciliation_required'], not accepted)
                self.assertEqual(result['verification'], 'NOT_VERIFIED')
                self.client.session.get.assert_called_once()

    def test_login_failure(self):
        self.client.login.side_effect = MarketAdminAuthError("private")
        result = refresh(self.client, True)
        self.assertEqual(result["status"], "login-failed")
        self.assertNotIn("private", str(result))
        self.client.session.get.assert_not_called()

    def test_unknown_no_retry(self):
        for response in [Mock(status_code=200, text="<html>login</html>"),
                         Mock(status_code=302, text="OK"), requests.Timeout()]:
            self.client.session.get = Mock(side_effect=[response])
            result = refresh(self.client, True)
            self.assertTrue(result["reconciliation_required"])
            self.assertEqual(result["status"], "submission-unknown")
            self.client.session.get.assert_called_once()

    def test_wrong_base(self):
        self.client.base_url = "https://example.invalid/market-job/"
        with self.assertRaises(ValueError):
            refresh(self.client, True)
        self.client.login.assert_not_called()
