"""Explicit local/demo v12 reproduction; stops at human review and never writes externally."""

import argparse
import hashlib
import json
import os
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-root", type=Path, required=True)
    parser.add_argument("--env-file", type=Path, default=Path("docker/.env"))
    parser.add_argument("--execute", action="store_true", help="Start/resume the eleven seeded synthetic workflows")
    parser.add_argument("--exercise-rework", action="store_true", help="Record one explicitly simulated reviewer rework decision")
    parser.add_argument("--output", type=Path, default=Path(".local/evidence/ai-mvp-smoke.json"))
    args = parser.parse_args()
    folder = args.data_root / "datasets/synthetic/v12-wireframe"
    manifest = json.loads((folder / "manifest.json").read_text())
    raw = (folder / "workspace.json").read_bytes()
    assert hashlib.sha256(raw).hexdigest() == manifest["sha256"]
    tickets = [t for t in json.loads(raw)["tickets"] if t.get("runId")]
    assert len(tickets) == 11
    if not args.execute:
        print(json.dumps({"mode": "PLAN_ONLY", "runs": [{"ticket": t["id"], "reference": t["runId"]} for t in tickets]}))
        return
    env = {k: v for k, v in (line.split("=", 1) for line in args.env_file.read_text().splitlines() if line and not line.startswith("#"))}
    base = os.getenv("BUSINESS_API_URL", "http://127.0.0.1:" + env.get("API_PORT", "4000"))
    parsed = urllib.parse.urlsplit(base)
    assert parsed.hostname in {"localhost", "127.0.0.1"} and not parsed.username, "Local synthetic stack only"
    requester, reviewer, service = (
        env[k]
        for k in ["DEV_REQUESTER_TOKEN", "DEV_REVIEWER_TOKEN", "INTERNAL_SERVICE_TOKEN"]
    )

    def call(path, *, token=requester, data=None, key=None, expected=None):
        headers = {"Authorization": "Bearer " + token, "Content-Type": "application/json"}
        if key:
            headers["Idempotency-Key"] = key
        request = urllib.request.Request(base + path, headers=headers, data=json.dumps(data).encode() if data is not None else None)
        try:
            with urllib.request.urlopen(request, timeout=20) as response:
                if expected:
                    assert response.status == expected
                body = response.read()
                return json.loads(body) if body else None
        except urllib.error.HTTPError as error:
            if error.code == expected:
                return None
            raise RuntimeError("HTTP " + str(error.code) + " for " + path) from None

    def wait_attempt(instance_id, previous=None):
        until = time.monotonic() + 330
        while time.monotonic() < until:
            instance = call("/api/v1/workflow-instances/" + instance_id)
            step = next(s for s in instance["steps"] if s["id"] == instance["currentStepId"])
            attempts = sorted(step["attempts"], key=lambda a: a["number"])
            attempt = attempts[-1]
            if attempt["id"] != previous and attempt["state"] == "WAITING_REVIEW":
                return call("/api/v1/attempts/" + attempt["id"])
            assert attempt["state"] not in {"FAILED", "CANCELLED"}, "AI attempt failed; inspect safe machine code"
            time.sleep(1)
        raise RuntimeError("AI step did not become review ready within its bounded deadline")

    results = []
    for ticket in tickets:
        project, ticket_id = "project-" + ticket["project"].lower(), "v12:" + ticket["id"]
        detail = call("/api/v1/projects/" + project + "/tickets/" + urllib.parse.quote(ticket_id, safe=""))
        instance = detail.get("workflow") or call("/api/v1/tickets/" + urllib.parse.quote(ticket_id, safe="") + "/workflow-instances", data={}, key="ai-mvp-demo:" + ticket_id)
        attempt = wait_attempt(instance["id"])
        result = attempt["result"]
        assert result["contractVersion"] == "step-result.v2" and result.get("analysis"), "Requires broker SDLC worker, not synthetic business executor"
        analysis = result["analysis"]
        assert analysis["businessDecision"] is None and analysis["report"]["requires_human_review"] is True
        assert set(result["documents"]) == {"input", "output", "review"}
        for kind, filename in [("input", "Input.md"), ("output", "Output.md"), ("review", "Review-Package.md")]:
            digest = "sha256:" + hashlib.sha256(result["documents"][kind].encode()).hexdigest()
            assert analysis["manifest"]["files"][filename]["contentHash"] == digest
        internal = "/internal/v2/projects/" + project + "/attempts/" + attempt["id"] + "/results"
        duplicate = call(internal, token=service, data=result)
        assert duplicate["duplicate"] is True
        refreshed = call("/api/v1/attempts/" + attempt["id"])
        assert refreshed["review"]["id"] == attempt["review"]["id"]
        if args.exercise_rework and not results:
            review = call("/api/v1/review-requests/" + attempt["review"]["id"], token=requester)
            decision = {
                "decision": "REQUEST_REWORK", "expectedRequestVersion": review["version"],
                "expectedTargetHash": review["targetHash"], "checklistVersionId": review["checklistVersionId"],
                "checklistResults": {c: True for c in review["checklist"]["criteria"]},
                "feedback": "Synthetic test: add explicit DNS verification and identify missing evidence.",
                "reasonCodes": ["INSUFFICIENT_EVIDENCE"], "requiredChanges": ["Add a read-only DNS verification step"],
            }
            path = "/api/v1/review-requests/" + review["id"] + "/decisions"
            call(path, token=requester, data=decision, key="self-review:" + attempt["id"], expected=403)
            call(path, token=reviewer, data=decision, key="rework:" + attempt["id"])
            call(path, token=reviewer, data=decision, key="stale:" + attempt["id"], expected=409)
            changed = wait_attempt(instance["id"], previous=attempt["id"])
            assert changed["result"]["documents"]["output"] != result["documents"]["output"]
            assert changed["result"]["analysis"]["report"]["change_summary"]
            assert call("/api/v1/attempts/" + attempt["id"])["result"] == result
        results.append({"wireframeRun": ticket["runId"], "ticketId": ticket_id, "instanceId": instance["id"], "attemptId": attempt["id"], "executionMode": result["executionMode"], "status": "WAITING_HUMAN_REVIEW"})
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps({"status": "PASS", "syntheticActors": True, "externalActions": 0, "runs": results}, indent=2) + "\n")
    print(json.dumps({"status": "PASS", "runs": len(results), "externalActions": 0}))


if __name__ == "__main__":
    main()
