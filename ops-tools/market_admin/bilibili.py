"""Independent, unauthenticated Bilibili discovery and bounded MP4 downloads.

No requests are made on construction. API/protection errors are surfaced, never
retried or worked around. Durations are seconds and bitrates are decimal kbps.
Only ordinary single-segment ``durl`` media is supported (not DASH or playlists).
"""
from __future__ import annotations

import html
import json
import math
import os
from pathlib import Path
import re
import subprocess
import tempfile
import time
from urllib.parse import urlsplit

import requests


class BilibiliSource:
    """Search public videos and download/remux them without overwriting files."""

    MAX_KEYWORDS = 20
    MAX_PAGES = 10
    REQUEST_TIMEOUT = (10, 45)
    PROCESS_TIMEOUT = 180
    _BVID = re.compile(r"BV[0-9A-Za-z]{10}\Z")

    def __init__(self, session=None, pause=1.0):
        if not math.isfinite(float(pause)) or pause < 0:
            raise ValueError("pause must be finite and nonnegative")
        self.session = session if session is not None else requests.Session()
        self.pause = float(pause)
        self._last_request = None
        self._prewarmed = False

    def _get(self, url, **kwargs):
        if self._last_request is not None:
            remaining = self.pause - (time.monotonic() - self._last_request)
            if remaining > 0:
                time.sleep(remaining)
        self._last_request = time.monotonic()
        headers = {
            "User-Agent": "Mozilla/5.0 (compatible; BilibiliSource/1.0)",
            "Referer": "https://www.bilibili.com/",
        }
        headers.update(kwargs.pop("headers", {}))
        response = self.session.get(
            url, headers=headers, timeout=self.REQUEST_TIMEOUT,
            allow_redirects=False, **kwargs,
        )
        try:
            response.raise_for_status()
            if not 200 <= response.status_code < 300:
                raise ValueError("Bilibili redirect or non-success response refused")
        except Exception:
            response.close()
            raise
        return response

    def _api(self, endpoint, **params):
        response = self._get("https://api.bilibili.com/x/" + endpoint, params=params)
        try:
            payload = response.json()
        finally:
            response.close()
        if not isinstance(payload, dict) or payload.get("code") != 0:
            raise ValueError("Bilibili API rejected request: %s" % (
                payload.get("code") if isinstance(payload, dict) else "invalid JSON"))
        data = payload.get("data")
        if not isinstance(data, dict):
            raise ValueError("Bilibili API returned invalid data")
        return data

    @staticmethod
    def _number(value, name, positive=False):
        try:
            result = float(value)
        except (TypeError, ValueError, OverflowError) as exc:
            raise ValueError("invalid " + name) from exc
        if not math.isfinite(result) or result < 0 or (positive and result == 0):
            raise ValueError("invalid " + name)
        return result

    @classmethod
    def _integer(cls, value, name):
        result = cls._number(value, name, positive=True)
        if not result.is_integer():
            raise ValueError("invalid " + name)
        return int(result)

    def candidates(self, keywords, min_duration, max_duration, max_candidates=50):
        """Yield unique video dictionaries; scan at most 20 keywords x 10 pages.

        Limits are inclusive. Each candidate describes the first page/cid of a
        video; dimensions and duration come from view, not search HTML. API
        protection, HTTP 429 and other failures stop iteration without retries.
        """
        minimum = self._number(min_duration, "minimum duration")
        maximum = self._number(max_duration, "maximum duration", positive=True)
        if maximum < minimum:
            raise ValueError("maximum duration is below minimum")
        if isinstance(max_candidates, bool) or not isinstance(max_candidates, int) or max_candidates < 0:
            raise ValueError("max_candidates must be a nonnegative integer")
        if max_candidates == 0:
            return
        if isinstance(keywords, str):
            keywords = [keywords]
        if not self._prewarmed:
            response = self._get("https://www.bilibili.com/")
            response.close()
            self._prewarmed = True
        seen = set()
        yielded = 0
        for index, keyword in enumerate(keywords):
            if index >= self.MAX_KEYWORDS:
                break
            if not isinstance(keyword, str) or not keyword.strip():
                continue
            for page in range(1, self.MAX_PAGES + 1):
                search = self._api("web-interface/search/type", search_type="video",
                                   keyword=keyword.strip(), page=page, page_size=20)
                items = search.get("result", [])
                if not isinstance(items, list):
                    raise ValueError("invalid Bilibili search results")
                if not items:
                    break
                for item in items:
                    bvid = item.get("bvid") if isinstance(item, dict) else None
                    if not isinstance(bvid, str) or not self._BVID.fullmatch(bvid) or bvid in seen:
                        continue
                    seen.add(bvid)
                    view = self._api("web-interface/view", bvid=bvid)
                    pages = view.get("pages")
                    if not isinstance(pages, list) or not pages or not isinstance(pages[0], dict):
                        continue
                    first = pages[0]
                    dimension = first.get("dimension") or view.get("dimension") or {}
                    try:
                        duration = self._number(first.get("duration"), "duration", positive=True)
                        cid = self._integer(first.get("cid"), "cid")
                        width = self._integer(dimension.get("width"), "width")
                        height = self._integer(dimension.get("height"), "height")
                    except (ValueError, AttributeError):
                        continue
                    if not minimum <= duration <= maximum:
                        continue
                    title = html.unescape(re.sub(r"<[^>]*>", "", str(view.get("title", ""))))
                    yield dict(bvid=bvid, title=title, duration=duration,
                               width=width, height=height, cid=cid)
                    yielded += 1
                    if yielded >= max_candidates:
                        return
                total_pages = search.get("numPages")
                if isinstance(total_pages, int) and page >= total_pages:
                    break

    @staticmethod
    def _media_url(url):
        """No userinfo, ports, IP literals, lookalike suffixes or redirects."""
        if not isinstance(url, str) or not url or any(ord(c) <= 32 or ord(c) == 127 for c in url):
            raise ValueError("untrusted Bilibili media URL")
        try:
            parsed = urlsplit(url)
            host = parsed.hostname or ""
            valid = (parsed.scheme == "https" and parsed.username is None
                     and parsed.password is None and parsed.port in (None, 443)
                     and not parsed.fragment and "\\" not in url
                     and re.fullmatch(r"[a-zA-Z0-9.-]+", host)
                     and any(host.endswith("." + suffix) for suffix in
                             ("bilivideo.com", "bilivideo.cn"))
                     and all(re.fullmatch(r"[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?", label)
                             for label in host.split(".")))
        except ValueError as exc:
            raise ValueError("untrusted Bilibili media URL") from exc
        if not valid:
            raise ValueError("untrusted Bilibili media URL")
        return url

    def _probe(self, path, ffprobe, resolutions, min_bitrate, max_bitrate, max_bytes):
        process = subprocess.run(
            [str(ffprobe), "-v", "error", "-show_streams", "-show_format", "-of", "json", str(path)],
            capture_output=True, text=True, check=True, timeout=self.PROCESS_TIMEOUT,
        )
        try:
            probe = json.loads(process.stdout)
            video = next(stream for stream in probe["streams"] if stream.get("codec_type") == "video")
            width = self._integer(video.get("width"), "width")
            height = self._integer(video.get("height"), "height")
            duration = self._number(probe["format"].get("duration"), "duration", positive=True)
            size = path.stat().st_size
            # Container bit_rate includes audio and overhead, so it must not be
            # mistaken for the video stream's bitrate when applying filters.
            stream_bitrate = video.get("bit_rate")
            bitrate = (self._number(stream_bitrate, "video bitrate", positive=True) / 1000
                       if stream_bitrate not in (None, "N/A") else None)
        except (KeyError, TypeError, StopIteration, json.JSONDecodeError) as exc:
            raise ValueError("ffprobe did not return valid video metadata") from exc
        if not size or size > max_bytes:
            raise ValueError("remuxed video exceeds size limit or is empty")
        if (width, height) not in resolutions:
            raise ValueError("video resolution is not allowed")
        if bitrate is None and (min_bitrate or max_bitrate):
            raise ValueError("video stream bitrate unavailable for requested bitrate filter")
        if bitrate is not None and (bitrate < min_bitrate or (max_bitrate and bitrate > max_bitrate)):
            raise ValueError("video bitrate is outside allowed range (kbps)")
        return dict(width=width, height=height, duration=duration, bitrate=bitrate, size=size)

    def download(self, candidate, destination: Path, ffmpeg: str, ffprobe: str,
                 resolutions: set[tuple[int, int]], min_bitrate: int = 0,
                 max_bitrate: int = 0, max_bytes: int = 524288000):
        """Stream one trusted durl, remux to MP4, validate and publish no-clobber.

        Requires an existing destination parent directory. All temporary files
        belong to a private temporary directory there. An existing destination
        (including a dangling symlink) is refused and is never deleted. Measured
        duration is returned for the caller's own duration-range policy. Bitrate
        is the video stream's kbps, never the container total; if unavailable,
        bitrate is None and any nonzero bitrate filter causes rejection.
        """
        destination = Path(destination)
        if os.path.lexists(destination):
            raise FileExistsError("destination already exists: %s" % destination)
        if not destination.parent.is_dir():
            raise ValueError("destination parent directory must exist")
        minimum = self._number(min_bitrate, "minimum bitrate")
        maximum = self._number(max_bitrate, "maximum bitrate")
        if maximum and maximum < minimum:
            raise ValueError("maximum bitrate is below minimum")
        limit = self._integer(max_bytes, "max_bytes")
        if not resolutions or any(not isinstance(pair, tuple) or len(pair) != 2
                                  or any(not isinstance(n, int) or isinstance(n, bool) or n <= 0 for n in pair)
                                  for pair in resolutions):
            raise ValueError("resolutions must contain positive (width, height) pairs")
        bvid = candidate.get("bvid")
        if not isinstance(bvid, str) or not self._BVID.fullmatch(bvid):
            raise ValueError("invalid candidate BVID")
        cid = self._integer(candidate.get("cid"), "cid")
        play = self._api("player/playurl", bvid=bvid, cid=cid, qn=80, fnval=0, fnver=0, fourk=0)
        segments = play.get("durl")
        if not isinstance(segments, list) or len(segments) != 1 or not isinstance(segments[0], dict):
            raise ValueError("only single-segment durl media is supported")
        media_url = self._media_url(segments[0].get("url"))
        declared_size = segments[0].get("size")
        if declared_size is not None and self._number(declared_size, "declared size") > limit:
            raise ValueError("declared video size exceeds limit")
        with tempfile.TemporaryDirectory(prefix=".bilibili-", dir=destination.parent) as temporary:
            raw = Path(temporary) / "source.bin"
            output = Path(temporary) / "remux.mp4"
            response = self._get(media_url, stream=True, headers={
                "Referer": "https://www.bilibili.com/video/" + bvid + "/"})
            try:
                length = response.headers.get("Content-Length")
                if length is not None and self._number(length, "content length") > limit:
                    raise ValueError("video Content-Length exceeds limit")
                downloaded = 0
                with raw.open("xb") as handle:
                    for chunk in response.iter_content(chunk_size=65536):
                        if not chunk:
                            continue
                        downloaded += len(chunk)
                        if downloaded > limit:
                            raise ValueError("video stream exceeds size limit")
                        handle.write(chunk)
                if not downloaded:
                    raise ValueError("empty video stream")
            finally:
                response.close()
            subprocess.run(
                [str(ffmpeg), "-nostdin", "-v", "error", "-protocol_whitelist", "file,pipe",
                 "-i", str(raw), "-map", "0:v:0", "-map", "0:a?", "-c", "copy",
                 "-f", "mp4", "-n", str(output)],
                capture_output=True, text=True, check=True, timeout=self.PROCESS_TIMEOUT,
            )
            result = self._probe(output, ffprobe, resolutions, minimum, maximum, limit)
            # link is atomic and fails if the destination appeared during download;
            # unlike replace/rename it never overwrites an unrelated existing file.
            os.link(output, destination)
            return result
