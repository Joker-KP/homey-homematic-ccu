# Contributing

Start with [README.md](README.md), [AGENTS.md](AGENTS.md) and the
[architecture plan](docs/ARCHITECTURE.md). Keep each change focused on one
increment of the CCU-Jack integration.

Use the Compose files as manifest sources. Keep device/capability identifiers
stable and English/Polish translations aligned. Add dependencies only when needed
and commit the resulting `package-lock.json`. Do not commit credentials, local
configuration, `node_modules/`, `.homeybuild/` or the supplied `reference/` project.

Run lint, build and Homey validation using the commands in README.md. For future
communication and event handling, add fixture tests that cover both normal
updates and failure/reconnect cases. Record hardware testing separately from
local checks and sanitize device addresses and credentials in shared logs.

Describe the resulting behavior, the validation performed and any remaining
limitations in a change proposal. Contributions use the GPLv3 license in LICENSE;
retain notices for reused code and assets.
