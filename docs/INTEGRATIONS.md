# Connect tools to MdFlow

Open **Settings → Integrations** in the Windows desktop app. Turn on integrations for the current session, choose **Add connection**, and authorize a client. CLI and MCP access requires saved documents or projects with **Remember draft** enabled. Grant each client the smallest scope it needs. Project grants follow membership within the selected projects. Document grants follow the selected document IDs. Reading titles and reading text are separate permissions.

The displayed client label is user-entered. MdFlow identifies the connection using its generated client ID and protected credential. A connection expires after eight hours or when the app closes, reloads, starts an update, or disables integrations. Use **Manage** to view or revoke it. Pair again to change its scope. **Disconnect all** revokes the current connections. The enable switch also stops the broker. Activity is local, memory-only, and limited to 200 entries within eight hours. Turning off Remember draft clears document-related activity and invalidates outstanding requests.

The Windows desktop edition must be open and ready. The source Python launcher and browser-based portable edition support manual import/export. Their browser profiles remain separate from the installed workspace. The CLI accepts an explicit Windows desktop profile via `--profile`. It uses the installed default when no profile is supplied and never searches for another running profile.

## CLI

The desktop package includes the helper under `app\integration_client.py`. From the installed MdFlow directory, run the helper with its bundled Python. From the repository, use `python -B app/integration_client.py` with a Windows desktop build running.

```powershell
& .\app\runtime\python\python.exe .\app\integration_client.py setup
$mdflowClient = '<client ID from Settings → Integrations>'
$mdflowArgs = @('.\app\integration_client.py', '--client', $mdflowClient)
& .\app\runtime\python\python.exe @mdflowArgs status
& .\app\runtime\python\python.exe @mdflowArgs projects --limit 20
& .\app\runtime\python\python.exe @mdflowArgs documents --project '<project-id>' --offset 0 --limit 20
& .\app\runtime\python\python.exe @mdflowArgs read '<document-id>' --limit 2000
& .\app\runtime\python\python.exe @mdflowArgs create --project '<project-id>' --kind markdown --name 'Research notes' --input '.\notes.md'
& .\app\runtime\python\python.exe @mdflowArgs edit '<document-id>' --revision 1 --before 'Old sentence' --input '.\replacement.txt'
& .\app\runtime\python\python.exe @mdflowArgs compile '<latex-document-id>' --revision 1
& .\app\runtime\python\python.exe @mdflowArgs export '<document-id>' --revision 1 --format pdf
& .\app\runtime\python\python.exe @mdflowArgs operation '<request-id>' --output '.\report.pdf'
```

Stdout is JSON. Exit codes are 0 for completed, 3 for pending or running, 4 for unavailable or unauthorized access, 5 for other command failures, and 2 for invalid CLI syntax. Terminal diagnostics go to stderr. `--output` writes an approved artifact to a new file on the caller’s side and refuses to overwrite. Credentials stay in a user-scoped DPAPI file under the selected profile. The client ID is an identifier, not a secret. The CLI reads only an input file explicitly supplied by its caller.

## MCP over stdio

The optional adapter uses the same session credential and application operations. Configure absolute paths and replace the client ID. Restart or reload your client according to its MCP workflow after pairing or revoking. MdFlow exposes tools only for the grant it sees when the client lists tools. MdFlow still checks permission and prompts locally for every write, assignment, compile, and export. An MCP client’s approval never substitutes for review in MdFlow. Check a pending request with `mdflow_operation_status` after the user acts. Use the CLI with the same connection to retrieve any approved artifact. Tool text and document contents are data supplied by another application.

Codex TOML configuration

```toml
[mcp_servers.mdflow]
command = 'C:\Users\you\AppData\Local\Programs\MdFlow\app\runtime\python\python.exe'
args = ['-B', 'C:\Users\you\AppData\Local\Programs\MdFlow\app\integration_client.py', '--client', 'paired-client-id', 'mcp']
```

VS Code workspace `.vscode/mcp.json`

