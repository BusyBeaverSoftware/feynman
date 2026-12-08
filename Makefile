# The gate (spec: Tooling » Lint, format and typecheck gate). `make check` must pass before every commit.
CARGO_MANIFEST := --manifest-path src-tauri/Cargo.toml

.PHONY: check fast-check format hooks dev smoke

check: fast-check
	cargo clippy $(CARGO_MANIFEST) --all-targets -- -D warnings
	npm test
	cargo test $(CARGO_MANIFEST)

# The fast half, also run by the pre-commit hook: format, lint, typecheck.
fast-check:
	npx prettier --check .
	npx eslint .
	npx tsc --noEmit
	cargo fmt $(CARGO_MANIFEST) --check

format:
	npx prettier --write .
	cargo fmt $(CARGO_MANIFEST)

# Builds the app and runs it in a private invisible KWin session: window, sizes, data dir, screenshot.
smoke:
	scripts/app-smoke.sh $(SMOKE_OUT)

hooks:
	ln -sf ../../scripts/pre-commit .git/hooks/pre-commit
	@echo "pre-commit hook installed"

dev:
	npm run tauri dev
