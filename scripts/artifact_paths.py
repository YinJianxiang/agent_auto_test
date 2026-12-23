"""Resolve legacy project references with the same registry as the JS tools."""
import json
from pathlib import Path
import subprocess

ROOT = Path(__file__).resolve().parents[1]


def resolve_paths(*refs):
    script = """
const store = require('./tools/output-store');
const path = require('node:path');
const files = process.argv.slice(1).map(ref => store.resolve(path.resolve(store.ROOT, ref)));
process.stdout.write(JSON.stringify(files));
"""
    result = subprocess.check_output(['node', '-e', script, '--', *refs], cwd=ROOT)
    return tuple(Path(file) for file in json.loads(result))