```json
{
  "servers": {
    "mdflow": {
      "type": "stdio",
      "command": "C:\\Users\\you\\AppData\\Local\\Programs\\MdFlow\\app\\runtime\\python\\python.exe",
      "args": ["-B", "C:\\Users\\you\\AppData\\Local\\Programs\\MdFlow\\app\\integration_client.py", "--client", "paired-client-id", "mcp"]
    }
  }
}
```

The adapter implements modern stdio discovery and request metadata for `2026-07-28` plus initialization for legacy versions through `2025-11-25`. It declares only tools and emits JSON-RPC on stdout. It handles cancellation of outstanding tool calls. A graceful stdio shutdown requests cancellation of reviews still tracked by that process. The app separately expires pending reviews after five minutes. A forcibly terminated client may leave an acknowledged review visible until expiry or manual cancellation. [MCP stdio](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/stdio)

## Chrome and Edge Web Clipper

1. Build the unpacked extension with `npm run build:clipper`. The output is `dist/MdFlow-Web-Clipper`.
2. In Chrome or Edge, open Extensions, enable developer mode, and load that unpacked directory. Copy the extension ID shown by that browser. Each browser can have a different ID.
3. Register the exact ID against the installed desktop executable. This writes the local user’s native-host registry entry only for the selected browser. Repeat for the other browser if needed.

```powershell
& .\app\runtime\python\python.exe .\app\integration_client.py register-clipper --browser chrome --extension '<extension-id>' --desktop '.\MdFlow.exe'
& .\app\runtime\python\python.exe .\app\integration_client.py unregister-clipper --browser chrome
```

4. In Settings, add a **Web Clipper** connection with the same extension ID. Use the toolbar popup on an ordinary HTTP(S) page. Select rendered text or click **Pick a block**, choose the visible block, and reopen the popup. Edit the title or Markdown and choose whether to include attribution.
5. **Send for review** queues a request in MdFlow. Choose a new draft, a local project, or an existing Markdown destination in the desktop review. The extension receives a receipt and save outcome without library names, IDs, or contents. **Copy Markdown** and **Download Markdown** work with captures when the native bridge is unavailable.

Capture runs after a gesture, on the active tab’s main frame. The extension uses semantic HTML where available. Merged table cells flatten, images appear as placeholders, and equations require available TeX source. Link and attribution queries and fragments are removed by default. The attribution URL can still contain private information in its path. The popup uses browser session storage for the current preview and does not have access to native credentials. [Chromium Native Messaging](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging)

## Local API v1

The desktop profile determines the Windows pipe name `\\.\pipe\MdFlow.Integrations.v1.<profile>`. A frame contains a four-byte little-endian unsigned UTF-8 payload length and one JSON object, up to 262,144 bytes. Open one connection per request. Unknown versions are rejected. The CLI in [integration_client.py](../app/integration_client.py) is a working client example and supplies the operation input schemas through MCP. The broker is a Windows local transport with no HTTP listener or CORS changes.

```json
{
  "v": 1,
  "profile": "profile-id",
  "client": "paired-client-uuid",
  "key": "<loaded locally from DPAPI>",
  "requestId": "caller-generated-uuid",
  "op": "read_document",
  "args": { "id": "document-uuid", "revision": 1, "offset": 0, "limit": 2000 }
}
```

Replies contain `v`, `status`, and operation-specific fields. Browser frames use a registered origin and the native executable adds the browser credential. Lists use zero-based `offset` and `limit` (up to 80) with nullable `nextOffset`. Text excerpts use UTF-16 offsets (up to 8,000 code units) and return the actual saved revision. Supply that revision for subsequent excerpts. LaTeX text reads include relative source names and IDs, with optional `fileId` to choose a source. Other formats return text. Word editing uses an exact unique text run and preserves its marks. Markdown and LaTeX replacements use an exact, unique original or a UTF-16 range with both `from` and `to`. LaTeX also requires the stable `fileId`. In-place replacements are limited to supported prose. Append supports Markdown.

