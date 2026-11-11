"""Offline BilibiliSource contract/security tests; never contact Bilibili."""
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from market_admin.bilibili import BilibiliSource


BVID = "BV1xx411c7mD"
CANDIDATE = {"bvid": BVID, "cid": 123}
MEDIA = "https://upos-sz-mirrorcos.bilivideo.com/upgcxcode/test.flv?token=example"


def response(payload=None, chunks=None, status=200, headers=None):
    result = Mock()
    result.status_code = status
    result.headers = headers or {}
    result.json.return_value = {"code": 0, "data": payload}
    result.iter_content.return_value = chunks if chunks is not None else [b"media"]
    return result


class BilibiliTests(unittest.TestCase):
    def setUp(self):
        self.session = Mock()
        self.source = BilibiliSource(self.session, pause=0)
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.destination = Path(self.temp.name) / "video.mp4"

    def prepare(self, segments=None, chunks=None, headers=None):
        self.session.get.side_effect = [
            response({"durl": segments if segments is not None else [{"url": MEDIA}]}),
            response(chunks=chunks, headers=headers),
        ]

    def download(self, **kwargs):
        args = dict(resolutions={(1920, 1080)}, max_bytes=1000)
        args.update(kwargs)
        return self.source.download(CANDIDATE, self.destination, "ffmpeg", "ffprobe", **args)

    @staticmethod
    def process(args, **kwargs):
        if args[0] == "ffmpeg":
            Path(args[-1]).write_bytes(b"real-mp4-fixture")
            return subprocess.CompletedProcess(args, 0, "", "")
        return subprocess.CompletedProcess(args, 0, json.dumps({
            "streams": [{"codec_type": "audio"}, {"codec_type": "video", "width": 1920, "height": 1080, "bit_rate": "1500000"}],
            "format": {"duration": "12.5", "bit_rate": "1600000"},
        }), "")

    def test_constructor_has_no_network(self):
        self.session.get.assert_not_called()
        with patch("market_admin.bilibili.requests.Session") as constructor:
            BilibiliSource()
            constructor.return_value.get.assert_not_called()

    def test_candidates_prewarms_deduplicates_and_uses_view(self):
        self.session.get.side_effect = [response(), response({
            "result": [{"bvid": BVID}, {"bvid": BVID}], "numPages": 1,
        }), response({"title": "A &amp; B", "pages": [{"cid": 123, "duration": 12,
            "dimension": {"width": 1920, "height": 1080}}]})]
        items = list(self.source.candidates(["test"], 10, 20))
        self.assertEqual(items, [dict(CANDIDATE, title="A & B", duration=12.0, width=1920, height=1080)])
        self.assertEqual(self.session.get.call_count, 3)
        self.assertEqual(self.session.get.call_args_list[0].args[0], "https://www.bilibili.com/")

    def test_candidates_scan_is_finite(self):
        self.session.get.return_value = response({"result": [{"bvid": "invalid"}]})
        self.source._prewarmed = True
        self.assertEqual(list(self.source.candidates(["x"] * 100, 1, 30)), [])
        self.assertEqual(self.session.get.call_count, 200)

    def test_zero_candidates_does_not_request(self):
        self.assertEqual(list(self.source.candidates(["x"], 1, 30, 0)), [])
        self.session.get.assert_not_called()

    def test_api_protection_stops_without_retry(self):
        denied = response()
        denied.json.return_value = {"code": -412, "message": "blocked"}
        self.session.get.return_value = denied
        self.source._prewarmed = True
        with self.assertRaisesRegex(ValueError, "-412"):
            list(self.source.candidates(["x"], 1, 20))
        self.assertEqual(self.session.get.call_count, 1)

    def test_rate_limit_pause(self):
        self.source.pause = 1
        self.session.get.return_value = response()
        with patch("market_admin.bilibili.time.monotonic", side_effect=[10, 10.2, 11]), patch(
                "market_admin.bilibili.time.sleep") as sleep:
            self.source._get("https://www.bilibili.com/")
            self.source._get("https://www.bilibili.com/")
        sleep.assert_called_once()
        self.assertAlmostEqual(sleep.call_args.args[0], 0.8)

    def test_url_validation_rejects_ssrf_and_confusion(self):
        for url in ["http://a.bilivideo.com/x", "https://127.0.0.1/x", "https://localhost/x",
                    "https://a.bilivideo.com.evil.test/x", "https://bilivideo.com/x",
                    "https://user@a.bilivideo.com/x", "https://a.bilivideo.com:8080/x",
                    "https://a.bilivideo.com/x#fragment", "https://a.bilivideo.com\\@evil.test/x",
                    "https://a.bilivideo.com/\nfoo", "https://a..bilivideo.com/x"]:
            with self.subTest(url=url), self.assertRaises(ValueError):
                self.source._media_url(url)
        self.assertEqual(self.source._media_url(MEDIA), MEDIA)

    def test_invalid_url_never_fetches_media(self):
        self.prepare(segments=[{"url": "https://127.0.0.1/private"}])
        with self.assertRaisesRegex(ValueError, "untrusted"):
            self.download()
        self.assertEqual(self.session.get.call_count, 1)

    def test_multiple_segments_rejected(self):
        self.prepare(segments=[{"url": MEDIA}, {"url": MEDIA}])
        with self.assertRaisesRegex(ValueError, "single-segment"):
            self.download()

    def test_success_remux_probe_and_units(self):
        self.prepare()
        with patch("market_admin.bilibili.subprocess.run", side_effect=self.process) as run:
            metadata = self.download(min_bitrate=1000, max_bitrate=2000)
        self.assertEqual(metadata, dict(width=1920, height=1080, duration=12.5, bitrate=1500, size=16))
        self.assertEqual(self.destination.read_bytes(), b"real-mp4-fixture")
        self.assertEqual(run.call_count, 2)
        for call in run.call_args_list:
            self.assertTrue(call.kwargs["check"])
            self.assertGreater(call.kwargs["timeout"], 0)
        command = run.call_args_list[0].args[0]
        self.assertIn("mp4", command)
        self.assertIn("file,pipe", command)
        media_kwargs = self.session.get.call_args_list[1].kwargs
        self.assertFalse(media_kwargs["allow_redirects"])
        self.assertEqual(media_kwargs["headers"]["Referer"], "https://www.bilibili.com/video/" + BVID + "/")
        self.assertEqual(list(Path(self.temp.name).iterdir()), [self.destination])

    def test_refuses_existing_destination_without_network(self):
        self.destination.write_bytes(b"do-not-delete")
        with self.assertRaises(FileExistsError):
            self.download()
        self.assertEqual(self.destination.read_bytes(), b"do-not-delete")
        self.session.get.assert_not_called()

    def test_stream_and_content_length_size_limits(self):
        for chunks, headers in [([b"x" * 1001], {}), ([b"x"], {"Content-Length": "1001"}), ([], {})]:
            with self.subTest(headers=headers):
                self.prepare(chunks=chunks, headers=headers)
                with self.assertRaises(ValueError), patch("market_admin.bilibili.subprocess.run") as run:
                    self.download()
                run.assert_not_called()
                self.assertEqual(list(Path(self.temp.name).iterdir()), [])

    def test_redirect_rejected(self):
        self.session.get.side_effect = [response({"durl": [{"url": MEDIA}]}), response(status=302)]
        with self.assertRaisesRegex(ValueError, "redirect"):
            self.download()
        self.assertEqual(self.session.get.call_count, 2)
        self.assertFalse(self.destination.exists())

    def test_probe_validation_errors_cleanup_only_own_files(self):
        unrelated = Path(self.temp.name) / "keep.txt"
        unrelated.write_text("keep", encoding="utf-8")
        for kwargs, message in [({"resolutions": {(640, 480)}}, "resolution"),
                                ({"min_bitrate": 1600}, "bitrate"),
                                ({"max_bitrate": 1400}, "bitrate")]:
            self.prepare()
            with patch("market_admin.bilibili.subprocess.run", side_effect=self.process):
                with self.assertRaisesRegex(ValueError, message):
                    self.download(**kwargs)
            self.assertEqual(list(Path(self.temp.name).iterdir()), [unrelated])

    def test_subprocess_failure_and_timeout_cleanup(self):
        for error in [subprocess.CalledProcessError(1, "ffmpeg"), subprocess.TimeoutExpired("ffmpeg", 180)]:
            self.prepare()
            with patch("market_admin.bilibili.subprocess.run", side_effect=error):
                with self.assertRaises(type(error)):
                    self.download()
            self.assertEqual(list(Path(self.temp.name).iterdir()), [])

    def test_probe_rejects_invalid_actual_duration(self):
        self.prepare()
        def run(args, **kwargs):
            result = self.process(args, **kwargs)
            if args[0] == "ffprobe":
                data = json.loads(result.stdout)
                data["format"]["duration"] = "nan"
                result.stdout = json.dumps(data)
            return result
        with patch("market_admin.bilibili.subprocess.run", side_effect=run):
            with self.assertRaisesRegex(ValueError, "duration"):
                self.download()
        self.assertEqual(list(Path(self.temp.name).iterdir()), [])

    def test_probe_unknown_video_bitrate_never_uses_container_total(self):
        def run(args, **kwargs):
            result = self.process(args, **kwargs)
            if args[0] == "ffprobe":
                data = json.loads(result.stdout)
                del data["streams"][1]["bit_rate"]
                result.stdout = json.dumps(data)
            return result
        self.prepare()
        with patch("market_admin.bilibili.subprocess.run", side_effect=run):
            result = self.download()
        self.assertIsNone(result["bitrate"])
        # Use another destination without touching the successful download.
        self.destination = Path(self.temp.name) / "filtered.mp4"
        for filters in [{"min_bitrate": 100}, {"max_bitrate": 2000}]:
            self.prepare()
            with patch("market_admin.bilibili.subprocess.run", side_effect=run):
                with self.assertRaisesRegex(ValueError, "bitrate unavailable"):
                    self.download(**filters)
            self.assertFalse(self.destination.exists())

    def test_http_rate_limit_is_not_retried(self):
        limited = response(status=429)
        limited.raise_for_status.side_effect = RuntimeError("HTTP 429")
        self.session.get.return_value = limited
        with self.assertRaisesRegex(RuntimeError, "429"):
            list(self.source.candidates(["x"], 1, 20))
        self.assertEqual(self.session.get.call_count, 1)
        limited.close.assert_called_once()

    def test_destination_race_never_overwrites(self):
        self.prepare()
        def run(args, **kwargs):
            result = self.process(args, **kwargs)
            if args[0] == "ffprobe":
                self.destination.write_bytes(b"other-process")
            return result
        with patch("market_admin.bilibili.subprocess.run", side_effect=run):
            with self.assertRaises(FileExistsError):
                self.download()
        self.assertEqual(self.destination.read_bytes(), b"other-process")
        self.assertEqual(list(Path(self.temp.name).iterdir()), [self.destination])


if __name__ == "__main__":
    unittest.main()
