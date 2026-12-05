#!/usr/bin/env bash
# Instala kubectl, kind, helm, k6 y k9s en $BIN (por defecto ~/.local/bin), sin sudo, verificando el checksum de cada descarga.
# Funciona en Linux y en WSL2 (amd64 y arm64). Versiones probadas; cámbielas aquí si necesita otras.
set -euo pipefail

KUBECTL=v1.37.3; KIND=v0.33.0; HELM=v4.3.2; K6=v2.4.0; K9S=v0.51.0
BIN="${BIN:-$HOME/.local/bin}"

case "$(uname -m)" in
  x86_64) ARCH=amd64 ;;
  aarch64 | arm64) ARCH=arm64 ;;
  *) echo "Arquitectura no soportada: $(uname -m)" >&2; exit 1 ;;
esac

TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
mkdir -p "$BIN"; cd "$TMP"
get() { curl -fsSL --retry 3 -o "$2" "$1"; }

echo "kubectl $KUBECTL"
get "https://dl.k8s.io/release/$KUBECTL/bin/linux/$ARCH/kubectl" kubectl
echo "$(curl -fsSL "https://dl.k8s.io/release/$KUBECTL/bin/linux/$ARCH/kubectl.sha256")  kubectl" | sha256sum -c -

echo "kind $KIND"
get "https://github.com/kubernetes-sigs/kind/releases/download/$KIND/kind-linux-$ARCH" kind
curl -fsSL "https://github.com/kubernetes-sigs/kind/releases/download/$KIND/kind-linux-$ARCH.sha256sum" | sed "s/kind-linux-$ARCH/kind/" | sha256sum -c -

echo "helm $HELM"
get "https://get.helm.sh/helm-$HELM-linux-$ARCH.tar.gz" helm.tgz
echo "$(curl -fsSL "https://get.helm.sh/helm-$HELM-linux-$ARCH.tar.gz.sha256sum" | cut -d' ' -f1)  helm.tgz" | sha256sum -c -
tar xzf helm.tgz "linux-$ARCH/helm"

echo "k6 $K6"
get "https://github.com/grafana/k6/releases/download/$K6/k6-$K6-linux-$ARCH.tar.gz" k6.tgz
curl -fsSL "https://github.com/grafana/k6/releases/download/$K6/k6-$K6-checksums.txt" | grep "k6-$K6-linux-$ARCH.tar.gz\$" | sed "s/k6-$K6-linux-$ARCH.tar.gz/k6.tgz/" | sha256sum -c -
tar xzf k6.tgz "k6-$K6-linux-$ARCH/k6"

echo "k9s $K9S"
get "https://github.com/derailed/k9s/releases/download/$K9S/k9s_Linux_$ARCH.tar.gz" k9s.tgz
curl -fsSL "https://github.com/derailed/k9s/releases/download/$K9S/checksums.sha256" | grep " k9s_Linux_$ARCH.tar.gz\$" | sed "s/k9s_Linux_$ARCH.tar.gz/k9s.tgz/" | sha256sum -c -
tar xzf k9s.tgz k9s

install -m755 kubectl kind "linux-$ARCH/helm" "k6-$K6-linux-$ARCH/k6" k9s "$BIN/"
echo "Listo en $BIN. Asegúrese de que esté en el PATH: export PATH=\"$BIN:\$PATH\""
