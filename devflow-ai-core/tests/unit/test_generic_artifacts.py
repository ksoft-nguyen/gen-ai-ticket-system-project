"""B0 artifact publication protects complete immutable attempts and reviewer rendering."""

# Synchronous inspection of tiny temporary files is intentional in these adapter tests.
# ruff: noqa: ASYNC240

import asyncio
import hashlib
import json
from dataclasses import asdict, replace
from pathlib import Path
from threading import Barrier

import pytest

from app.agents import AgentRunContext, AnalysisRequest, AnalysisResult
from app.artifacts import PublishedArtifacts
from app.artifacts.local_artifact_store import FILENAMES, LocalArtifactStore
from app.artifacts.review_package_service import ReviewPackageService
from app.shared import ActorScope, EvidenceReference

VERSIONS = {
    "prompt_version": "generic-analysis/1.0.0",
    "prompt_sha256": "a" * 64,
    "model_alias": "mock-general",
    "provider_model_id": "mock-general-v1",
    "tool_policy_version": "read-only/1.0.0",
    "retrieval_index_version": "synthetic-index/1.0.0",
}


def run_context(**request_changes: object) -> AgentRunContext:
    request = AnalysisRequest(
        run_id="run-artifact-001",
        workflow_instance_id="workflow-001",
        step_id="analysis-001",
        attempt_number=1,
        request_text="Summarize the approved synthetic source.",
        correlation_id="correlation-001",
    )
    return AgentRunContext(
        replace(request, **request_changes),
        ActorScope(
            tenant_id="tenant-001",
            project_id="project-001",
            actor_id="actor-001",
            scope_id="scope-001",
            capabilities=frozenset({"knowledge.read"}),
            allowed_source_ids=frozenset({"source-001"}),
        ),
        "trace-001",
    )


def analysis_result(**changes: object) -> AnalysisResult:
    return replace(
        AnalysisResult(
            summary="Synthetic source reviewed; additional verification is needed.",
            findings=("The source contains approved troubleshooting guidance.",),
            evidence=(EvidenceReference("source-001", "v1", "section-2", "scope-001"),),
            recommendations=("Request a human review of the evidence.",),
            uncertainties=("This synthetic result does not establish production facts.",),
        ),
        **changes,
    )


def bundle_directory(root: Path, context: AgentRunContext) -> Path:
    return root / hashlib.sha256(context.idempotency_key.encode()).hexdigest()


async def test_review_bundle_has_separate_documents_and_verifiable_manifests(
    tmp_path: Path,
) -> None:
    store = LocalArtifactStore(tmp_path)
    context = run_context()
    result = analysis_result()
    manifest = await ReviewPackageService(store).build(context, result, VERSIONS)
    directory = bundle_directory(tmp_path, context)

    assert {item.name for item in directory.iterdir()} == FILENAMES | {"artifact-manifest.json"}
    assert set(manifest.artifacts) == FILENAMES
    assert manifest.schema_version == "devflow.ai.artifacts.v1"
    assert manifest.run_id == context.request.run_id
    assert manifest.step_id == context.request.step_id
    assert manifest.attempt_number == 1
    assert manifest.prompt_version == VERSIONS["prompt_version"]
    assert manifest.result_schema_version == "devflow.ai.generic-analysis-output.v1"
    assert json.loads((directory / "artifact-manifest.json").read_text()) == json.loads(
        json.dumps(asdict(manifest))
    )
    assert json.loads((directory / "result.json").read_text()) == json.loads(
        json.dumps(asdict(result))
    )
    assert json.loads((directory / "evidence-manifest.json").read_text()) == {
        "schema_version": "devflow.ai.evidence.v1",
        "evidence": [asdict(result.evidence[0])],
    }
    review = (directory / "Review-Package.md").read_text()
    assert "This package is a proposal" in review
    for name, reference in manifest.artifacts.items():
        body = (directory / name).read_bytes()
        assert reference.sha256 == hashlib.sha256(body).hexdigest()
        assert reference.size_bytes == len(body)
        assert reference.uri.endswith(f"/{directory.name}/{name}")
        assert len(reference.artifact_id) == 64
        assert (directory / name).stat().st_mode & 0o222 == 0
        if name != "Review-Package.md":
            assert f"{name} SHA-256: {reference.sha256}" in review
    await store.verify(manifest)


