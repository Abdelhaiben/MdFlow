# QuillLatch

Turn Markdown from ChatGPT into an editable Word document. QuillLatch gives you a live preview, a Word editor for final touches, and PDF export. Your documents stay on your device.

[**Download for Windows**](https://github.com/Abdelhaiben/QuillLatch/releases/latest)

![QuillLatch showing Markdown and a live Word preview](.github/assets/workspace.png)

## From chat to Word

1. Ask ChatGPT, Claude, or Gemini for a Markdown version of a reply you want to share.
2. Copy it into **Markdown** in QuillLatch. Check the preview, then choose a template or **No template**.
3. Choose **Export → Word** to save a `.docx`. Use **Open in Word editor** if you’d like to revise the formatted document first.

Markdown preview and export recognize common LaTeX delimiters and produce editable equations in Word. Paste normally, then choose **More → Review cleanup** if you want to trim chat phrasing. Drag the divider to resize the editor and preview. Pick a table style under **Preview settings**, or save a template with your logo, header, footer, and page numbers for recurring documents.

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

All three downloads run on x64 Windows 10 (22H2) and Windows 11. Both installers add QuillLatch to the Start menu.

| Download | Approx. size | When to use it |
| --- | ---: | --- |
| **Compact setup** | 87 MB | Recommended. Setup uses the existing WebView2 Runtime or downloads it from Microsoft if needed. |
| **Full offline setup** | 398 MB | Installs entirely offline and includes the WebView2 Runtime. |
| **Portable ZIP** | 67 MB | Extract the ZIP, double-click **Start QuillLatch.cmd**, and leave the launcher open while you work. |

Chrome or Edge enables PDF export and Page View. With Microsoft Word installed, the Converter can preserve the layout of eligible DOCX files when exporting to PDF, RTF, or ODT.

## Working with drafts

Turn on **Remember draft on this device** to keep drafts between sessions. **History** holds up to 15 recovery versions. Use **Converter** to convert multiple files in one go.

The desktop and portable editions each keep their own workspace. Desktop drafts and custom templates live in `%LOCALAPPDATA%\Markdown to Word\WebView2` and carry over when you upgrade.

## Updates

QuillLatch 2.4.0 and newer check GitHub while the app is open. A notice links to the download page when a stable update is available. Use **Settings → Updates** to check manually or change that preference. To upgrade, close QuillLatch and run the new setup.

## Run from source

Put Python 3.10+ and Pandoc 3.8+ on `PATH`, then open **Start QuillLatch.cmd**. To rebuild the editor bundle after changing the frontend, use Node.js 22.13+ and run `npm ci` followed by `npm run build`.

- [`app/`](app) holds the editors, local conversion server, and Word templates.
- [`desktop/`](desktop) holds the Windows launcher and installer configuration.
- [`scripts/`](scripts) holds the asset and packaging scripts. See [the release guide](docs/RELEASING.md) for build commands.
- [`tests/`](tests) holds the update checks. Run them with `python -m unittest discover -s tests`.

Built by [Abdelhai Benmoussa](https://www.linkedin.com/in/abdelhai-benmoussa/). [Third-party notices](docs/THIRD_PARTY_NOTICES.txt)
