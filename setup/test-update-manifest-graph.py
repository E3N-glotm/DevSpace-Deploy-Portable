from __future__ import annotations

import hashlib
import importlib.util
import json
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
MODULE_PATH = ROOT / "setup" / "create-update-manifest.py"
spec = importlib.util.spec_from_file_location("devspace_update_manifest", MODULE_PATH)
if spec is None or spec.loader is None:
    raise RuntimeError(f"Unable to load {MODULE_PATH}")
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)

repository = "E3N-glotm/DevSpace-Deploy-Portable"


def edge(from_version: str, to_version: str, marker: str, *, url: str | None = None) -> dict[str, object]:
    name = f"DevSpacePortable-Update-{from_version}-to-{to_version}.zip"
    return {
        "format": "file-delta-v1",
        "fromVersion": from_version,
        "toVersion": to_version,
        "name": name,
        "size": 100 + len(marker),
        "sha256": (marker * 64)[:64],
        "downloadUrl": url
        or f"https://github.com/{repository}/releases/download/v{to_version}/{name}",
    }


previous = {
    "repository": repository,
    "incrementalGraphAssets": [
        edge("1.1.39", "1.1.40", "a"),
        edge("1.1.40", "1.1.41", "b"),
        edge("1.1.41", "1.1.42", "c", url="https://example.invalid/poison.zip"),
    ],
    "incrementalAssets": [edge("1.1.38", "1.1.39", "d")],
}
current = [
    edge("1.1.41", "1.1.42", "e"),
    edge("1.1.40", "1.1.41", "f"),
]

merged = module.merge_incremental_graph(repository, current, previous)
keys = [(item["fromVersion"], item["toVersion"]) for item in merged]
assert keys == [
    ("1.1.38", "1.1.39"),
    ("1.1.39", "1.1.40"),
    ("1.1.40", "1.1.41"),
    ("1.1.41", "1.1.42"),
]
assert next(item for item in merged if item["toVersion"] == "1.1.42")["sha256"] == "e" * 64
assert next(item for item in merged if item["toVersion"] == "1.1.41")["sha256"] == "f" * 64
assert all(str(item["downloadUrl"]).startswith(f"https://github.com/{repository}/releases/download/v") for item in merged)

try:
    module.merge_incremental_graph("other/repository", [], previous)
except SystemExit as error:
    assert "repository" in str(error).lower()
else:
    raise AssertionError("repository mismatch must fail closed")


def exercise_updater_repair() -> None:
    version = "1.2.3"
    prefix = f"DevSpacePortable-Windows-x64-{version}"
    with tempfile.TemporaryDirectory() as td:
        root = Path(td)
        script = root / "setup/create-update-manifest.py"
        script.parent.mkdir()
        script.write_bytes(MODULE_PATH.read_bytes())
        base = root / "previous.json"
        base.write_text(json.dumps(previous), encoding="utf-8")
        (root / "VERSION-MANIFEST.json").write_text(json.dumps({
            "release": prefix, "releaseMetadata": {"updaterRepairAsset": True}
        }), encoding="utf-8")
        archive = root / (prefix + ".zip")
        kit = root / f"DevSpacePortable-Updater-Repair-{version}.zip"
        payload = (
            "Update.exe", "setup/portable-updater.ps1", "setup/blockmap-plan.cjs",
            "setup/blockmap-updater.cjs", "setup/prune-obsolete-modules.cjs",
        )
        with zipfile.ZipFile(archive, "w") as release:
            for rel in (*payload, "setup/repair-updater.ps1"):
                release.writestr("DevSpacePortable/" + rel, rel)

        def write_kit(*, wrong_target=False, missing_helper=False, wrong_payload=False) -> None:
            with zipfile.ZipFile(kit, "w") as repair:
                items = []
                for rel in (payload[:-1] if missing_helper else payload):
                    content = rel.encode() + (b"!" if wrong_payload else b"")
                    repair.writestr("payload/" + rel, content)
                    items.append({"path": rel, "sha256": hashlib.sha256(content).hexdigest()})
                repair.writestr("repair-manifest.json", json.dumps({
                    "targetUpdater": "1.2.2" if wrong_target else version, "formatVersion": 1, "files": items
                }))
                repair.writestr("Repair-Updater.ps1", "setup/repair-updater.ps1")
                repair.writestr("Repair-Updater.cmd", "test")
                repair.writestr("README.txt", "test")

        cmd = [sys.executable, str(script), "--zip", str(archive), "--carry-forward-manifest", str(base)]
        assert subprocess.run(cmd, capture_output=True).returncode != 0
        cmd += ["--updater-repair", str(kit)]
        for failure in ("wrong_target", "missing_helper", "wrong_payload"):
            write_kit(**{failure: True})
            assert subprocess.run(cmd, capture_output=True).returncode != 0, failure
        assert not (root / "release-assets").exists()
        write_kit()
        subprocess.run(cmd, check=True, capture_output=True)
        manifest = json.loads((root / "release-assets/update-manifest.json").read_bytes())
        digest = hashlib.sha256(kit.read_bytes()).hexdigest()
        assert manifest["updaterRepairAsset"] == {
            "name": kit.name, "size": kit.stat().st_size, "sha256": digest,
            "targetVersion": version,
            "downloadUrl": f"https://github.com/{repository}/releases/download/v{version}/{kit.name}",
        }
        assert not manifest["incrementalAssets"] and not manifest["rescueAssets"]
        assert manifest["incrementalGraphAssets"] == module.merge_incremental_graph(repository, [], previous)
        sums = (root / "release-assets/SHA256SUMS-release.txt").read_text(encoding="utf-8")
        assert sums.splitlines().count(f"{digest}  {kit.name}") == 1


exercise_updater_repair()

print(
    {
        "manualUpdaterRepairVerified": True,
        "carryForwardGraph": True,
        "untrustedEdgeFiltered": True,
        "currentEdgeWins": True,
        "repositoryMismatchFailsClosed": True,
        "edgeCount": len(merged),
    }
)
