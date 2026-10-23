import json
import unittest
from unittest.mock import patch

from market_job import trigger_standard_zhiqing_auto_delivery as standard


class StandardZhiqingDeliveryTests(unittest.TestCase):
    def test_ids_and_executor_param_use_standard_rule_format(self):
        ids = standard.parse_ids(["12,13", "13", "14"])
        self.assertEqual(ids, ["12", "13", "14"])
        self.assertEqual(json.loads(standard.build_executor_param(ids)), {"ids": "12,13,14"})
        with self.assertRaises(ValueError):
            standard.parse_ids(["personal-rule"])

    @patch.object(standard, "XxlJobClient")
    def test_only_standard_handler_is_triggered(self, client_type):
        client = client_type.return_value
        client.find_job_by_handler.return_value = {"id": 7, "executorHandler": "ttStdAutoDeliveryStartByRule"}
        client.trigger.return_value = {"ok": True, "status_code": 200, "body": {"code": 200}}
        result = standard.trigger(["12"])
        client.find_job_by_handler.assert_called_once_with("ttStdAutoDeliveryStartByRule")
        client.trigger.assert_called_once_with(7, executor_param='{"ids": "12"}')
        self.assertEqual(result["rule_table"], "ad_tt_std_auto_delivery_rule")
        self.assertEqual(result["task"], "标准智擎版自动投放任务")

    @patch.object(standard, "XxlJobClient")
    def test_dry_run_resolves_job_without_trigger(self, client_type):
        client = client_type.return_value
        client.find_job_by_handler.return_value = {"id": 7, "executorHandler": "ttStdAutoDeliveryStartByRule"}
        result = standard.trigger(["12"], dry_run=True)
        self.assertTrue(result["ok"])
        client.trigger.assert_not_called()


if __name__ == "__main__":
    unittest.main()
