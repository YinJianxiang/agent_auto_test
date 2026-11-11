import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock

from market_admin.upload_material import main


class UploadTests(unittest.TestCase):
    def invoke(self, responses=(), metadata=False, dry=False):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            video = root / "video.mp4"
            video.write_bytes(b"test-video")
            out = root / "receipt.json"
            client = Mock(base_url="https://example.invalid/")
            client._url.side_effect = lambda value: client.base_url + value
            client.session.post.side_effect = responses
            factory = Mock(return_value=client)
            args = ["--file", str(video), "--out", str(out)]
            if metadata:
                meta = root / "metadata.json"
                meta.write_text(json.dumps(dict(bookId="sample", sponsor="tester", propertiesFirst="original",
                                               secondLevelLabel="sample", suggestedChapterId="1")), encoding="utf-8")
                args += ["--metadata", str(meta)]
            if dry:
                args += ["--dry-run"]
            code = main(args, factory)
            return code, json.loads(out.read_text(encoding="utf-8")), client, factory

    @staticmethod
    def response(body, status=200):
        result = Mock(status_code=status)
        result.json.return_value = body
        return result

    def test_dry_run_never_constructs_client(self):
        code, report, _, factory = self.invoke(dry=True)
        self.assertEqual((code, report["status"]), (0, "dry-run"))
        factory.assert_not_called()

    def test_upload_and_submit_preserves_returned_metadata(self):
        uploaded = {"name": "video.mp4", "url": "sample", "width": 720}
        code, report, client, _ = self.invoke([
            self.response({"code": 200, "data": uploaded}),
            self.response({"code": 200, "data": {"okIds": "123,"}}),
        ], metadata=True)
        self.assertEqual(code, 0)
        self.assertEqual(report["status"], "submitted-not-verified")
        self.assertEqual(report["material_ids"], ["123"])
        form = client.session.post.call_args_list[1].kwargs["data"]
        self.assertEqual(json.loads(form["batchFileInfo"]), [uploaded])
        self.assertEqual(form["auditStatus"], "0")

    def test_duplicate_stops_before_submit(self):
        code, report, client, _ = self.invoke([self.response({"code": 500, "message": "视频已存在"})], metadata=True)
        self.assertEqual(code, 2)
        self.assertEqual(report["status"], "upload-failed")
        self.assertEqual(client.session.post.call_count, 1)

    def test_timeout_retains_upload_receipt_and_does_not_retry(self):
        code, report, client, _ = self.invoke([
            self.response({"code": 200, "data": {"name": "video.mp4"}}), TimeoutError()
        ], metadata=True)
        self.assertEqual(code, 2)
        self.assertEqual(report["status"], "interrupted-result-unknown")
        self.assertEqual(len(report["steps"]), 1)
        self.assertEqual(client.session.post.call_count, 2)

    def test_missing_ids_is_not_success(self):
        code, report, _, _ = self.invoke([
            self.response({"code": 200, "data": {"name": "video.mp4"}}),
            self.response({"code": 200, "data": {}}),
        ], metadata=True)
        self.assertEqual((code, report["status"]), (2, "registration-failed"))
