#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$root"
terraform fmt -recursive -check terraform
terraform -chdir=terraform/environments/dev init -backend=false -input=false
terraform -chdir=terraform/environments/dev validate
helm lint helm/devflow-platform -f helm/devflow-platform/values-dev.yaml
helm template devflow helm/devflow-platform -f helm/devflow-platform/values-dev.yaml >/dev/null
helm lint helm/devflow-platform -f helm/devflow-platform/values-local.yaml
helm template devflow helm/devflow-platform -f helm/devflow-platform/values-local.yaml >/dev/null
ansible-playbook -i ansible/inventories/local.yml ansible/playbooks/verify-hosts.yml --syntax-check
ansible-lint ansible/playbooks/
python3 tests/security/check_baseline.py

python3 tests/security/check_data_release.py
python3 tests/kubernetes/test_local_kubernetes.py
