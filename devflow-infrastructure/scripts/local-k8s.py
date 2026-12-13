#!/usr/bin/env python3
"""Build, initialize and inspect DevFlow in a dedicated local Kubernetes namespace."""
import argparse
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import shlex
import shutil
import subprocess
import sys
from urllib.parse import quote, urlparse

ROOT = Path(__file__).resolve().parents[1]
CHART = ROOT / "helm/devflow-platform"
STATE = ROOT / ".local/kubernetes"
SERVICES = ["business-api", "workflow-worker", "workspace-worker", "ai-api", "ai-worker", "ai-sdlc-worker", "ingestion-worker", "web", "data-tools", "liquibase"]
DEPENDENCIES = ["postgres", "rabbitmq", "object-store", "chroma", "neo4j"]
K3S_IMAGE = "rancher/k3s:v1.37.3-k3s1"


def run(command, *, capture=False, body=None, output=None):
    result = subprocess.run([str(v) for v in command], input=body, stdout=output if output is not None else subprocess.PIPE if capture else None, text=output is None, check=True)
    return result.stdout.strip() if capture else None


def command(name):
    local = ROOT / ".tools/bin" / name
    found = str(local) if local.exists() else shutil.which(name)
    if not found:
        raise RuntimeError(f"Missing {name}. Run make k8s-tools first.")
    return found


def private_file(path, content):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.parent.chmod(0o700)
    with open(path, "w", opener=lambda p, flags: os.open(p, flags, 0o600)) as stream:
        stream.write(content)
    path.chmod(0o600)


def compose(*args, capture=False):
    return run([command("docker"), "compose", "--env-file", ROOT / "docker/.env", "-f", ROOT / "docker/compose.yaml", "--profile", "migration", *args], capture=capture)


def settings():
    run([ROOT / "scripts/init-local-env.sh"])
    result = {}
    for line in (ROOT / "docker/.env").read_text().splitlines():
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        key, value = line.split("=", 1)
        parts = shlex.split(value, comments=True)
        result[key.strip()] = " ".join(parts)
    return result


def secret_data(env):
    def url(role, key, suffix=""):
        return f"postgresql://{role}:{quote(env[key], safe='')}@postgres:5432/devflow{suffix}"
    broker = f"amqp://{quote(env['LOCAL_RABBITMQ_USER'], safe='')}:{quote(env['LOCAL_RABBITMQ_PASSWORD'], safe='')}@rabbitmq:5672/"
    business = {key: env[key] for key in ["INTERNAL_SERVICE_TOKEN", "DEV_REQUESTER_TOKEN", "DEV_REVIEWER_TOKEN", "DEV_ADMIN_TOKEN", "DEV_SUPPORT_TOKEN", "DEV_QA_TOKEN", "DEV_ENGINEER_TOKEN"]}
    business.update(DATABASE_URL=url("business_user", "BUSINESS_DB_PASSWORD", "?schema=business"), RABBITMQ_URL=broker)
    ai = {"AI_DATABASE_URL": url("ai_user", "AI_DB_PASSWORD", "?options=-csearch_path%3Dai"), "RABBITMQ_URL": broker, "INTERNAL_SERVICE_TOKEN": env["INTERNAL_SERVICE_TOKEN"], "AWS_ACCESS_KEY_ID": env["LOCAL_S3_ACCESS_KEY"], "AWS_SECRET_ACCESS_KEY": env["LOCAL_S3_SECRET_KEY"], "DEVFLOW_AI_NEO4J_PASSWORD": env["LOCAL_NEO4J_PASSWORD"]}
    return {
        "devflow-postgres": {"POSTGRES_PASSWORD": env["LOCAL_POSTGRES_PASSWORD"]},
        "devflow-rabbitmq": {"RABBITMQ_DEFAULT_USER": env["LOCAL_RABBITMQ_USER"], "RABBITMQ_DEFAULT_PASS": env["LOCAL_RABBITMQ_PASSWORD"]},
        "devflow-object-store": {"AWS_ACCESS_KEY_ID": env["LOCAL_S3_ACCESS_KEY"], "AWS_SECRET_ACCESS_KEY": env["LOCAL_S3_SECRET_KEY"]},
        "devflow-chroma": {},
        "devflow-neo4j": {"NEO4J_AUTH": "neo4j/" + env["LOCAL_NEO4J_PASSWORD"]},
        "devflow-business": business,
        "devflow-ai": ai,
        "devflow-ingestion": {"KNOWLEDGE_DATABASE_URL": url("knowledge_user", "KNOWLEDGE_DB_PASSWORD")},
        "devflow-bootstrap": {"BOOTSTRAP_DATABASE_URL": url("devflow_admin", "LOCAL_POSTGRES_PASSWORD"), **{key: env[key] for key in ["BUSINESS_DB_PASSWORD", "AI_DB_PASSWORD", "LIQUIBASE_MIGRATION_PASSWORD", "KNOWLEDGE_DB_PASSWORD", "SEED_DB_PASSWORD", "INTROSPECTOR_DB_PASSWORD", "EVAL_DB_PASSWORD"]}},
        "devflow-migration": {"LIQUIBASE_COMMAND_URL": "jdbc:postgresql://postgres:5432/devflow", "LIQUIBASE_COMMAND_USERNAME": "devflow_migrator", "LIQUIBASE_COMMAND_PASSWORD": env["LIQUIBASE_MIGRATION_PASSWORD"]},
        "devflow-catalog": {"DATA_DATABASE_URL": url("devflow_introspector", "INTROSPECTOR_DB_PASSWORD")},
        "devflow-seed": {"DATA_DATABASE_URL": url("devflow_seed", "SEED_DB_PASSWORD")},
    }


