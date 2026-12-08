#!/usr/bin/env python3
"""Run Shexli (the analyzer extensions.gnome.org uses for reviews) on the packed zip.

Fails on every finding unless its rule id is listed in .shexli-ignore.
Usage: scripts/shexli-check.py <extension.zip>
"""
import json
import pathlib
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
IGNORE_FILE = ROOT / ".shexli-ignore"


def load_ignored():
    ignored = {}
    if IGNORE_FILE.exists():
        for line in IGNORE_FILE.read_text().splitlines():
            line = line.strip()
            if not line or line.startswith("#"):
                continue
            rule, _, reason = line.partition(" ")
            ignored[rule] = reason.strip()
    return ignored


def main():
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    zip_path = pathlib.Path(sys.argv[1]).resolve()

    # @latest so rule updates from EGO reach us without a manual bump.
    cmd = ["uv", "tool", "run", "--from", "shexli@latest", "shexli", "--format", "json", str(zip_path)]
    proc = subprocess.run(cmd, capture_output=True, text=True)
    try:
        report = json.loads(proc.stdout)
    except json.JSONDecodeError:
        sys.stderr.write(proc.stderr or proc.stdout)
        sys.exit("shexli: could not run or parse output (is uv installed?)")

    ignored = load_ignored()
    blocking = []
    for finding in report.get("findings", []):
        rule = finding.get("rule_id", "?")
        if rule in ignored:
            print(f"ignored  {rule}: {ignored[rule]}")
            continue
        blocking.append(finding)

    for finding in blocking:
        print(f"\n{finding.get('rule_id')}  {finding.get('severity')}")
        print(f"  {finding.get('message')}")
        for ev in finding.get("evidence", []):
            path = str(ev.get("path", "")).split(".zip:", 1)[-1]
            line = f":{ev['line']}" if ev.get("line") else ""
            print(f"  --> {path}{line}")
            if ev.get("snippet"):
                print(f"      {ev['snippet']}")

    if blocking:
        sys.exit(f"\n✗ shexli: {len(blocking)} blocking finding(s) — fix before uploading to EGO")
    print("✓ shexli: no blocking findings")


if __name__ == "__main__":
    main()
