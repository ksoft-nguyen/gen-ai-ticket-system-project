import argparse
import hashlib
import json
import re
from pathlib import Path

import jsonschema

root = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser()
parser.add_argument("--image-digest", required=True)
parser.add_argument("--source-revision", required=True)
parser.add_argument("--output", required=True)
args = parser.parse_args()
if not re.fullmatch(r"sha256:[a-f0-9]{64}", args.image_digest):
    raise SystemExit("Use the actual OCI image manifest digest")
manifest = {
    "data_release": "data-v0.1.0",
    "source_revision": args.source_revision,
    "liquibase_version": "5.0.1",
    "migration_image_digest": args.image_digest,
    "changelogs": {
        str(path.relative_to(root)): hashlib.sha256(path.read_bytes()).hexdigest()
        for path in sorted((root / "liquibase/postgres/changelog").rglob("*"))
        if path.is_file()
    },
    "datasets": {
        path.name: hashlib.sha256(path.read_bytes()).hexdigest()
        for path in sorted((root / "datasets/manifests").glob("*.yaml"))
    },
    "checkpoint_adapter": None,
    "graph_schema_version": "graph-v0.1.0",
}
jsonschema.validate(manifest, json.loads((root / "schemas/data-release.schema.json").read_text()))
Path(args.output).write_text(json.dumps(manifest, indent=2) + "\n")
