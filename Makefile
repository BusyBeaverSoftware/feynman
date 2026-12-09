# The gate (spec: Tooling » Lint, format and typecheck gate). `make check` must pass before every commit.
CARGO_MANIFEST := --manifest-path src-tauri/Cargo.toml

.PHONY: check fast-check format hooks dev piper deb lab-security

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

hooks:
	ln -sf ../../scripts/pre-commit .git/hooks/pre-commit
	@echo "pre-commit hook installed"

dev:
	npm run tauri dev

# The pinned Piper release, bundled by `deb`; not part of the gate.
piper:
	scripts/fetch-piper.sh

# The release .deb (spec: Tooling » Release and packaging); not part of the gate. The --config
# merge switches the identifier, and so the app-data directory, to com.feynman.app.
# The target directory is pinned so a CARGO_TARGET_DIR in the environment cannot move the artifact.
deb: export CARGO_TARGET_DIR := $(CURDIR)/src-tauri/target
deb: piper
	npm run tauri build -- --bundles deb --config src-tauri/tauri.release.conf.json
	@deb="src-tauri/target/release/bundle/deb/feynman_$$(node -p "require('./package.json').version")_amd64.deb"; \
	test -f "$$deb" && echo "$$deb"

# Proves the lab sandbox's security in the real debug binary under a virtual compositor (spec: Platform & Stack » Lab
# runtimes and sandboxing); prints PASS/FAIL per criterion. Not part of the gate; any change under `src/labs/sandbox/`
# or to `src-tauri/src/nav_guard.rs` must run `make lab-security`.
lab-security:
	scripts/lab-security.sh
