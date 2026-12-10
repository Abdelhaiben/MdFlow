# Testing

## Focused iteration

Run the checks for the area you changed, then exercise the normal entry point. These examples run from the repository root.

| Change | Focused checks |
| --- | --- |
| Conversion, math, document styles | `python -B -m unittest discover -s tests -p test_conversion.py`. Use `test_markdown_math.py` or `test_document_styles.py` for those paths. |
| Markdown paste or inspector | `node --test tests/test_smart_paste.mjs tests/test_inspector.mjs`. Include `tests/test_clipboard_browser.mjs` for clipboard integration. |
| Library, autosave, migration | `node --test tests/test_workspace_documents.mjs tests/test_document_autosave.mjs tests/test_document_model.mjs tests/test_draft_storage.mjs`. Include `tests/test_document_storage_browser.mjs` for IndexedDB and migration. |
| Word Page View and Studio | `node --test tests/test_workspace_documents.mjs tests/test_document_storage_browser.mjs`. Open a real DOCX with desktop Word installed and compare the current Page View against Word’s print layout. Exercise current-revision invalidation, next and previous page, direct page entry, zoom and Fit width, inspector focus and Escape, compact layouts and the explicitly approximate fallback in an isolated profile. |
| Native Word archive and duplicate | Run `python -B -m unittest discover -s tests -p test_bridge.py` and the document storage browser fixture. Verify manifest versions 1–4, original and current package hashes, deduplication, archive limits, malformed nested packages, a fresh-profile import, rollback, duplicate independence and Remember Draft purge. |
| Native Word Edit | `python -B -m unittest discover -s tests -p test_word_native.py` and the IndexedDB browser fixture. Exercise native change validation and safe package relationships, including rejection of stale batches and protected structures. |
| Unified Word editing | Use the shared editor for created and imported documents in the same isolated profile. Test replacement across mixed runs, keyboard Undo and Redo, autosave and retry, table cell editing, image insertion, reopen, DOCX export and Word-rendered Page View. Compare unrelated ZIP parts byte for byte. |
| LaTeX Studio | `node --test tests/test_latex.mjs` and `python -B -m unittest discover -s tests -p test_latex.py`. Use an isolated WebView2 profile for source changes, archive round trips, diagnostics, stale previews, and the optional compiler setup. Use a separate Tectonic cache when checking package downloads. |
| Bridge and Template Studio | `node --test tests/test_bridge.mjs tests/test_document_storage_browser.mjs` and `python -B -m unittest discover -s tests -p test_bridge.py`. Exercise updates, two-sided conflicts, archive v3 with a partial family, Visual and Source transitions, and native template import and application through the desktop workflow. |
| AI Studio | `python -B -m unittest discover -s tests -p test_ai_studio.py` and `node --test tests/test_ai_review.mjs`. Use a mock Chat Completions server, a fresh WebView2 profile and a separate `MDFLOW_AI_PROFILE` vault directory for production checks. Exercise privacy consent, streaming, Stop, acceptance, rejection, stale revisions, undo and the existing export paths. Record live provider checks separately. |
| Integrations | `node --test tests/test_integrations.mjs` and `python -B -m unittest discover -s tests -p test_integration_client.py`. Build the desktop and use a fresh `MDFLOW_DESKTOP_PROFILE` and unused `MDFLOW_DESKTOP_PORT` together. Separately verify real named-pipe round trips, consent, revocation, revision conflict, actual browser capture and native host registration, and MCP client interoperability. Run `npm run build:clipper` for the unpacked build. |
| Updater | `python -B -m unittest discover -s tests -p test_updates.py`. Check the native close/update handshake when affected. |
| Frontend source or UI | Run `npm run build` after changes to bundled source. Exercise the affected workflow and check layout, focus, or rendering in WebView2 when those behaviors change. |
| Phase 7 shell and library | In an isolated WebView2 profile, create a project and a document of each type. Navigate from the collection cards, combine type, search and sort, switch list/grid while a document is selected, and verify the selected documents before moving or deleting. Check Recent and Favorites, the compact rail, keyboard focus, and solid and forced colors. Compare a native Word ruler against the paper width before and after zoom. Page View must retain its current page and render independently of the ruler. |
| Documentation | Check links and `git diff --check`. |

For browser tests, set `MDFLOW_CHROME` to an installed Chrome or Chromium executable. Set `MDFLOW_EDGE` to Edge to run the clipper selection fixture there as well. In PowerShell, for example, use `$env:MDFLOW_CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe'`. Report browser fixtures as skipped if the browser did not run.

## Verification checkpoints

- At a phase handoff or before merging a behavior change, run `python -B -m unittest discover -s tests`, `npm test`, `npm run build`, and `git diff --check`. The [GitHub checks workflow](../.github/workflows/checks.yml) provides the independent branch and PR run.
- When touching persistence or import and export, exercise existing records and the applicable failure path in an isolated profile. Typical checks cover failed saves, interrupted work, migration, recovery, Remember Draft, or a real file round trip.
- For a visual integration or major UI change, verify production WebView2 in light and dark at 100%, 125%, and 150%. Check compact widths, keyboard focus, reduced motion, solid surfaces, and forced colors. Capture only the states needed to show the change.
- For a release, follow [RELEASING.md](RELEASING.md) and the [Windows workflow](../.github/workflows/windows-release.yml). Package and verify both installers and the portable ZIP, including relevant upgrade checks. Report only checks actually executed.

## Generated files and local evidence

Work from frontend source and small test fixtures. `app/web/editor.bundle.js` is a tracked build output. Rebuild it when appropriate and review its diff summary. Read `package-lock.json` for dependency or version work. Treat `app/web/vendor/` and `app/vendor/` as packaged dependencies.

Skip `node_modules/`, `dist/`, `.package-cache/`, `desktop/bin/`, `desktop/obj/`, and `.qa/` in broad searches. Inside `.qa/`, use a named report or screenshot from [History](history/README.md). Avoid scanning WebView2 profiles, installers, profile caches, or entire screenshot sets. Preserve existing verification evidence and keep new fixtures and disposable profiles out of the repository.
