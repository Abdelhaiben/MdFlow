# Architecture

MdFlow processes documents on the user's machine. The installed Windows application hosts the same frontend as the portable launcher and source build.

| Area | Start here |
| --- | --- |
| Windows startup, close, and update handshakes | [DesktopWindow.cs](../desktop/DesktopWindow.cs), [Program.cs](../desktop/Program.cs), [installer.iss](../desktop/installer.iss) |
| Loopback server, preview, and export | [app.py](../app/app.py), [export_options.py](../app/export_options.py), [local-content.lua](../app/resources/local-content.lua) |
| Conversion fidelity | [markdown_math.py](../app/markdown_math.py), [word_conversion.py](../app/word_conversion.py), [word_layout.py](../app/word_layout.py), [template_profiles.py](../app/template_profiles.py) |
| Workspace, tabs, and library | [editor.js](../app/web/editor.js), [workspace-documents.js](../app/web/workspace-documents.js), [workspace-ui.js](../app/web/workspace-ui.js), [markdown-view.js](../app/web/markdown-view.js) |
| Editors, Smart Paste, and diagnostics | [word-editor.js](../app/web/word-editor.js), [smart-paste.js](../app/web/smart-paste.js), [clipboard-images.js](../app/web/clipboard-images.js), [inspector.js](../app/web/inspector.js), [conversion-diagnostics.js](../app/web/conversion-diagnostics.js) |
| Storage and recovery | [document-model.js](../app/web/document-model.js), [document-storage.js](../app/web/document-storage.js), [draft-storage.js](../app/web/draft-storage.js), [recovery.js](../app/web/recovery.js) |
| Projects, presets, and archives | [project-model.js](../app/web/project-model.js), [projects-ui.js](../app/web/projects-ui.js), [project-archive.js](../app/web/project-archive.js), [project_archive.py](../app/project_archive.py) |
| LaTeX Studio | [latex-studio.js](../app/web/latex-studio.js), [latex-model.js](../app/web/latex-model.js), [latex_compiler.py](../app/latex_compiler.py), [latex_sources.py](../app/latex_sources.py) |
| AI Studio | [ai_studio.py](../app/ai_studio.py), [ai_providers.py](../app/ai_providers.py), [ai-studio.js](../app/web/ai-studio.js), [ai-review.js](../app/web/ai-review.js) |
| Updates and packaging | [updates.py](../app/updates.py), [update_install.py](../app/update_install.py), [updates.js](../app/web/updates.js), [release guide](RELEASING.md) |

## Data lifecycle

- The document store uses IndexedDB. Canonical records use stable IDs and optimistic revisions, with schema 2 records and legacy schema 1 reads. Library lists use metadata. Content and verified image assets are resolved for a selected document. Keep legacy migration atomic and retryable.
- The workspace owns independent CodeMirror and Tiptap state. Tab order, view modes, and positions are session metadata. Closing a tab keeps a saved document in the library. A failed save keeps editable work available and must never appear as success.
- Remember Draft controls durable copies, session restoration, and recovery. Turning it off uses the existing confirmed purge and preserves settings and templates. Keep the installed profile location stable for upgrades and keep installed and portable data separate.
- Use the existing Pandoc conversion path and Word layout-preserving route where supported. Report fallbacks and warnings. The loopback server, clipboard sanitization, local asset rules, and installer verification are security boundaries. Document content may be untrusted.

## Projects and publishing

Projects use a versioned catalog in the existing document state store. Membership is independent of document revisions. Older profiles open with an empty catalog, so existing documents start unassigned. Deletion clears membership and keeps the documents and their applied publishing settings. Remember Draft controls project persistence and archive import. Disabling it removes the project catalog, presets, and imported project templates alongside saved drafts. Templates created in Settings follow the existing template lifecycle.

A publishing preset combines a built-in or custom template with the existing export fields. Applying it copies the chosen settings into a document. A project default supplies settings for new drafts. Imported archive templates receive new IDs and remain available to imported documents. Missing templates fall back to Modern with a warning.

