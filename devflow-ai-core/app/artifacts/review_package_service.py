import hashlib
import json
from dataclasses import asdict
from importlib.resources import files

from jinja2 import Environment, StrictUndefined

from app.agents import AgentRunContext, AnalysisResult
from app.artifacts.artifact_contracts import ArtifactStorePort, PublishedArtifacts
from app.safety import safe_markdown


class ReviewPackageService:
    def __init__(self, store: ArtifactStorePort) -> None:
        self.store = store
        self.templates = Environment(
            undefined=StrictUndefined, autoescape=False, keep_trailing_newline=True
        )
        self.templates.filters["md"] = safe_markdown

    async def build(
        self, context: AgentRunContext, result: AnalysisResult, versions: dict[str, str]
    ) -> PublishedArtifacts:
        data: dict[str, object] = {"context": context, "result": result, "versions": versions}
        rendered = {}
        for filename, template in [
            ("Input.md", "analysis_input_v1.j2"),
            ("Output.md", "analysis_output_v1.j2"),
        ]:
            text = files("app.prompts").joinpath("artifacts", template).read_text()
            rendered[filename] = self.templates.from_string(text).render(data)
        result_text = json.dumps(asdict(result), sort_keys=True, indent=2) + "\n"
        evidence_text = (
            json.dumps(
                {
                    "schema_version": "devflow.ai.evidence.v1",
                    "evidence": [asdict(x) for x in result.evidence],
                },
                sort_keys=True,
                indent=2,
            )
            + "\n"
        )
        data["hashes"] = {
            name: hashlib.sha256(content.encode()).hexdigest()
            for name, content in {
                **rendered,
                "result.json": result_text,
                "evidence-manifest.json": evidence_text,
            }.items()
        }
        template = files("app.prompts").joinpath("artifacts", "review_package_v1.j2").read_text()
        rendered["Review-Package.md"] = self.templates.from_string(template).render(data)
        rendered["result.json"] = result_text
        rendered["evidence-manifest.json"] = evidence_text
        key = hashlib.sha256(context.idempotency_key.encode()).hexdigest()
        return await self.store.publish(key, rendered, context, versions)

    async def verify(self, manifest: PublishedArtifacts) -> None:
        await self.store.verify(manifest)