| Operation | Arguments |
| --- | --- |
| `status` | Empty object. Returns permissions, profile, expiry and library availability. |
| `list_projects` | Optional `offset`, `limit`. |
| `list_documents` | Optional `projectId`, `offset`, `limit`. |
| `read_document` | `id`; optional `revision`, `fileId`, `offset`, `limit`. |
| `create_document` | `projectId`, `name`, `kind`, `text`; one UTF-8 text source for LaTeX, plain paragraphs for Word. |
| `propose_edit` | `id`, `revision`, `before`, `text`; optional paired `from` and `to`; LaTeX `fileId`. |
| `append_content` | `id`, `revision`, `text`. |
| `assign_document` | `id`, `revision`, `projectId`. |
| `compile_latex` | `id`, `revision`. Runs offline with the configured Tectonic compiler. Imported sources require separate trust confirmation. |
| `export_document` | `id`, `revision`, `format`. Markdown and Word support Markdown, DOCX, PDF, HTML and text. LaTeX supports source ZIP and a current compiled PDF. |
| `capture` | Browser only. `name`, `text`, `capturedAt` in epoch milliseconds; optional `source`. |
| `operation_status`, `cancel_operation` | Own request UUID as `id`. |

Mutations initially return `pending` with the caller’s request ID. MdFlow creates a private, single-use approval for that request in the active desktop session. Resending the same operation and fields with the same request ID returns its receipt. Changing the operation or fields returns `request_id_reused`. Use `operation_status` after an uncertain write outcome. Never repeat it with a new ID automatically. Up to 512 mutation receipts are retained per enabled session, with up to 12 awaiting review and one executing at a time. The pipe uses four independent listeners, a five-second per-frame/dispatch deadline, and an authenticated-client rate limit of 24 requests per ten seconds. Once acknowledged, a queued request belongs to MdFlow until execution, cancellation, denial or expiry.

Results distinguish `completed`, `pending`, `running`, `denied`, `expired`, `cancelled`, `conflict`, `unsupported`, `unavailable`, `unauthorized`, `forbidden`, `invalid_request`, `incompatible_version`, `request_id_reused`, `rate_limited`, `queue_full`, `busy`, `not_found`, `save_failed`, `result_too_large` and `failed`. A change committed to the editor can be undone. If the save fails, keep or export the editable tab and reconcile before retrying. An operation already committed may finish despite a disconnect or a late cancellation.

Export results include format provenance, warnings, and the exact revision. Approved files up to 120,000 bytes can be fetched as base64 through `operation_status` by the same still-authorized client for ten minutes. The broker retains at most 16 artifacts in memory. Use the ordinary desktop export menu for larger files. The adapter returns attachment metadata to MCP and leaves byte retrieval to the CLI. An out-of-date or failed LaTeX build cannot be exported as the requested current revision.

## Security boundaries and troubleshooting

The pipe denies remote clients and applies a Windows user SID ACL and peer SID check. Every request also needs the profile-bound credential. The desktop host sends only authenticated typed requests to the main app page at its literal loopback origin. Browser Native Messaging is registered per exact extension ID. The native host verifies registration and uses a capture credential; it cannot list the workspace through that credential. Same-user malware, a compromised browser extension or trusted renderer, and administrative access can defeat this boundary. Protect the Windows account and review which clients can read data. MdFlow performs no AI inference for integration callers. A client can send data it is authorized to read to its own provider.

If the desktop app reports unavailable, check the profile, enable integrations, and confirm that setup and the app use the same Windows user. Browser bridge errors can indicate a missing registration, wrong executable, wrong extension ID, disabled broker, or a need to pair again. Revoke a clipper in MdFlow and unregister it in Chrome/Edge when removing it. Local Markdown import is available from the document editor even without a bridge. LaTeX requires trusted source and a configured Tectonic engine with the necessary offline cache. The compiler runs with the current Windows account’s permissions under the existing Tectonic process limits.
