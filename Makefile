# yuzu : construire et déployer le serveur (qui sert aussi la webapp) avec Docker.

COMPOSE ?= docker compose

.DEFAULT_GOAL := help
.PHONY: help build up down logs status test

help:  ## Affiche cette aide
	@grep -E '^[a-z.]+:.*## ' $(MAKEFILE_LIST) | awk -F ':.*## ' '{printf "  make %-8s %s\n", $$1, $$2}'

.env:  ## Crée la configuration, avec ton utilisateur comme propriétaire des fichiers
	@sed -e "s/^YUZU_UID=.*/YUZU_UID=$$(id -u)/" \
	     -e "s/^YUZU_GID=.*/YUZU_GID=$$(id -g)/" .env.example > .env
	@echo ".env créé"

data:
	@mkdir -p data

build: .env  ## Construit l'image Docker (webapp + serveur)
	$(COMPOSE) build

up: .env data  ## Construit l'image et (re)démarre le conteneur
	$(COMPOSE) up -d --build --remove-orphans
	@$(COMPOSE) ps
	@port=$$($(COMPOSE) port yuzu 8000) && echo "yuzu : http://$$(hostname):$${port##*:}"

down:  ## Arrête et supprime le conteneur ; ./data n'est pas touché
	$(COMPOSE) down

logs:  ## Suit les logs du serveur
	$(COMPOSE) logs -f

status:  ## Affiche l'état du conteneur
	@$(COMPOSE) ps

test:  ## Lance les tests du serveur et de la webapp (hors Docker)
	cd server && { [ -x .venv/bin/pytest ] || { python3 -m venv .venv && .venv/bin/pip install -q -e '.[test]'; }; } && .venv/bin/pytest -q
	cd web && { [ -d node_modules ] || npm ci; } && npm test && npm run check
