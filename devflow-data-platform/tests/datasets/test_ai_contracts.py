import hashlib
import json

from devflow_data.validators import root
from jsonschema import Draft202012Validator


def test_ai_mvp_wire_contracts_are_pinned_and_strict():
    folder = root() / "schemas/contracts/ai-mvp-v1"
    manifest = json.loads((folder / "manifest.json").read_text())
    assert manifest["contractVersion"] == "ai-mvp-v1"
    for filename, digest in manifest["files"].items():
        body = (folder / filename).read_bytes()
        assert hashlib.sha256(body).hexdigest() == digest
        schema = json.loads(body)
        Draft202012Validator.check_schema(schema)
        assert schema["additionalProperties"] is False
    analysis = json.loads((folder / "sdlc-analysis.v1.schema.json").read_text())
    assert analysis["properties"]["requires_human_review"]["const"] is True
    assert analysis["properties"]["business_decision"]["type"] == "null"
