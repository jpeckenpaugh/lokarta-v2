# Lokarta developer entry points.
#
# Both editions are first-class:
#   - browser-edition/            static, zero-backend edition
#   - frontend/ + backend/        Vite SPA + FastAPI/SQLite edition

PYTHON ?= .venv/bin/python
PYTEST ?= .venv/bin/pytest
NPM ?= npm

.PHONY: help setup test test-backend test-frontend test-browser build run run-browser docker-up docker-down

help:
	@echo "Lokarta targets:"
	@echo "  make setup         Provision .venv, install pinned Python deps, npm ci"
	@echo "  make test          Run pytest + vitest + node:test + frontend build"
	@echo "  make test-backend  Run the FastAPI pytest suite"
	@echo "  make test-frontend Run the frontend vitest suite"
	@echo "  make test-browser  Run the browser-edition node:test suite"
	@echo "  make build         Type-check and build the frontend"
	@echo "  make run           Start backend + frontend dev servers"
	@echo "  make run-browser   Serve the static browser edition"
	@echo "  make docker-up     Build and start the Docker Compose stack"
	@echo "  make docker-down   Stop the Docker Compose stack"

setup:
	./install.sh

test: test-backend test-frontend test-browser build

test-backend:
	$(PYTEST) tests/test_backend.py -v

test-frontend:
	$(NPM) --prefix frontend test

test-browser:
	node --test browser-edition/tests/engine.test.mjs

build:
	$(NPM) --prefix frontend run build

run:
	./run.sh

run-browser:
	./run-browser.sh

docker-up:
	docker compose up --build

docker-down:
	docker compose down
