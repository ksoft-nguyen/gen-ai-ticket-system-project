"""Export/check wire schemas against the explicitly selected Data Platform checkout."""

import argparse
import hashlib
import json
from pathlib import Path

from pydantic import BaseModel

from app.schemas.workflow_schemas import Analysis, StepResult, Task


def export(directory: Path, *, check: bool = False) -> None:
    models: dict[str, type[BaseModel]] = {
        "ai-step-context.v1": Task,
        "sdlc-analysis.v1": Analysis,
        "step-result.v2": StepResult,
    }
    schemas = {name: model.model_json_schema() for name, model in models.items()}
    contents = {
        name + ".schema.json": json.dumps(schema, sort_keys=True, indent=2) + "\n"
        for name, schema in schemas.items()
    }
    manifest = {
        "contractVersion": "ai-mvp-v1",
        "files": {
            name: hashlib.sha256(content.encode()).hexdigest() for name, content in contents.items()
        },
    }
    contents["manifest.json"] = json.dumps(manifest, sort_keys=True, indent=2) + "\n"
    if check:
        if any(
            not (directory / name).is_file() or (directory / name).read_text() != content
            for name, content in contents.items()
        ):
            raise ValueError("AI wire contracts drifted from the selected Data Platform revision")
    else:
        directory.mkdir(parents=True, exist_ok=True)
        for name, content in contents.items():
            (directory / name).write_text(content)


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--directory", type=Path, required=True)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args(argv)
    export(args.directory, check=args.check)
    print("AI MVP wire contracts match." if args.check else "Exported AI MVP wire contracts.")


if __name__ == "__main__":
    main()
