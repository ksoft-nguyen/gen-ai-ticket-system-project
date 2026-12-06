"""Offline promotion gate. It never provisions resources or applies database changes."""
import argparse
import json
import re


def version(value):
    match = re.fullmatch(r"data-v(\d+)\.(\d+)\.(\d+)", value or "")
    if not match:
        raise ValueError("A pinned data release is required")
    return tuple(int(part) for part in match.groups())


def verify(manifest, required_release, environment):
    installed = version(manifest.get("data_release"))
    if not re.fullmatch(r"sha256:[a-f0-9]{64}", manifest.get("migration_image_digest", "")):
        raise ValueError("Immutable migration image digest is required")
    if not manifest.get("source_revision"):
        raise ValueError("Data source revision is required")
    if environment != "local" and not re.fullmatch(r"[a-f0-9]{40}", manifest["source_revision"]):
        raise ValueError("Shared deployment requires a reviewed Git SHA")
    if installed != version(required_release):
        raise ValueError("Required data release does not match the artifact")
    return {"compatible": True, "data_release": manifest["data_release"]}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--data-manifest", required=True)
    parser.add_argument("--required-release", required=True)
    parser.add_argument("--environment", choices=["local", "dev", "uat", "prod"], default="local")
    args = parser.parse_args()
    try:
        with open(args.data_manifest) as stream:
            manifest = json.load(stream)
        print(json.dumps(verify(manifest, args.required_release, args.environment)))
    except (ValueError, OSError) as error:
        raise SystemExit(str(error)) from None


if __name__ == "__main__":
    main()
