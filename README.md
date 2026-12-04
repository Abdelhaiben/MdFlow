# QuillLatch

QuillLatch is a Windows workspace for editing Markdown and Word drafts, previewing PDFs, and converting files in batches. Document processing runs on your device.

[**Download for Windows**](https://github.com/Abdelhaiben/QuillLatch/releases/latest)

![QuillLatch showing Markdown and a live Word preview](.github/assets/workspace.png)

## Install the Windows desktop app

Download `QuillLatch-Setup-<version>-win-x64.exe` from [GitHub Releases](https://github.com/Abdelhaiben/QuillLatch/releases/latest) and run it on 64-bit Windows 10 version 22H2 or Windows 11. Setup includes Python, Pandoc, .NET, and the offline Microsoft Edge WebView2 Runtime installer. It can run without an internet connection and installs for your Windows account.

Open **QuillLatch** from the Start menu. Setup also offers a desktop shortcut. Use **Settings → Apps → Installed apps** to uninstall. To upgrade from Markdown to Word, close the app and run the QuillLatch setup. Desktop drafts and custom templates live in `%LOCALAPPDATA%\Markdown to Word\WebView2` and stay there after an update or uninstall.

## Updates

Starting with 2.4.0, QuillLatch checks GitHub for stable releases while the app is open. A notice links to the release page so you can choose when to install. Use **Settings → Updates** to check manually or turn off automatic checks. If you’re running an earlier version, install the latest release once to enable in-app notices. You can also follow **Watch → Custom → Releases** on GitHub to get notices when QuillLatch is closed.

## Run the portable Windows build

Extract the entire Windows x64 ZIP, then open **Start QuillLatch.cmd** in the extracted folder. Python and Pandoc are bundled. The launcher opens the app in your browser and should stay open while you work. If you already have another version running, close that launcher first.

Chrome or Edge enables PDF export and Page View. If Microsoft Word is installed, the Converter can use it to preserve the layout of eligible DOCX files when exporting to PDF, RTF, or ODT.

## Document features

**History** keeps up to 15 recovery versions. Enable **Remember draft on this device** to retain your active drafts, settings, and recovery history across sessions. The browser and installed app store their workspaces separately. Custom templates you choose to save are stored separately from drafts.

Page View shows the pages produced by the app’s PDF exporter. Microsoft Word can lay out a DOCX differently depending on document settings and installed fonts. The Converter extracts selectable text from PDFs and reports when a scanned PDF needs OCR.

## Build

With Node.js 22.13 or newer, run `npm ci` and `npm run build`. This rebuilds the editor bundle and copies the local PDF viewer and its worker, which the launcher serves without a CDN. See `THIRD_PARTY_NOTICES.txt` and `vendor` for dependency licenses.

To run from source on Windows, put Python 3.10 or newer and Pandoc 3.8 or newer on `PATH`, then open the same launcher.

To build the portable ZIP after building the editor, run `python package_windows.py` with Python 3.11 or newer. It downloads the pinned upstream runtimes, verifies their published SHA-256 checksums, and writes the distribution to `dist/`.

See [Releasing](RELEASING.md) for the desktop installer build and GitHub release files.

Built by [Abdelhai Benmoussa](https://www.linkedin.com/in/abdelhai-benmoussa/).
