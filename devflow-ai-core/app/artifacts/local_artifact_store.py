"""Atomic local B0 publication. S3/versioned publication is a separate adapter."""

import asyncio
import hashlib
import json
import os
import re
import shutil
import tempfile
from dataclasses import asdict
from pathlib import Path

from app.agents import AgentRunContext
from app.artifacts.artifact_contracts import ArtifactReference, PublishedArtifacts

FILENAMES = frozenset(
    {"Input.md", "Output.md", "Review-Package.md", "result.json", "evidence-manifest.json"}
)


class LocalArtifactStore:
    def __init__(self, root: Path) -> None:
        self.root = root.resolve()

    async def publish(
        self, key: str, files: dict[str, str], context: AgentRunContext, versions: dict[str, str]
    ) -> PublishedArtifacts:
        return await asyncio.to_thread(self._publish, key, files, context, versions)

    def _publish(
        self, key: str, files: dict[str, str], context: AgentRunContext, versions: dict[str, str]
    ) -> PublishedArtifacts:
        if not re.fullmatch(r"[a-f0-9]{64}", key) or set(files) != FILENAMES:
            raise ValueError("invalid_artifact_key_or_set")
        self.root.mkdir(parents=True, exist_ok=True, mode=0o700)
        target = self.root / key
        if target.is_symlink():
            raise ValueError("artifact_symlink_denied")
        references = {}
        for name, content in files.items():
            body = content.encode("utf-8")
            if not 1 <= len(body) <= 262144:
                raise ValueError("artifact_size_limit")
            digest = hashlib.sha256(body).hexdigest()
            references[name] = ArtifactReference(
                hashlib.sha256(f"{key}/{name}:{digest}".encode()).hexdigest(),
                f"local://artifacts/{key}/{name}",
                digest,
                "text/markdown" if name.endswith(".md") else "application/json",
                len(body),
            )
        manifest = PublishedArtifacts(
            "devflow.ai.artifacts.v1",
            context.request.run_id,
            context.request.step_id,
            context.request.attempt_number,
            versions["prompt_version"],
            "devflow.ai.generic-analysis-output.v1",
            references,
        )
        manifest_text = json.dumps(asdict(manifest), sort_keys=True, indent=2) + "\n"
        if target.exists():
            if (target / "artifact-manifest.json").read_text() != manifest_text:
                raise FileExistsError("immutable_artifact_conflict")
            self._verify(manifest)
            return manifest
        temporary = Path(tempfile.mkdtemp(prefix=".publish-", dir=self.root))
        try:
            for name, content in files.items():
                with (temporary / name).open("x", encoding="utf-8") as handle:
                    handle.write(content)
                    handle.flush()
                    os.fsync(handle.fileno())
                (temporary / name).chmod(0o400)
            (temporary / "artifact-manifest.json").write_text(manifest_text, encoding="utf-8")
            (temporary / "artifact-manifest.json").chmod(0o400)
            try:
                temporary.rename(target)
            except OSError:
                if not target.exists():
                    raise
                if (target / "artifact-manifest.json").read_text() != manifest_text:
                    raise FileExistsError("immutable_artifact_conflict") from None
                self._verify(manifest)
        finally:
            if temporary.exists():
                shutil.rmtree(temporary)
        return manifest

    async def verify(self, manifest: PublishedArtifacts) -> None:
        await asyncio.to_thread(self._verify, manifest)

    def _verify(self, manifest: PublishedArtifacts) -> None:
        if set(manifest.artifacts) != FILENAMES:
            raise ValueError("invalid_artifact_set")
        keys: set[str] = set()
        for name, reference in manifest.artifacts.items():
            media_type = "text/markdown" if name.endswith(".md") else "application/json"
            if reference.media_type != media_type:
                raise ValueError("invalid_artifact_media_type")
            match = re.fullmatch(r"local://artifacts/([a-f0-9]{64})/([A-Za-z.-]+)", reference.uri)
            if not match or match[2] != name:
                raise ValueError("invalid_artifact_reference")
            keys.add(match[1])
            path = self.root / match[1] / match[2]
            if (
                path.is_symlink()
                or path.parent.is_symlink()
                or not path.resolve().is_relative_to(self.root)
            ):
                raise ValueError("artifact_symlink_denied")
            if not 1 <= path.stat().st_size <= 262144:
                raise ValueError("artifact_size_limit")
            body = path.read_bytes()
            if (
                hashlib.sha256(body).hexdigest() != reference.sha256
                or len(body) != reference.size_bytes
            ):
                raise ValueError("artifact_integrity_failed")
            expected_id = hashlib.sha256(
                f"{match[1]}/{name}:{reference.sha256}".encode()
            ).hexdigest()
            if reference.artifact_id != expected_id:
                raise ValueError("artifact_id_mismatch")
        if len(keys) != 1:
            raise ValueError("artifact_bundle_mismatch")
        manifest_path = self.root / next(iter(keys)) / "artifact-manifest.json"
        if manifest_path.is_symlink() or manifest_path.stat().st_size > 32768:
            raise ValueError("invalid_artifact_manifest")
        if json.loads(manifest_path.read_text()) != asdict(manifest):
            raise ValueError("artifact_manifest_integrity_failed")
