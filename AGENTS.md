# MdFlow

MdFlow is a local-first Windows app for creating, editing, and converting Markdown and Word documents.

Read the relevant guide for the task.

- [Architecture](docs/ARCHITECTURE.md) maps the desktop host, editors, storage, and conversion code.
- [Design](docs/DESIGN.md) defines the approved production interface. Use the installed Taste skill for meaningful UI or interaction design.
- [Testing](docs/TESTING.md) maps changes to focused tests and defines when to run full verification.
- [Roadmap](docs/ROADMAP.md) tracks completed and proposed work. [Development workflow](docs/DEVELOPMENT.md) includes task and handover templates.
- [Release guide](docs/RELEASING.md) covers packaging and publishing. [History](docs/history/README.md) indexes past briefs and evidence.

Start with Git status, the affected entry point, and its tests. Search source with bounded output. Read generated bundles, vendor files, dependencies, packaging caches, build output, and local QA profiles only when the task specifically needs them. The [testing guide](docs/TESTING.md#generated-files-and-local-evidence) lists the paths and how to find named evidence.

Preserve existing drafts, local-first processing, Windows and portable behavior, and the app's security boundaries. Use isolated profiles for storage and desktop tests. Follow the testing guide before handing off changes, and get explicit authorization for pushes, version changes, and publishing.

Exclude .qa/, node_modules/, dist/, build output, vendor directories and packaging caches from broad source searches and file inventories unless the task specifically requires them.