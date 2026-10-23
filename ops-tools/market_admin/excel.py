from __future__ import annotations

import zipfile
import xml.etree.ElementTree as ET
from pathlib import Path


NS = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}


def _shared_strings(zf: zipfile.ZipFile) -> list[str]:
    if "xl/sharedStrings.xml" not in zf.namelist():
        return []
    root = ET.fromstring(zf.read("xl/sharedStrings.xml"))
    values: list[str] = []
    for si in root.findall("m:si", NS):
        values.append("".join(t.text or "" for t in si.findall(".//m:t", NS)))
    return values


def _cell_value(cell: ET.Element, shared: list[str]) -> str:
    value_node = cell.find("m:v", NS)
    if value_node is None or value_node.text is None:
        return ""
    raw = value_node.text
    if cell.get("t") == "s" and raw.isdigit():
        idx = int(raw)
        if 0 <= idx < len(shared):
            return shared[idx]
    return raw


def read_account_ids(excel_path: str | Path, account_header: str = "账户ID") -> list[str]:
    """读取投放账户模板中的账号 ID（默认取表头为「账户ID」的列）。"""
    path = Path(excel_path)
    if not path.exists():
        raise FileNotFoundError(path)

    with zipfile.ZipFile(path) as zf:
        shared = _shared_strings(zf)
        sheet_name = next(
            name for name in zf.namelist() if name.startswith("xl/worksheets/") and name.endswith(".xml")
        )
        root = ET.fromstring(zf.read(sheet_name))
        rows = root.findall("m:sheetData/m:row", NS)

        header_row = None
        account_col = "A"
        for row in rows:
            cells = {c.get("r", "")[:1]: _cell_value(c, shared) for c in row.findall("m:c", NS)}
            if account_header in cells.values():
                header_row = row
                for col, value in cells.items():
                    if value == account_header:
                        account_col = col
                break
        if header_row is None:
            raise ValueError(f"未在 Excel 中找到表头「{account_header}」: {path}")

        header_idx = int(header_row.get("r") or "2")
        accounts: list[str] = []
        seen: set[str] = set()
        for row in rows:
            idx = int(row.get("r") or "0")
            if idx <= header_idx:
                continue
            cells = {c.get("r", "")[:1]: _cell_value(c, shared) for c in row.findall("m:c", NS)}
            account = str(cells.get(account_col, "")).strip()
            if not account or not account.isdigit() or account in seen:
                continue
            seen.add(account)
            accounts.append(account)
        return accounts
