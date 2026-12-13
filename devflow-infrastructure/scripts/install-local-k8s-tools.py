#!/usr/bin/env python3
"""Install checksum-verified local CLIs inside this checkout; no sudo or shell profiles."""
import hashlib
import io
import json
import os
import platform
from pathlib import Path
import tarfile
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
VERSIONS = {"helm": "v4.3.3", "kubectl": "v1.37.3", "k3d": "v5.9.0", "k9s": "v0.60.0"}


def download(url):
    with urllib.request.urlopen(url, timeout=120) as response:
        return response.read()


def install():
    system = platform.system().lower()
    arch = {"arm64": "arm64", "aarch64": "arm64", "x86_64": "amd64", "AMD64": "amd64"}.get(platform.machine())
    if system not in {"darwin", "linux"} or not arch:
        raise SystemExit("Use macOS/Linux on arm64 or amd64, or install these tools with your package manager.")
    directory = ROOT / ".tools/bin"
    directory.mkdir(parents=True, exist_ok=True)
    metadata = directory.parent / "kubernetes-tools.json"
    prior = json.loads(metadata.read_text()) if metadata.exists() else {}
    for name, version in VERSIONS.items():
        target = directory / name
        recorded = prior.get(name, {})
        if target.exists() and recorded.get("version") == version and recorded.get("binary_sha256") == hashlib.sha256(target.read_bytes()).hexdigest():
            print(f"{name} {version}: already verified", flush=True)
            continue
        if name == "helm":
            filename = f"helm-{version}-{system}-{arch}.tar.gz"
            url = f"https://get.helm.sh/{filename}"
            checksum_url = url + ".sha256sum"
        elif name == "kubectl":
            filename = "kubectl"
            url = f"https://dl.k8s.io/release/{version}/bin/{system}/{arch}/kubectl"
            checksum_url = url + ".sha256"
        elif name == "k3d":
            filename = f"k3d-{system}-{arch}"
            prefix = f"https://github.com/k3d-io/k3d/releases/download/{version}"
            url, checksum_url = prefix + "/" + filename, prefix + "/checksums.txt"
        else:
            filename = f"k9s_{system.title()}_{arch}.tar.gz"
            prefix = f"https://github.com/derailed/k9s/releases/download/{version}"
            url, checksum_url = prefix + "/" + filename, prefix + "/checksums.sha256"
        print(f"Downloading {name} {version} ({system}/{arch})", flush=True)
        checksums = download(checksum_url).decode().splitlines()
        expected = next((line.split()[0] for line in checksums if len(line.split()) == 1 or Path(line.split()[-1].lstrip("*")).name == filename), None)
        payload = download(url)
        actual = hashlib.sha256(payload).hexdigest()
        if not expected or actual != expected:
            raise SystemExit(f"Checksum verification failed for {name}")
        binary = payload
        if filename.endswith(".tar.gz"):
            with tarfile.open(fileobj=io.BytesIO(payload), mode="r:gz") as archive:
                member = next(m for m in archive.getmembers() if m.isfile() and Path(m.name).name == name)
                binary = archive.extractfile(member).read()
        temporary = target.with_suffix(".download")
        temporary.write_bytes(binary)
        temporary.chmod(0o755)
        os.replace(temporary, target)
        prior[name] = {"version": version, "source": url, "archive_sha256": actual, "binary_sha256": hashlib.sha256(binary).hexdigest()}
        metadata.write_text(json.dumps(prior, indent=2) + "\n")
        print(f"Installed {name} {version}", flush=True)
    print(f'Use: export PATH="{directory}:$PATH"')


if __name__ == "__main__":
    install()
