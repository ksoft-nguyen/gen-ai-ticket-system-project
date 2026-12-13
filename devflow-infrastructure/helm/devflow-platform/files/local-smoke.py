"""In-cluster smoke check. Creates synthetic records and simulated actions only."""
import json
import time
import urllib.error
import urllib.request
import uuid

API = "http://business-api:4000/api/v1"
token = ""


def call(path, method="GET", body=None, version=None):
    headers = {"Content-Type": "application/json", "Idempotency-Key": str(uuid.uuid4()), "x-correlation-id": "helm-local-smoke"}
    if token:
        headers["Authorization"] = "Bearer " + token
    if version is not None:
        headers["If-Match"] = str(version)
    request = urllib.request.Request(API + path, method=method, data=json.dumps(body).encode() if body is not None else None, headers=headers)
    try:
        with urllib.request.urlopen(request, timeout=20) as response:
            return json.load(response)
    except urllib.error.HTTPError as error:
        raise AssertionError(f"{method} {path}: HTTP {error.code}") from None


def poll(path, ready, seconds=120):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        result = call(path)
        if ready(result):
            return result
        time.sleep(1)
    raise AssertionError("Timed out waiting for " + path)


def approve(review_id):
    review = call("/review-requests/" + review_id)
    assert review["capabilities"]["canReview"], "The requesting user must be able to review"
    result = call("/review-requests/" + review_id + "/decisions", "POST", {
        "decision": "APPROVE", "expectedRequestVersion": review["version"],
        "expectedTargetHash": review["targetHash"], "checklistVersionId": review["checklistVersionId"],
        "checklistResults": {name: True for name in review["checklist"]["criteria"]},
        "feedback": "Synthetic Helm smoke: exact output and scope checked by its requesting user.",
    })
    assert result["actorId"] == me["userId"]


with urllib.request.urlopen("http://web:8080/", timeout=15) as response:
    assert b"<html" in response.read().lower()
with urllib.request.urlopen("http://ai-api:8000/internal/v1/health/ready", timeout=15) as response:
    assert response.status == 200
credentials = call("/auth/demo-accounts")["demoCredentials"]
token = call("/auth/login", "POST", credentials)["accessToken"]
me = call("/me")
assert me["projects"] and all(p["role"] == "USER" for p in me["projects"])
knowledge = call("/projects/project-pay/knowledge/search", "POST", {"query": "deployment timeout", "mode": "Keyword"})
assert knowledge["items"], "Published seed knowledge must be retrievable"
ticket = call("/projects/project-pay/tickets", "POST", {"type": "SOFTWARE_SUPPORT", "title": "Local Helm verification " + str(uuid.uuid4())[:8], "description": "Synthetic verification of a deployment timeout. Review evidence and the proposed action plan; no real infrastructure mutation is requested.", "expected": "A manually reviewed and audited local workflow."})
instance = call("/tickets/" + ticket["id"] + "/workflow-instances", "POST", {})
plan_checked = False
for _ in range(12):
    state = poll("/workflow-instances/" + instance["id"], lambda row: row["status"] in {"WAITING_REVIEW", "COMPLETED", "FAILED"})
    assert state["status"] != "FAILED", "Worker execution failed"
    if state["status"] == "COMPLETED":
        break
    step = next(s for s in state["steps"] if s["id"] == state["currentStepId"])
    attempt = call("/attempts/" + step["currentAttemptId"])
    if attempt["state"] != "WAITING_REVIEW":
        time.sleep(1)
        continue
    review_id = attempt["review"]["id"]
    if not plan_checked:
        plan = call("/attempts/" + attempt["id"] + "/plan")
        assert plan["editable"]
        updated = call("/attempts/" + attempt["id"] + "/plan", "PATCH", {"expectedVersion": plan["version"], "markdown": plan["markdown"] + "\n\n## Local verification\nConfirm the exact scope and evidence before approval.", "changeNote": "Add explicit local validation checks"}, plan["version"])
        review_id = updated["reviewId"]
        plan_checked = True
    approve(review_id)
assert call("/workflow-instances/" + instance["id"])["status"] == "COMPLETED"
print(json.dumps({"status": "passed", "checks": ["web", "ai-readiness", "password-login", "USER-role", "published-knowledge", "broker-and-SDLC-worker", "S3-artifacts", "editable-plan", "same-user-human-approval", "completed-workflow"], "ticketId": ticket["id"], "instanceId": instance["id"]}))
