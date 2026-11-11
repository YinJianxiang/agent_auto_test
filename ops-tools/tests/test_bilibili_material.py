import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

from market_admin.bilibili_material import main


class PipelineTests(unittest.TestCase):
    def invoke(self, extra=(), statuses=(), candidates=3):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            out = root / "receipt.json"
            source = Mock()
            source.candidates.return_value = [dict(bvid=f"BV{i}", title="test") for i in range(candidates)]

            def download(candidate, path, *args):
                path.write_bytes(b"video")
                return {"duration": 40, "width": 720, "height": 1280, "bitrate": 600}

            source.download.side_effect = download
            factory = Mock(return_value=source)
            iterator = iter(statuses)

            def upload(argv):
                status = next(iterator, "uploaded-not-registered")
                receipt = {"status": status, "material_ids": [], "steps": []}
                if status == "upload-failed":
                    receipt["steps"] = [{"body": {"message": "视频已存在"}}]
                Path(argv[argv.index("--out") + 1]).write_text(json.dumps(receipt), encoding="utf-8")
                return 0 if status == "uploaded-not-registered" else 2

            uploader = Mock(side_effect=upload)
            with patch("market_admin.bilibili_material.shutil.which", return_value="tool"):
                result = main(["--keyword", "test", "--out", str(out), *extra], factory, uploader)
            return result, json.loads(out.read_text(encoding="utf-8")), factory, uploader

    def test_dry_run_has_no_network_or_client(self):
        code, report, factory, uploader = self.invoke(["--dry-run"])
        self.assertEqual((code, report["status"]), (0, "dry-run"))
        factory.assert_not_called()
        uploader.assert_not_called()

    def test_download_only(self):
        code, report, _, uploader = self.invoke(["--download-only"])
        self.assertEqual(code, 0)
        self.assertEqual(report["completed"], 1)
        self.assertEqual(report["items"][0]["status"], "downloaded")
        self.assertTrue(report["items"][0]["sha256"])
        uploader.assert_not_called()

    def test_upload_reuses_existing_entry(self):
        code, report, _, uploader = self.invoke()
        self.assertEqual(code, 0)
        self.assertEqual(report["items"][0]["status"], "uploaded-not-registered")
        self.assertEqual(uploader.call_count, 1)

    def test_duplicate_replaced_by_new_candidate(self):
        code, report, _, uploader = self.invoke(statuses=["upload-failed", "uploaded-not-registered"])
        self.assertEqual((code, report["completed"]), (0, 1))
        self.assertEqual(uploader.call_count, 2)

    def test_unknown_result_stops_without_retry(self):
        code, report, _, uploader = self.invoke(statuses=["interrupted-result-unknown"])
        self.assertEqual((code, report["status"]), (2, "stopped-upload-failure"))
        self.assertEqual(uploader.call_count, 1)

    def test_registration_failure_stops(self):
        code, report, _, uploader = self.invoke(statuses=["registration-failed"])
        self.assertEqual(code, 2)
        self.assertEqual(uploader.call_count, 1)

    def test_insufficient_candidates_is_partial(self):
        code, report, _, _ = self.invoke(["--count", "4"])
        self.assertEqual((code, report["status"], report["completed"]), (2, "partial", 3))

    def test_invalid_input_and_existing_receipt_do_not_construct_source(self):
        with tempfile.TemporaryDirectory() as directory:
            out = Path(directory) / "receipt.json"
            out.write_text("original", encoding="utf-8")
            factory = Mock()
            with self.assertRaises(SystemExit):
                main(["--keyword", "test", "--out", str(out), "--dry-run"], factory)
            self.assertEqual(out.read_text(), "original")
            factory.assert_not_called()

    def test_download_failure_does_not_upload(self):
        with tempfile.TemporaryDirectory() as directory:
            out = Path(directory) / "out.json"
            source = Mock()
            source.candidates.return_value = [{"bvid": "BVtest"}]
            source.download.side_effect = ValueError("bad media")
            uploader = Mock()
            with patch("market_admin.bilibili_material.shutil.which", return_value="tool"):
                code = main(["--keyword", "test", "--out", str(out)], Mock(return_value=source), uploader)
            self.assertEqual(code, 2)
            uploader.assert_not_called()
            self.assertEqual(json.loads(out.read_text())["items"][0]["status"], "download-failed")

    def test_upload_exception_preserves_unknown_state(self):
        with tempfile.TemporaryDirectory() as directory:
            out = Path(directory) / "out.json"
            source = Mock()
            source.candidates.return_value = [{"bvid": "BVtest"}]

            def download(candidate, path, *args):
                path.write_bytes(b"video")
                return {"duration": 40}

            source.download.side_effect = download
            uploader = Mock(side_effect=TimeoutError())
            with patch("market_admin.bilibili_material.shutil.which", return_value="tool"):
                code = main(["--keyword", "test", "--out", str(out)], Mock(return_value=source), uploader)
            report = json.loads(out.read_text())
            self.assertEqual((code, report["status"]), (2, "interrupted-result-unknown"))
            self.assertEqual(report["items"][0]["status"], "upload-result-unknown")
            self.assertEqual(uploader.call_count, 1)

    def test_metadata_is_forwarded_to_existing_uploader(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            out = root / "out.json"
            meta = root / "meta.json"
            meta.write_text(json.dumps(dict(bookId="book", sponsor="person", propertiesFirst="original",
                                            secondLevelLabel="label", suggestedChapterId="1")))
            source = Mock()
            source.candidates.return_value = [{"bvid": "BVtest"}]

            def download(candidate, path, *args):
                path.write_bytes(b"video")
                return {"duration": 40}

            def upload(argv):
                self.assertEqual(argv[argv.index("--metadata") + 1], str(meta))
                Path(argv[argv.index("--out") + 1]).write_text(json.dumps({
                    "status": "submitted-not-verified", "material_ids": ["123"]}))
                return 0

            source.download.side_effect = download
            with patch("market_admin.bilibili_material.shutil.which", return_value="tool"):
                code = main(["--keyword", "test", "--out", str(out), "--metadata", str(meta)],
                            Mock(return_value=source), upload)
            self.assertEqual(code, 0)
            self.assertEqual(json.loads(out.read_text())["items"][0]["material_ids"], ["123"])

    def test_invalid_metadata_fails_before_network(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            metadata = root / "metadata.json"
            metadata.write_text('{"bookId": "x"}')
            factory = Mock()
            with self.assertRaises(SystemExit):
                main(["--keyword", "test", "--out", str(root / "out.json"),
                      "--metadata", str(metadata), "--dry-run"], factory)
            factory.assert_not_called()


if __name__ == "__main__":
    unittest.main()
