# Windows desktop releases

## Build the offline setup

Use x64 Windows with Python 3.11 or newer, Node.js 22.13 or newer, the .NET 10 SDK, and Inno Setup 6.7. Download Microsoft's x64 **Evergreen Standalone Installer** from the [WebView2 download page](https://developer.microsoft.com/en-us/microsoft-edge/webview2/#download). The standalone installer supplies the full runtime for offline installation. The build verifies its Microsoft Authenticode signature.

Update the version in `package.json` and `package-lock.json`, then run the following commands from the repository root. Adjust the paths for your installed compiler and downloaded Microsoft installer.

```powershell
npm ci
npm run build
python scripts/package_desktop.py `
  --iscc "C:\Program Files (x86)\Inno Setup 6\ISCC.exe" `
  --webview2 "C:\Downloads\MicrosoftEdgeWebView2RuntimeInstallerX64.exe"
```

Use `--dotnet` if `dotnet.exe` is outside `PATH`. The first build can need internet access to restore dependencies and fetch Python and Pandoc. You can supply `--portable` with a trusted archive produced by `scripts/package_windows.py` to reuse those bundled runtimes. The build packages the current editor files. The installer itself has no download step.

## Verify and share

Push a tag matching the version in `package.json`, such as `v2.4.0`. The **Build Windows release** GitHub Actions workflow builds and checks the Windows downloads and attaches them to a draft. Verify the files and edit the notes before publishing. The in-app notifier checks stable published releases with an uploaded installer or portable archive for the current edition.

On a clean Windows x64 virtual machine, disable networking and run setup from a standard user account. Confirm Start menu launch, optional desktop shortcut, both editors, download, and PDF Page View with Chrome or Edge installed. Enable draft saving, close and reopen the app, and verify the draft. Install a newer version over that copy, verify the draft again, then check that uninstall removes the app and shortcut. Keep the test VM without WebView2 before its first install to exercise the bundled runtime.

For a local build, create a draft for the matching version tag and attach the following files from `dist/`:

- `QuillLatch-Setup-<version>-win-x64.exe`
- `QuillLatch-Setup-<version>-win-x64.exe.sha256`
- `QuillLatch-Portable-<version>-win-x64.zip`, built with `python scripts/package_windows.py`

The checksum covers the exact executable being distributed. If you sign the setup with a Windows code-signing certificate, regenerate the checksum after signing. The default build produces an unsigned app installer, so Windows SmartScreen may show a warning. The bundled Microsoft WebView2 installer retains its Microsoft signature.
