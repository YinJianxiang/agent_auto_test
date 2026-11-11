import os
import unittest
from unittest.mock import patch

from market_admin.client import MarketAdminClient
from market_job.xxl_client import XxlJobClient
from market_job import trigger_personal_auto_delivery as personal


class PortableClientTests(unittest.TestCase):
    def test_unconfigured_clients_do_not_fall_back_to_developer_services(self):
        with patch.dict(os.environ, {}, clear=True):
            with self.assertRaisesRegex(ValueError, 'MARKET_ADMIN_BASE_URL'):
                MarketAdminClient()
            with self.assertRaisesRegex(ValueError, 'XXL_JOB_ADMIN_BASE_URL'):
                XxlJobClient()

    def test_explicit_addresses_are_used(self):
        self.assertEqual(MarketAdminClient(base_url='https://example.test/admin').base_url,
                         'https://example.test/admin/')
        self.assertEqual(XxlJobClient(base_url='https://example.test/jobs').base_url,
                         'https://example.test/jobs/')

    def test_personal_job_without_configuration_never_triggers(self):
        with patch.dict(os.environ, {}, clear=True), patch.object(personal.requests, 'get') as request:
            with self.assertRaises(SystemExit) as failure:
                personal.main(['--ids', '1'])
            self.assertEqual(failure.exception.code, 2)
            request.assert_not_called()
