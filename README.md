# MdFlow

MdFlow is a local-first Windows workspace for Markdown, Word, and LaTeX. Edit with a live preview, export to Word or PDF, and organize documents into projects. If you enable AI Studio, you choose which text to send and where.

[**Download for Windows**](https://github.com/Abdelhaiben/MdFlow/releases/latest)

![Markdown Split mode with a selected paragraph and the AI Studio Assistant ready to review its context](.github/assets/ai-assistant.png)

## From chat to Word

1. Ask ChatGPT, Claude, or Gemini for a Markdown version of a reply you want to share.
2. Copy it into **Markdown** in MdFlow. Check the preview, then choose a template or **No template**.
3. Choose **Export → Word** to save a `.docx`. Use **Open in Word editor** if you’d like to revise the formatted document first.

Markdown preview and export recognize common LaTeX delimiters and produce editable equations in Word, including matrices and systems of equations.

Pasted PNG and JPEG images become document attachments when the clipboard includes the image itself. If the copied response supplies a link, use **Missing images → Attach file** to add a local copy.

Drag the divider to resize the editor and preview. Pick a table style under **Preview settings**, or save a template with your logo, header, footer, and page numbers for recurring documents.

<details>
<summary>Try it with a meeting recap</summary>

```markdown
# Friday project recap

## Next steps

- [x] Review the first draft
- [ ] Send the notes to the team

| Item | Owner |
| --- | --- |
| Draft slides | Sam |
| Share the summary | Alex |
```

</details>

## Download options

All three downloads run on x64 Windows 10 (22H2) and Windows 11. Both installers add MdFlow to the Start menu.

| Download | When to use it |
| --- | --- |
| **Compact setup** | Recommended. Setup uses the existing WebView2 Runtime or downloads it from Microsoft if needed. |
| **Full offline setup** | Installs entirely offline and includes the WebView2 Runtime. |
| **Portable ZIP** | Extract the ZIP, double-click **Start MdFlow.cmd**, and leave the launcher open while you work. |

Chrome or Edge enables PDF export and Page View. With Microsoft Word installed, the Converter can preserve the layout of eligible DOCX files when exporting to PDF, RTF, or ODT.

## Working with drafts

Turn on **Remember draft on this device** to keep drafts between sessions. **History** holds up to 15 recovery versions. Use **Converter** to convert multiple files in one go.

The desktop and portable editions each keep their own workspace. Desktop drafts and custom templates live in `%LOCALAPPDATA%\Markdown to Word\WebView2` and carry over when you upgrade.

## Document workspace

Open **Documents** to find your work by title, sort it, or browse **Recent** and **Favorites**. Create Markdown and Word documents with **New document**, and switch among them in the tab strip. Press **Ctrl+K** to find a document or run a command.

Choose **Edit**, **Split**, or **Preview** for each Markdown document. Each tab remembers its choice. Use **Outline** to jump to a heading, or switch to Word for editing and Page View.

With **Remember draft on this device** enabled, MdFlow saves the library and restores open tabs. Closing a tab keeps its saved document in the library. Turning the setting off asks before removing saved copies and recovery history.

Paste with **Ctrl+V**. MdFlow keeps recognizable Markdown and can recover headings, tables, lists, and links from an equivalent rich clipboard selection. Choose **More → Review AI cleanup** to review suggested removal of chat framing, or **Review formatting** to review structural changes.

Use **Inspect** in the Markdown toolbar to go to a source issue, attach a missing image, or review an equation that fell back to TeX. Table-width findings are estimates. Imports and exports show detected conversion warnings. **Settings → Use solid surfaces** disables glass in either theme.

Use **Projects** to group documents, share publishing presets, or export an `.mdflow` archive. Create a **LaTeX** document to edit multiple source files and preview PDFs using an optional, separately installed Tectonic compiler.

![LaTeX Studio in dark mode with a project file tree, source editor, build diagnostic, and Assistant explanation](.github/assets/latex-studio.png)

## AI Studio

AI Studio is off by default. Enable it in **Settings → AI Studio settings**, then connect your own API provider or an Ollama or LM Studio runtime. The Assistant shows the destination, model and exact context for every request. Review proposed edits before applying them. A local runtime can still route requests to the cloud, and cloud providers can charge for or retain requests according to their terms.

![AI Studio change review with the original and proposed paragraph, plus Accept and Reject controls](.github/assets/ai-review.png)

## Integrations

The desktop development build includes optional CLI, MCP, and browser capture connections. Enable integrations under **Settings → Integrations** and choose each client’s access. External writes, compiles and exports require review in MdFlow. The unpacked Web Clipper supports Chrome and Edge. [Setup and permissions](docs/INTEGRATIONS.md)

## Updates

MdFlow checks for a stable update when it opens. Choose **Update now** to download and apply the update, or **Later** to continue working. The portable edition downloads the new ZIP for you to extract. Use **Settings → Updates** to check manually or adjust that preference.

QuillLatch 2.5.2 users can follow their existing update notice to install MdFlow. The upgrade keeps saved drafts, templates, and preferences.

If you’re using MdFlow 2.6.0, [download and install the latest version once](https://github.com/Abdelhaiben/MdFlow/releases/latest). It reconnects updates after the repository rename and keeps your saved work.

## Run from source

See the [project guide](AGENTS.md) for architecture, design, testing, and release documentation.

Put Python 3.10+ and Pandoc 3.8+ on `PATH`, then open **Start MdFlow.cmd**. To rebuild the editor bundle after changing the frontend, use Node.js 22.13+ and run `npm ci` followed by `npm run build`.

- [`app/`](app) holds the editors, local conversion server, and Word templates.
- [`desktop/`](desktop) holds the Windows launcher and installer configuration.
- [`scripts/`](scripts) holds the asset and packaging scripts. See [the release guide](docs/RELEASING.md) for build commands.
- [`tests/`](tests) holds storage, clipboard, conversion, and updater regressions. Run `python -m unittest discover -s tests` and `npm test`. Set `MDFLOW_CHROME` to a Chrome or Chromium executable to include the real-browser clipboard fixtures.

Built by [Abdelhai Benmoussa](https://www.linkedin.com/in/abdelhai-benmoussa/). [Third-party notices](docs/THIRD_PARTY_NOTICES.txt)