async def test_identical_replay_reuses_bytes_ids_and_metadata_without_overwrite(
    tmp_path: Path,
) -> None:
    service = ReviewPackageService(LocalArtifactStore(tmp_path))
    context = run_context()
    first = await service.build(context, analysis_result(), VERSIONS)
    directory = bundle_directory(tmp_path, context)
    before = {
        path.name: (path.read_bytes(), path.stat().st_mtime_ns) for path in directory.iterdir()
    }

    second, third = await asyncio.gather(
        service.build(context, analysis_result(), VERSIONS),
        service.build(context, analysis_result(), VERSIONS),
    )

    assert first == second == third
    assert before == {
        path.name: (path.read_bytes(), path.stat().st_mtime_ns) for path in directory.iterdir()
    }
    assert [item.name for item in tmp_path.iterdir()] == [directory.name]


async def test_changed_output_conflicts_without_changing_published_attempt(tmp_path: Path) -> None:
    service = ReviewPackageService(LocalArtifactStore(tmp_path))
    context = run_context()
    first = await service.build(context, analysis_result(), VERSIONS)
    directory = bundle_directory(tmp_path, context)
    original = {path.name: path.read_bytes() for path in directory.iterdir()}

    with pytest.raises(FileExistsError, match="immutable_artifact_conflict"):
        await service.build(context, analysis_result(summary="Conflicting result"), VERSIONS)

    assert original == {path.name: path.read_bytes() for path in directory.iterdir()}
    await service.verify(first)


async def test_rework_uses_another_immutable_attempt_directory(tmp_path: Path) -> None:
    service = ReviewPackageService(LocalArtifactStore(tmp_path))
    first_context = run_context()
    first = await service.build(first_context, analysis_result(), VERSIONS)
    rework_context = run_context(
        run_id="run-artifact-002",
        attempt_number=2,
        previous_output_sha256=first.artifacts["Output.md"].sha256,
        review_feedback="Please make the uncertainty clearer.",
    )
    second = await service.build(rework_context, analysis_result(), VERSIONS)

    assert first.attempt_number == 1
    assert second.attempt_number == 2
    assert first.artifacts["Output.md"].uri != second.artifacts["Output.md"].uri
    review = (bundle_directory(tmp_path, rework_context) / "Review-Package.md").read_text()
    assert first.artifacts["Output.md"].sha256 in review
    assert "Please make the uncertainty clearer" in review
    await service.verify(first)
    await service.verify(second)


