"""Narrow adapter around the TAPD stdlib client borrowed from D:/Project/tapd.
No impact analysis, model calls, status synchronization or bug closing.
"""
import importlib.util
import json
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location("acceptance_tapd", ROOT / "tools/vendor/tapd/tapd_client_stdlib.py")
client = importlib.util.module_from_spec(spec)
spec.loader.exec_module(client)
client.workspace_root = lambda: ROOT
# Never repeat writes after an uncertain response.
os.environ["TAPD_HTTP_RETRIES"] = "1"

def checked(result):
    if not isinstance(result, dict) or result.get("status") != 1:
        raise RuntimeError("TAPD_OPERATION_REJECTED")
    return result.get("data")

def main():
    request = json.loads(sys.stdin.read())
    workspace = str(request["workspace_id"])
    if not workspace.isdigit():
        raise RuntimeError("TAPD_WORKSPACE_REQUIRED")
    if request["operation"] == "search":
        found = []
        for page in range(1, 51):
            opts = {"page": page, "limit": 200, "entity_type": "stories"}
            opts.update({"id": request["id"]} if request.get("id") else {"name": request["query"]})
            rows = checked(client.get_stories(workspace, opts))
            found.extend({"id": str(row["Story"]["id"]), "name": row["Story"]["name"], "workspace_id": workspace} for row in rows)
            if len(rows) < 200:
                return {"candidates": found, "complete": True}
        raise RuntimeError("TAPD_SEARCH_INCOMPLETE")
    if request["operation"] == "submit":
        payload = request["payload"]
        if str(payload["workspace_id"]) != workspace:
            raise RuntimeError("TAPD_WORKSPACE_MISMATCH")
        # The unique marker is part of the user-approved title.
        marker = request["marker"]
        matches = []
        for page in range(1, 51):
            rows = checked(client.get_bugs(workspace, {"title": marker, "page": page, "limit": 200}))
            matches.extend(row["Bug"] for row in rows if marker in row["Bug"].get("title", ""))
            if len(rows) < 200:
                break
        else:
            raise RuntimeError("TAPD_DUPLICATE_SEARCH_INCOMPLETE")
        if len(matches) > 1:
            raise RuntimeError("TAPD_DUPLICATE_REVIEW_REQUIRED")
        if matches:
            bug = matches[0]
        else:
            bug = checked(client.request("POST", "bugs", data=payload))["Bug"]
        bug_id = str(bug["id"])
        readback = checked(client.get_bugs(workspace, {"id": bug_id, "limit": 1}))
        if not readback or marker not in readback[0]["Bug"].get("title", ""):
            raise RuntimeError("TAPD_READBACK_FAILED")
        # Return a known ID even if attachment/link operations fail.
        failures = []
        for file in request.get("attachments", []):
            try:
                checked(client.upload_attachment(workspace, bug_id, "bug", file))
            except Exception:
                failures.append("attachment-failed")
        try:
            checked(client.request("POST", "relations", data={"workspace_id": workspace, "source_id": request["story_id"], "target_id": bug_id, "source_type": "story", "target_type": "bug"}))
        except Exception:
            failures.append("story-link-failed")
        return {"id": bug_id, "url": f"https://www.tapd.cn/{workspace}/bugtrace/bugs/view/{bug_id}", "failures": failures}
    raise RuntimeError("TAPD_OPERATION_UNSUPPORTED")

if __name__ == "__main__":
    try:
        print(json.dumps(main(), ensure_ascii=False))
    except Exception:
        print(json.dumps({"error": "TAPD_ACCEPTANCE_OPERATION_FAILED"}))
        sys.exit(1)