class LocalCluster:
    def __init__(self, args):
        self.args = args
        self.context = args.context or "k3d-" + args.cluster
        self.kubeconfig = None if args.context else STATE / "kubeconfig.yaml"

    def kube_flags(self):
        return (["--kubeconfig", self.kubeconfig] if self.kubeconfig else [])

    def kubectl(self, *args, capture=False, body=None, output=None):
        return run([command("kubectl"), *self.kube_flags(), "--context", self.context, "--namespace", self.args.namespace, *args], capture=capture, body=body, output=output)

    def helm(self, *args):
        run([command("helm"), *self.kube_flags(), "--kube-context", self.context, "--namespace", self.args.namespace, *args])

    def guard_context(self):
        if self.kubeconfig and not self.kubeconfig.exists():
            raise RuntimeError("Create the local cluster with make k8s-create first.")
        cfg = json.loads(self.kubectl("config", "view", "--minify", "-o", "json", capture=True))
        host = urlparse(cfg["clusters"][0]["cluster"]["server"]).hostname
        if host not in {"127.0.0.1", "localhost", "::1", "kubernetes.docker.internal"}:
            raise RuntimeError("The local helper requires a loopback/local Docker API server. Use the explicit Helm commands in the runbook for another context.")
        if not self.args.namespace.startswith("devflow-"):
            raise RuntimeError("Use a dedicated devflow-* namespace for local synthetic data.")

    def create(self):
        if self.args.context:
            self.guard_context()
            return
        clusters = json.loads(run([command("k3d"), "cluster", "list", "-o", "json"], capture=True))
        existing = next((c for c in clusters if c["name"] == self.args.cluster), None)
        if not existing:
            print("Creating an isolated K3s cluster; Docker Compose volumes are separate.", flush=True)
            run([command("k3d"), "cluster", "create", self.args.cluster, "--servers", "1", "--agents", "0", "--servers-memory", "4g", "--image", K3S_IMAGE, "--api-port", "127.0.0.1:6550", "--kubeconfig-update-default=false", "--kubeconfig-switch-context=false", "--k3s-arg", "--disable=traefik,servicelb@server:0", "--wait", "--timeout", "180s"])
        else:
            run([command("k3d"), "cluster", "start", self.args.cluster, "--wait", "--timeout", "180s"])
        private_file(STATE / "kubeconfig.yaml", run([command("k3d"), "kubeconfig", "get", self.args.cluster], capture=True) + "\n")
        self.guard_context()
        self.kubectl("wait", "--for=condition=Ready", "nodes", "--all", "--timeout=120s")

    def build(self):
        settings()
        compose("build", *SERVICES)
        config = json.loads(compose("config", "--format", "json", capture=True))
        images, manifest = {}, {}
        for service in [*SERVICES, *DEPENDENCIES]:
            source = config["services"][service]["image"]
            inspected = subprocess.run([command("docker"), "image", "inspect", source, "--format", "{{.Id}}"], capture_output=True, text=True)
            if inspected.returncode:
                run([command("docker"), "pull", source])
                image_id = run([command("docker"), "image", "inspect", source, "--format", "{{.Id}}"], capture=True)
            else:
                image_id = inspected.stdout.strip()
            repository = source.split("@", 1)[0]
            if ":" in repository.rsplit("/", 1)[-1]:
                repository = repository.rsplit(":", 1)[0]
            tag = repository + ":k8s-" + image_id.split(":")[1][:12]
            run([command("docker"), "tag", source, tag])
            images[service] = tag
            manifest[service] = {"source": source, "image": tag, "imageId": image_id}
        overrides = {
            "workloads": {name: {"image": images[name]} for name in SERVICES if name not in {"data-tools", "liquibase"}},
            "localData": {"toolsImage": images["data-tools"], "migrationImage": images["liquibase"]},
            "dependencies": {"postgres": {"image": images["postgres"]}, "rabbitmq": {"image": images["rabbitmq"]}, "objectStore": {"image": images["object-store"]}, "chroma": {"image": images["chroma"]}, "neo4j": {"image": images["neo4j"]}},
        }
        private_file(STATE / "images.json", json.dumps(overrides, indent=2) + "\n")
        private_file(STATE / "image-manifest.json", json.dumps(manifest, indent=2) + "\n")
        print("Built content-tagged local images; no credentials were written to Helm values.", flush=True)

    def load(self):
        if self.args.context:
            raise RuntimeError("Load/push images for your chosen runtime using the runbook; k3d image import is for the managed cluster.")
        manifest = json.loads((STATE / "image-manifest.json").read_text())
        arch = self.kubectl("get", "node", "k3d-" + self.args.cluster + "-server-0", "-o", "jsonpath={.status.nodeInfo.architecture}", capture=True)
        archive = STATE / "images.tar"
        run([command("docker"), "image", "save", "--platform", "linux/" + arch, "--output", archive, *[v["image"] for v in manifest.values()]])
        run([command("k3d"), "image", "import", archive, "--cluster", self.args.cluster, "--mode", "direct"])
        imported = run([command("docker"), "exec", "k3d-" + self.args.cluster + "-server-0", "ctr", "-n", "k8s.io", "images", "list", "-q"], capture=True).splitlines()
        for item in manifest.values():
            name = "docker.io/" + ("library/" if "/" not in item["image"] else "") + item["image"]
            if name not in imported:
                raise RuntimeError("Image import did not install " + name)
        archive.unlink()
        print("Verified all local images in the K3s container runtime.", flush=True)

    def secrets(self):
        self.guard_context()
        found = self.kubectl("get", "namespace", self.args.namespace, "--ignore-not-found", "-o", "json", capture=True)
        if found and json.loads(found).get("metadata", {}).get("labels", {}).get("devflow.local/environment") != "local":
            raise RuntimeError("Refusing to overwrite an existing namespace without the devflow.local/environment=local ownership label.")
        self.kubectl("apply", "-f", "-", body=json.dumps({"apiVersion": "v1", "kind": "Namespace", "metadata": {"name": self.args.namespace, "labels": {"devflow.local/environment": "local"}}}))
        for name, values in secret_data(settings()).items():
            self.kubectl("apply", "-f", "-", body=json.dumps({"apiVersion": "v1", "kind": "Secret", "metadata": {"name": name, "namespace": self.args.namespace}, "type": "Opaque", "stringData": values}))
        fixtures = ROOT.parent / "devflow-data-platform/datasets/synthetic/graph-fixtures"
        manifest = run([command("kubectl"), *self.kube_flags(), "--context", self.context, "--namespace", self.args.namespace, "create", "configmap", "devflow-graph-fixtures", "--from-file=nodes.jsonl=" + str(fixtures / "nodes.jsonl"), "--from-file=relationships.jsonl=" + str(fixtures / "relationships.jsonl"), "--dry-run=client", "-o", "yaml"], capture=True)
        self.kubectl("apply", "-f", "-", body=manifest)

    def deploy(self):
        self.secrets()
        if not (STATE / "images.json").exists():
            raise RuntimeError("Build images first (make k8s-build).")
        run_id = datetime.now(timezone.utc).strftime("%Y%m%d%H%M%S")
        for stage in ["dependencies", "data", "applications"]:
            print(f"Helm stage: {stage}", flush=True)
            self.helm("upgrade", "--install", self.args.release, CHART, "-f", CHART / "values-local.yaml", "-f", STATE / "images.json", "--set", "local.stage=" + stage, "--set", "localData.runId=" + run_id, "--wait=legacy", "--wait-for-jobs", "--timeout", "8m", "--history-max", "5")
        self.status()

    def status(self):
        self.guard_context()
        self.kubectl("get", "deployments,statefulsets,pods,services,pvc,jobs")

    def test(self):
        self.guard_context()
        self.helm("test", self.args.release, "--logs", "--timeout", "5m")

    def forward(self):
        self.guard_context()
        ports = {"web": (8081, 8080), "business-api": (4001, 4000), "ai-api": (8001, 8000), "rabbitmq": (15673, 15672), "postgres": (5433, 5432), "chroma": (8002, 8000), "neo4j": (7687, 7687), "neo4j-browser": (7474, 7474)}
        service = "neo4j" if self.args.service == "neo4j-browser" else self.args.service
        host, target = ports[self.args.service]
        self.kubectl("port-forward", "--address", "127.0.0.1", "service/" + service, f"{self.args.port or host}:{target}")

    def k9s(self):
        self.guard_context()
        os.environ.setdefault("TERM", "xterm-256color")
        run([command("k9s"), *self.kube_flags(), "--context", self.context, "--namespace", self.args.namespace, "--readonly"])

    def backup(self):
        self.guard_context()
        target = ROOT / ".local/backups" / ("k8s-" + datetime.now(timezone.utc).strftime("%Y%m%d%H%M%S") + ".dump")
        target.parent.mkdir(parents=True, exist_ok=True)
        target.parent.chmod(0o700)
        with open(target, "xb", opener=lambda p, flags: os.open(p, flags, 0o600)) as stream:
            self.kubectl("exec", "statefulset/postgres", "--", "pg_dump", "-U", "devflow_admin", "-d", "devflow", "--format=custom", output=stream)
        print(f"Saved database backup: {target}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["create", "build", "load", "secrets", "deploy", "up", "status", "test", "forward", "k9s", "backup", "stop", "start"])
    parser.add_argument("--cluster", default="devflow")
    parser.add_argument("--namespace", default="devflow-local")
    parser.add_argument("--release", default="devflow")
    parser.add_argument("--context", help="Explicit existing local context; otherwise use an isolated k3d kubeconfig")
    parser.add_argument("--service", choices=["web", "business-api", "ai-api", "rabbitmq", "postgres", "chroma", "neo4j", "neo4j-browser"], default="web")
    parser.add_argument("--port", type=int)
    args = parser.parse_args()
    cluster = LocalCluster(args)
    try:
        if args.action == "up":
            cluster.build()
            cluster.create()
            cluster.load()
            cluster.deploy()
            cluster.test()
        elif args.action in {"stop", "start"}:
            if args.context:
                raise RuntimeError("Start/stop is only supported for the managed k3d cluster.")
            run([command("k3d"), "cluster", args.action, args.cluster])
        else:
            getattr(cluster, args.action)()
    except KeyboardInterrupt:
        print("Interrupted.", file=sys.stderr)
        return 130
    except (RuntimeError, FileNotFoundError, subprocess.CalledProcessError) as error:
        print(f"Local Kubernetes operation failed: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
