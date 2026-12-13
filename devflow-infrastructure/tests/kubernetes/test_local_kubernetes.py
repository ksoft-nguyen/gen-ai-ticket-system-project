"""Render the real Helm chart and check local lifecycle/security contracts."""
import importlib.util
import json
from pathlib import Path
import shutil
import stat
import subprocess
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

import yaml

ROOT = Path(__file__).resolve().parents[2]
CHART = ROOT / "helm/devflow-platform"
HELM = str(ROOT / ".tools/bin/helm") if (ROOT / ".tools/bin/helm").exists() else shutil.which("helm")
spec = importlib.util.spec_from_file_location("local_k8s", ROOT / "scripts/local-k8s.py")
local = importlib.util.module_from_spec(spec)
spec.loader.exec_module(local)


class LocalKubernetes(unittest.TestCase):
    def render(self, *overrides, profile=True, success=True):
        args = [HELM, "template", "devflow", str(CHART)]
        if profile:
            args += ["-f", str(CHART / "values-local.yaml")]
        for value in overrides:
            args += ["--set", value]
        result = subprocess.run(args, capture_output=True, text=True)
        if not success:
            self.assertNotEqual(result.returncode, 0)
            return result.stderr
        self.assertEqual(result.returncode, 0, result.stderr)
        return [row for row in yaml.safe_load_all(result.stdout) if row]

    def test_stages_gate_apps_on_database_initialization(self):
        dependencies = self.render("local.stage=dependencies")
        self.assertEqual(sum(r["kind"] == "StatefulSet" for r in dependencies), 5)
        self.assertFalse(any(r["kind"] in {"Deployment", "Job"} for r in dependencies))
        data = self.render("local.stage=data")
        jobs = [r for r in data if r["kind"] == "Job"]
        self.assertEqual(len(jobs), 1)
        pod = jobs[0]["spec"]["template"]["spec"]
        self.assertEqual([r["name"] for r in pod["initContainers"]], ["bootstrap", "liquibase", "verify-catalog"])
        self.assertEqual(pod["containers"][0]["envFrom"], [{"secretRef": {"name": "devflow-seed"}}])
        self.assertFalse(any(r["kind"] == "Deployment" for r in data))
        applications = self.render()
        self.assertEqual(sum(r["kind"] == "Deployment" for r in applications), 8)

    def test_retains_volumes_and_disables_pod_api_credentials(self):
        resources = self.render()
        for resource in resources:
            if resource["kind"] == "StatefulSet":
                self.assertEqual(resource["spec"]["persistentVolumeClaimRetentionPolicy"]["whenDeleted"], "Retain")
            if resource["kind"] in {"Deployment", "StatefulSet", "Job"}:
                pod = resource["spec"]["template"]["spec"]
                self.assertFalse(pod["automountServiceAccountToken"])
                self.assertTrue(pod["securityContext"]["runAsNonRoot"])
        evidence = next(r for r in resources if r["kind"] == "PersistentVolumeClaim")
        self.assertEqual(evidence["metadata"]["annotations"]["helm.sh/resource-policy"], "keep")
        self.assertEqual(evidence["metadata"]["name"], "business-api-data")

    def test_network_policy_has_both_sides_of_required_connections(self):
        policies = [r for r in self.render() if r["kind"] == "NetworkPolicy"]
        default = next(p for p in policies if p["metadata"]["name"] == "default-deny")
        self.assertEqual(default["spec"]["policyTypes"], ["Ingress", "Egress"])
        postgres = next(p for p in policies if p["metadata"]["name"] == "connection-2-ingress")
        self.assertEqual(postgres["spec"]["podSelector"]["matchLabels"]["app"], "postgres")
        self.assertEqual(postgres["spec"]["ingress"][0]["ports"][0]["port"], 5432)
        self.assertTrue(any(p["metadata"]["name"] == "connection-2-egress" for p in policies))
        self.assertFalse(any(p["metadata"]["name"] == "ai-provider-https" for p in policies))

    def test_default_and_shared_profiles_do_not_enable_local_shortcuts(self):
        self.assertFalse(any(r["kind"] in {"Deployment", "StatefulSet", "Job"} for r in self.render(profile=False)))
        error = self.render("deploymentMode=production", success=False)
        self.assertIn("local", error)
        error = self.render("dataRelease=data-v0.1.0", "workloads.web.enabled=true", "workloads.web.image=web:latest", profile=False, success=False)
        self.assertIn("immutable sha256", error)
        self.render("local.stage=invalid", success=False)

    def test_runtime_secrets_never_include_migration_or_root_passwords(self):
        names = ["INTERNAL_SERVICE_TOKEN", "DEV_REQUESTER_TOKEN", "DEV_REVIEWER_TOKEN", "DEV_ADMIN_TOKEN", "DEV_SUPPORT_TOKEN", "DEV_QA_TOKEN", "DEV_ENGINEER_TOKEN", "LOCAL_RABBITMQ_USER", "LOCAL_RABBITMQ_PASSWORD", "LOCAL_NEO4J_PASSWORD", "LOCAL_S3_ACCESS_KEY", "LOCAL_S3_SECRET_KEY", "LOCAL_POSTGRES_PASSWORD", "BUSINESS_DB_PASSWORD", "AI_DB_PASSWORD", "LIQUIBASE_MIGRATION_PASSWORD", "KNOWLEDGE_DB_PASSWORD", "SEED_DB_PASSWORD", "INTROSPECTOR_DB_PASSWORD", "EVAL_DB_PASSWORD"]
        values = {name: "synthetic-only-" + name for name in names}
        values["BUSINESS_DB_PASSWORD"] = "a@b:c/secret"
        secrets = local.secret_data(values)
        self.assertIn("a%40b%3Ac%2Fsecret", secrets["devflow-business"]["DATABASE_URL"])
        for name in ["devflow-business", "devflow-ai", "devflow-ingestion"]:
            encoded = json.dumps(secrets[name])
            self.assertNotIn(values["LOCAL_POSTGRES_PASSWORD"], encoded)
            self.assertNotIn(values["LIQUIBASE_MIGRATION_PASSWORD"], encoded)
            self.assertNotIn("devflow_migrator", encoded)
        self.assertEqual(set(secrets["devflow-seed"]), {"DATA_DATABASE_URL"})

    def test_local_helper_rejects_remote_contexts(self):
        cluster = local.LocalCluster(SimpleNamespace(context="some-context", cluster="devflow", namespace="devflow-local"))
        config = {"clusters": [{"cluster": {"server": "https://production.example.test:6443"}}]}
        with patch.object(cluster, "kubectl", return_value=json.dumps(config)):
            with self.assertRaisesRegex(RuntimeError, "loopback/local Docker"):
                cluster.guard_context()

    def test_private_files_do_not_leak_secrets_through_permissions(self):
        with tempfile.TemporaryDirectory() as directory:
            target = Path(directory) / "state/kubeconfig.yaml"
            local.private_file(target, "synthetic-test-content")
            self.assertEqual(stat.S_IMODE(target.stat().st_mode), 0o600)
            self.assertEqual(stat.S_IMODE(target.parent.stat().st_mode), 0o700)


if __name__ == "__main__":
    if not HELM:
        raise SystemExit("Helm required: make k8s-tools")
    unittest.main()