async def test_failed_atomic_rename_leaves_no_partial_bundle(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    context = run_context()
    target = bundle_directory(tmp_path, context)

    def fail_rename(source: Path, destination: Path) -> None:
        assert destination == target
        assert not target.exists()
        assert {item.name for item in source.iterdir()} == FILENAMES | {"artifact-manifest.json"}
        raise OSError("injected publication failure")

    monkeypatch.setattr(Path, "rename", fail_rename)
    with pytest.raises(OSError, match="injected publication failure"):
        await ReviewPackageService(LocalArtifactStore(tmp_path)).build(
            context, analysis_result(), VERSIONS
        )

    assert not target.exists()
    assert list(tmp_path.iterdir()) == []


async def test_payload_tamper_is_detected_on_verify_and_replay(tmp_path: Path) -> None:
    store = LocalArtifactStore(tmp_path)
    service = ReviewPackageService(store)
    context = run_context()
    manifest = await service.build(context, analysis_result(), VERSIONS)
    output = bundle_directory(tmp_path, context) / "Output.md"
    output.chmod(0o600)
    output.write_text("Tampered content\n")

    with pytest.raises(ValueError, match="integrity"):
        await store.verify(manifest)
    with pytest.raises(ValueError, match="integrity"):
        await service.build(context, analysis_result(), VERSIONS)


async def test_manifest_file_tamper_is_detected_by_verifier(tmp_path: Path) -> None:
    store = LocalArtifactStore(tmp_path)
    context = run_context()
    manifest = await ReviewPackageService(store).build(context, analysis_result(), VERSIONS)
    manifest_path = bundle_directory(tmp_path, context) / "artifact-manifest.json"
    manifest_path.chmod(0o600)
    changed = json.loads(manifest_path.read_text())
    changed["run_id"] = "forged-run"
    manifest_path.write_text(json.dumps(changed))

    with pytest.raises(ValueError, match="integrity|manifest"):
        await store.verify(manifest)


@pytest.mark.parametrize("change", ["empty", "artifact_id", "run_id"])
async def test_verifier_rejects_forged_or_incomplete_manifest(tmp_path: Path, change: str) -> None:
    store = LocalArtifactStore(tmp_path)
    manifest = await ReviewPackageService(store).build(run_context(), analysis_result(), VERSIONS)
    if change == "empty":
        forged = replace(manifest, artifacts={})
    elif change == "run_id":
        forged = replace(manifest, run_id="another-run")
    else:
        references = dict(manifest.artifacts)
        references["Output.md"] = replace(references["Output.md"], artifact_id="0" * 64)
        forged = replace(manifest, artifacts=references)

    with pytest.raises(ValueError, match="integrity|manifest|reference|artifact_set|artifact_id"):
        await store.verify(forged)


@pytest.mark.parametrize("key", ["../outside", ".", "/tmp/escape", "A" * 64, "a" * 63])
async def test_local_store_rejects_untrusted_path_keys(tmp_path: Path, key: str) -> None:
    with pytest.raises(ValueError, match="invalid_artifact_key_or_set"):
        await LocalArtifactStore(tmp_path).publish(
            key, dict.fromkeys(FILENAMES, "Synthetic text"), run_context(), VERSIONS
        )
    assert list(tmp_path.iterdir()) == []


async def test_filename_traversal_is_rejected_before_writing(tmp_path: Path) -> None:
    files = dict.fromkeys(FILENAMES, "Synthetic text")
    files["../escape.md"] = files.pop("Output.md")
    with pytest.raises(ValueError, match="invalid_artifact_key_or_set"):
        await LocalArtifactStore(tmp_path).publish("a" * 64, files, run_context(), VERSIONS)
    assert list(tmp_path.iterdir()) == []


async def test_target_symlink_cannot_redirect_publication(tmp_path: Path) -> None:
    root = tmp_path / "artifacts"
    root.mkdir()
    outside = tmp_path / "outside"
    outside.mkdir()
    context = run_context()
    bundle_directory(root, context).symlink_to(outside, target_is_directory=True)

    with pytest.raises(ValueError, match="symlink"):
        await ReviewPackageService(LocalArtifactStore(root)).build(
            context, analysis_result(), VERSIONS
        )
    assert list(outside.iterdir()) == []


async def test_file_symlink_is_denied_even_when_bytes_and_hash_would_match(tmp_path: Path) -> None:
    root = tmp_path / "artifacts"
    store = LocalArtifactStore(root)
    context = run_context()
    manifest = await ReviewPackageService(store).build(context, analysis_result(), VERSIONS)
    output = bundle_directory(root, context) / "Output.md"
    outside = tmp_path / "outside.md"
    outside.write_bytes(output.read_bytes())
    output.unlink()
    output.symlink_to(outside)

    with pytest.raises(ValueError, match="symlink"):
        await store.verify(manifest)


async def test_unsafe_request_and_result_text_cannot_create_html_or_remote_links(
    tmp_path: Path,
) -> None:
    attack = (
        "<script>alert(1)</script> ![remote](https://example.invalid/tracker) [run](javascript:bad)"
    )
    context = run_context(request_text=attack, review_feedback=attack)
    result = analysis_result(
        summary=attack,
        findings=(attack,),
        recommendations=(attack,),
        uncertainties=(attack,),
        evidence=(EvidenceReference("source-001", "v1", attack, "scope-001"),),
    )
    await ReviewPackageService(LocalArtifactStore(tmp_path)).build(context, result, VERSIONS)

    for name in ("Input.md", "Output.md", "Review-Package.md"):
        content = (bundle_directory(tmp_path, context) / name).read_text()
        assert "<script>" not in content
        assert "https://example.invalid/tracker" not in content
        assert "javascript:bad" not in content
        assert "&lt;script&gt;" in content


async def test_previous_output_digest_cannot_inject_review_content(tmp_path: Path) -> None:
    attack = "<script>alert(1)</script> [run](javascript:bad)"
    try:
        context = run_context(previous_output_sha256=attack)
    except ValueError:
        # Validating the digest at the domain boundary is the preferred rejection.
        return
    await ReviewPackageService(LocalArtifactStore(tmp_path)).build(
        context, analysis_result(), VERSIONS
    )
    review = (bundle_directory(tmp_path, context) / "Review-Package.md").read_text()
    assert "<script>" not in review
    assert "javascript:bad" not in review


@pytest.mark.parametrize("content", ["", "x" * 262145])
async def test_invalid_artifact_size_leaves_no_partial_attempt(
    tmp_path: Path, content: str
) -> None:
    files = dict.fromkeys(FILENAMES, "Synthetic text")
    files["Output.md"] = content
    with pytest.raises(ValueError, match="artifact_size_limit"):
        await LocalArtifactStore(tmp_path).publish("a" * 64, files, run_context(), VERSIONS)
    assert list(tmp_path.iterdir()) == []


async def test_manifest_symlink_is_rejected(tmp_path: Path) -> None:
    root = tmp_path / "artifacts"
    store = LocalArtifactStore(root)
    context = run_context()
    manifest = await ReviewPackageService(store).build(context, analysis_result(), VERSIONS)
    path = bundle_directory(root, context) / "artifact-manifest.json"
    outside = tmp_path / "outside-manifest.json"
    outside.write_bytes(path.read_bytes())
    path.unlink()
    path.symlink_to(outside)
    with pytest.raises(ValueError, match="manifest|symlink"):
        await store.verify(manifest)


@pytest.mark.parametrize("media_type", ["text/html", "application/javascript"])
async def test_forged_media_type_is_rejected_even_if_manifest_file_matches(
    tmp_path: Path, media_type: str
) -> None:
    store = LocalArtifactStore(tmp_path)
    context = run_context()
    manifest = await ReviewPackageService(store).build(context, analysis_result(), VERSIONS)
    references = dict(manifest.artifacts)
    references["Output.md"] = replace(references["Output.md"], media_type=media_type)
    forged = replace(manifest, artifacts=references)
    path = bundle_directory(tmp_path, context) / "artifact-manifest.json"
    path.chmod(0o600)
    path.write_text(json.dumps(asdict(forged)))

    with pytest.raises(ValueError, match="media|reference|integrity"):
        await store.verify(forged)


async def test_concurrent_identical_first_publications_commit_one_complete_bundle(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    service = ReviewPackageService(LocalArtifactStore(tmp_path))
    context = run_context()
    target = bundle_directory(tmp_path, context)
    barrier = Barrier(2)
    original_rename = Path.rename

    def simultaneous_rename(source: Path, destination: Path) -> Path:
        assert destination == target
        barrier.wait(timeout=2)
        return original_rename(source, destination)

    monkeypatch.setattr(Path, "rename", simultaneous_rename)
    first, second = await asyncio.gather(
        service.build(context, analysis_result(), VERSIONS),
        service.build(context, analysis_result(), VERSIONS),
    )

    assert first == second
    assert [path.name for path in tmp_path.iterdir()] == [target.name]
    assert {path.name for path in target.iterdir()} == FILENAMES | {"artifact-manifest.json"}
    await service.verify(first)


async def test_concurrent_conflicting_first_publications_preserve_the_single_winner(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    service = ReviewPackageService(LocalArtifactStore(tmp_path))
    context = run_context()
    target = bundle_directory(tmp_path, context)
    barrier = Barrier(2)
    original_rename = Path.rename

    def simultaneous_rename(source: Path, destination: Path) -> Path:
        assert destination == target
        barrier.wait(timeout=2)
        return original_rename(source, destination)

    monkeypatch.setattr(Path, "rename", simultaneous_rename)
    outcomes = await asyncio.gather(
        service.build(context, analysis_result(summary="First candidate result"), VERSIONS),
        service.build(context, analysis_result(summary="Second candidate result"), VERSIONS),
        return_exceptions=True,
    )
    winners = [value for value in outcomes if isinstance(value, PublishedArtifacts)]
    conflicts = [value for value in outcomes if isinstance(value, FileExistsError)]

    assert len(winners) == len(conflicts) == 1
    assert "immutable_artifact_conflict" in str(conflicts[0])
    assert [path.name for path in tmp_path.iterdir()] == [target.name]
    result = json.loads((target / "result.json").read_text())
    assert result["summary"] in {"First candidate result", "Second candidate result"}
    await service.verify(winners[0])
