# Windows desktop releases

## Build the Windows downloads

Use x64 Windows with Python 3.11 or newer, Node.js 22.13 or newer, the .NET 10 SDK, and Inno Setup 6.7. Download the x64 **Evergreen Standalone Installer** and **Evergreen Bootstrapper** from the [WebView2 download page](https://developer.microsoft.com/en-us/microsoft-edge/webview2/#download). The build verifies the Microsoft Authenticode signature of both executables.

Update the version in `package.json` and `package-lock.json`, then run the following commands from the repository root. Adjust the paths for your installed compiler and downloaded Microsoft installer.

```powershell
npm ci
npm run build
python scripts/package_windows.py
python scripts/package_desktop.py `
  --iscc "C:\Program Files (x86)\Inno Setup 6\ISCC.exe" `
  --webview2 "C:\Downloads\MicrosoftEdgeWebView2RuntimeInstallerX64.exe" `
  --webview2-bootstrapper "C:\Downloads\MicrosoftEdgeWebView2Setup.exe" `
  --portable "dist\MdFlow-Portable-<version>-win-x64.zip"
```

Replace `<version>` with the value in `package.json`. Use `--dotnet` if `dotnet.exe` is outside `PATH`. The first build can need internet access to restore dependencies and fetch Python and Pandoc. The desktop build reuses the portable archive’s runtimes and packages the current editor files.

## Verify and share

Push a tag matching the version in `package.json`, such as `v2.6.0`. The **Build Windows release** workflow attaches both checked installers and the portable build to a draft, then verifies the WebView2 setup paths on a disposable Windows runner. Review the checks, asset sizes, and release notes before publishing. The updater verifies the size and SHA-256 digest supplied by the official GitHub release before applying the compact installer or offering the portable ZIP. The workflow also attaches compatibility filenames used by QuillLatch 2.x.

Test from a standard user account on a clean Windows x64 virtual machine. With WebView2 missing and networking disabled, confirm that compact setup explains how to retry before it writes any app files. Use separate snapshots to test that full setup installs WebView2 offline and compact setup downloads WebView2 online. With WebView2 present, confirm that compact setup works offline.

Confirm Start menu launch, both editors, Word export, and PDF Page View with Chrome or Edge installed. Enable draft saving, install over an older version, and verify that drafts and preferences survive. Check that uninstall removes the app and its shortcuts.

For a local build, create a draft for the matching version tag and attach the following files from `dist/`:

- `MdFlow-Setup-Compact-<version>-win-x64.exe` and its `.sha256`
- `MdFlow-Setup-<version>-win-x64.exe` and its `.sha256`
- `MdFlow-Portable-<version>-win-x64.zip`, built with `python scripts/package_windows.py`

Each checksum covers the exact executable being distributed. If you sign either setup with a Windows code-signing certificate, regenerate its checksum after signing. The default build produces unsigned app installers, so Windows SmartScreen may show a warning. The bundled WebView2 executables retain their Microsoft signatures.
