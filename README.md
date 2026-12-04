# QuillLatch

QuillLatch edits Markdown and Word documents on Windows. Preview a draft as you write, export it to Word or PDF, or convert a folder of files in one go. Your documents stay on your device.

[**Download for Windows**](https://github.com/Abdelhaiben/QuillLatch/releases/latest)

![QuillLatch showing Markdown and a live Word preview](.github/assets/workspace.png)

## Install

Run the setup executable on 64-bit Windows 10 (22H2) or Windows 11. Setup works offline and adds QuillLatch to the Start menu. For the portable edition, extract the ZIP and double-click **Start QuillLatch.cmd**. Keep the launcher open while you work.

Chrome or Edge enables PDF export and Page View. With Microsoft Word installed, the Converter can preserve the layout of eligible DOCX files when exporting to PDF, RTF, or ODT.

## Working with drafts

Switch between **Markdown** and **Word editor** to continue writing in either format. Pick a Word template or **No template** before exporting. Turn on **Remember draft on this device** to keep drafts between sessions. **History** holds up to 15 recovery versions.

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
