#!/bin/sh
# PrepVault — one-command setup + start over your local network.
# Works on Linux and macOS. Only prerequisite: Python 3.10+.
#
#   ./start.sh
#
# Creates .venv, installs fastapi + uvicorn, starts the server on port 8000
# reachable from other devices on your wifi, and prints the URL to use.
# Stop with Ctrl+C.
set -e
cd "$(dirname "$0")"

# 1. Find Python -------------------------------------------------------------
PY=""
for c in python3 python; do
  if command -v "$c" >/dev/null 2>&1; then PY="$c"; break; fi
done
if [ -z "$PY" ]; then
  echo "Python 3 is not installed. Install it first:"
  echo "  Debian/Ubuntu:  sudo apt install python3 python3-venv"
  echo "  Fedora:         sudo dnf install python3"
  echo "  Arch:           sudo pacman -S python"
  exit 1
fi

if [ "$("$PY" -c 'import sys; print(1 if sys.version_info >= (3, 10) else 0)')" != "1" ]; then
  echo "PrepVault needs Python 3.10+ (found $("$PY" --version 2>&1))."
  exit 1
fi

# 2. Virtualenv + dependencies ------------------------------------------------
if [ ! -x .venv/bin/python ]; then
  echo "Creating .venv with $("$PY" --version 2>&1) ..."
  "$PY" -m venv .venv || {
    echo "venv creation failed. On Debian/Ubuntu you may need:"
    echo "  sudo apt install python3-venv"
    exit 1
  }
fi
echo "Installing dependencies (first run only, ~30s)..."
./.venv/bin/pip install -q -r requirements.txt

# 3. Figure out the LAN IP ------------------------------------------------------
IP=$(/usr/sbin/ip route get 1 2>/dev/null | awk '{for(i=1;i<=NF;i++) if($i=="src") print $(i+1)}' | head -1)
[ -z "$IP" ] && IP=$(hostname -I 2>/dev/null | awk '{print $1}')
[ -z "$IP" ] && IP=$(/usr/sbin/ipconfig getifaddr en0 2>/dev/null)

echo ""
echo "=============================================="
echo "  PrepVault is starting..."
echo "  This machine:   http://localhost:8000"
if [ -n "$IP" ]; then
  echo "  Your wifi:      http://$IP:8000"
else
  echo "  Your wifi:      http://<this machine's IP>:8000"
  echo "  (couldn't detect it: try 'hostname -I')"
fi
echo "=============================================="
echo "  If a firewall prompt appears, allow it (or: sudo ufw allow 8000/tcp)."
echo "  Stop with Ctrl+C. No auth — trusted home network only."
echo ""

exec ./.venv/bin/uvicorn main:app --host 0.0.0.0 --port 8000
