#!/usr/bin/env bash
set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

# Load local overrides if present. Defaults preserve the original behavior.
if [ -f "$SCRIPT_DIR/.env" ]; then
    set -a
    # shellcheck disable=SC1091
    . "$SCRIPT_DIR/.env"
    set +a
fi

VENV_DIR="$SCRIPT_DIR/.venv"
HOST="${LOKARTA_HOST:-127.0.0.1}"
BACKEND_PORT="${LOKARTA_PORT:-8000}"
FRONTEND_PORT="${LOKARTA_FRONTEND_PORT:-5173}"

if [ ! -d "$VENV_DIR" ]; then
    echo "[-] Virtual environment not found at $VENV_DIR."
    echo "[+] Running ./install.sh to provision environment..."
    "$SCRIPT_DIR/install.sh"
fi

mkdir -p "$SCRIPT_DIR/tmp"

# Helper for cleanup on exit
BACKEND_PID=""
FRONTEND_PID=""

cleanup() {
    echo ""
    echo "=== Shutting down Lokarta services ==="
    if [ -n "$FRONTEND_PID" ] && kill -0 "$FRONTEND_PID" 2>/dev/null; then
        echo "[+] Stopping frontend server (PID $FRONTEND_PID)..."
        kill "$FRONTEND_PID" 2>/dev/null || true
    fi
    if [ -n "$BACKEND_PID" ] && kill -0 "$BACKEND_PID" 2>/dev/null; then
        echo "[+] Stopping backend server (PID $BACKEND_PID)..."
        kill "$BACKEND_PID" 2>/dev/null || true
    fi
    wait 2>/dev/null || true
    echo "[+] All services stopped."
}

trap cleanup INT TERM EXIT

echo "=== [Lokarta] Starting Lokarta Application Environment ==="

# 1. Start FastAPI Backend
if [ -f "$SCRIPT_DIR/backend/main.py" ]; then
    APP_MODULE="backend.main:app"

    echo "[+] Launching FastAPI backend on http://$HOST:$BACKEND_PORT..."
    "$VENV_DIR/bin/uvicorn" "$APP_MODULE" --host "$HOST" --port "$BACKEND_PORT" --reload > "$SCRIPT_DIR/tmp/backend.log" 2>&1 &
    BACKEND_PID=$!
    echo "[+] Backend started (PID $BACKEND_PID, logs: tmp/backend.log)"
else
    echo "[-] Error: backend/main.py not found." >&2
    exit 1
fi

# 2. Start Frontend Dev Server
if [ -f "$SCRIPT_DIR/frontend/package.json" ]; then
    echo "[+] Launching Vite frontend server on http://$HOST:$FRONTEND_PORT..."
    (cd "$SCRIPT_DIR/frontend" && npm run dev > "$SCRIPT_DIR/tmp/frontend.log" 2>&1) &
    FRONTEND_PID=$!
    echo "[+] Frontend started (PID $FRONTEND_PID, logs: tmp/frontend.log)"
else
    echo "[-] Error: frontend/package.json not found." >&2
    exit 1
fi

echo ""
echo "=== Services are active ==="
echo "  - Backend API:    http://$HOST:$BACKEND_PORT (Docs: http://$HOST:$BACKEND_PORT/docs)"
echo "  - Frontend SPA:   http://$HOST:$FRONTEND_PORT"
echo "Press Ctrl+C to terminate all services."

# Wait for background processes
wait