A `.mdflow` archive is a ZIP with a versioned manifest and content-addressed PNG/JPEG files, including template logos. The loopback server validates the archive without extracting entries. The frontend validates canonical records and sanitizes imported Word HTML before the storage service commits the project, documents, assets, presets, and templates in one transaction. Import assigns fresh IDs and leaves the original project intact.

[Design](DESIGN.md) describes the production interface. [History](history/README.md) links the decisions and verification behind the storage and workspace.

## LaTeX Studio

LaTeX documents use schema 3 in the existing document store. One revision contains a versioned source tree with stable file IDs, portable relative paths, figure bytes, a main file ID, and imported-source provenance. The listing stays metadata-only. Saves and recovery use the same transactions and revision checks as the other document types. Schema 1 and 2 Markdown and Word records keep their existing read path and IDs. A project archive containing LaTeX uses manifest version 2. Archives containing Markdown and Word use version 1. Opening an imported archive creates new document IDs and retains the LaTeX file IDs within each copy.

Standard source ZIPs preserve paths and accept UTF-8 TeX and BibTeX sources, supported TeX files, and PNG, JPEG, and PDF figures. Source trees are limited to 256 files and 24 MiB of decoded data, with individual limits of 2 MiB per text file and 16 MiB per figure. The Phase 2C archive limit remains 32 MiB of expanded data. LaTeX figure bytes count toward that limit in their encoded manifest form.

Tectonic 0.17.0 or later is an optional external executable. MdFlow checks the version and required V1 flags and launches it from a temporary staging directory with shell escape disabled, separate output, a sanitized environment, a timeout, bounded logs and build files, and Windows Job Object limits where available. Default builds use cached resources. A user can allow package downloads for a single build. Tectonic runs with the current user's file permissions, so imported sources require explicit trust before compiling. [Tectonic V1 options](https://tectonic-typesetting.github.io/book/latest/ref/v1cli.html)

The PDF and SyncTeX data stay in the open tab and can be downloaded. A failed build keeps the previous PDF and its revision visible as out of date. SyncTeX data uses the staged source paths. The viewer supports page navigation, zoom, text selection, and text search. Source-to-PDF and inverse navigation remain future work.

## AI Studio

AI starts disabled. The Assistant previews the system message, prompt, chosen text and any included chat turns before every inference request. Only an explicit send starts inference. Connection tests and model refresh are explicit model-list requests. Chat and proposals live in the page and are cleared by New chat, Clear all chats, disabling AI, deleting the owning document or turning off Remember Draft, as applicable. Approved edits use the editor’s existing undo, autosave and recovery paths. Generated LaTeX documents enter the imported-source trust flow.

The desktop and packaged portable launchers protect AI settings and optional saved keys with user-scoped Windows DPAPI. Desktop and portable vaults are separate, and moving a portable folder selects a different vault. Decryption is normally tied to the same Windows user and machine. Source mode keeps connection settings and API keys in service memory. The masked field briefly contains a newly entered key. An app session or OS account compromise can expose data available to that session or user. The optional usage ledger stores completed request counts, reported token totals and elapsed time.

The Python service checks the literal loopback Host, exact Origin, JSON content type and a per-service session token. Cloud presets use fixed hosts. Custom HTTPS destinations reject restricted addresses, connect to validated IPs with TLS hostname verification and use direct sockets. Local HTTP is limited to literal `127.0.0.1` runtime endpoints. Requests use one selected model and no redirects, implicit proxies or automatic retry. OpenRouter can still route to its downstream providers within the selected settings. A loopback runtime can proxy to a cloud model. Verify the runtime and model provenance, and use `OLLAMA_NO_CLOUD=1` or `disable_ollama_cloud` if required.

Provider data stays under the chosen provider’s policies. OpenAI requests use `store: false`. Closing a request stops MdFlow from consuming it and closes the upstream connection when possible. A provider may retain a request or charge for work already accepted. Session token budgets estimate usage and reserve the configured maximum output before each send. Exact costs remain unknown without verified pricing.
