"""Build both Windows desktop installers and their SHA-256 checksums."""

import argparse
import json
import os
from pathlib import Path, PurePosixPath
import re
from shutil import copy2, which
import subprocess
from tempfile import TemporaryDirectory
from zipfile import ZipFile

from package_windows import APP_NAME, PACKAGE_ROOT, ROOT, application_files, build as build_portable, sha256


def verify_webview2(path, *, compact):
    size = path.stat().st_size if path.is_file() else 0
    if compact and not 0 < size < 10 * 1024 * 1024:
        raise ValueError("Supply Microsoft's Evergreen Bootstrapper for the compact installer.")
    if not compact and size < 100 * 1024 * 1024:
        raise ValueError("Supply Microsoft's x64 Evergreen Standalone Installer for offline deployment.")
    command = (
        "$ErrorActionPreference = 'Stop'; "
        "$signature = Get-AuthenticodeSignature -LiteralPath $env:MDWORD_WEBVIEW_INSTALLER; "
        "if ($signature.Status -ne 'Valid' -or "
        "$signature.SignerCertificate.Subject -notmatch '^CN=Microsoft Corporation,') { exit 1 }"
    )
    result = subprocess.run(
        [which("pwsh.exe") or "powershell.exe", "-NoProfile", "-NonInteractive", "-Command", command],
        env={**os.environ, "MDWORD_WEBVIEW_INSTALLER": str(path)},
    )
    if result.returncode:
        raise ValueError(f"{path.name} must have a valid Microsoft Corporation signature.")


def stage_app(destination, portable, stage):
    with ZipFile(portable) as archive:
        runtime_root = PACKAGE_ROOT / "runtime"
        if str(runtime_root / "python" / "python.exe") not in archive.namelist():
            runtime_root = PurePosixPath("Markdown to Word/runtime")
        for member in archive.infolist():
            name = PurePosixPath(member.filename)
            if not name.is_relative_to(runtime_root) or member.is_dir():
                continue
            if ".." in name.parts or "\\" in member.filename or ":" in member.filename:
                raise ValueError(f"Unexpected runtime path in {portable.name}.")
            archive.extract(member, stage)
    for executable in ("python/python.exe", "pandoc/pandoc.exe"):
        if not (stage / runtime_root / executable).is_file():
            raise ValueError(f"The portable archive is missing {executable}.")
    (stage / runtime_root).rename(destination / "runtime")

    for source, name in application_files():
        target = destination / name
        target.parent.mkdir(parents=True, exist_ok=True)
        copy2(source, target)
    copy2(ROOT / "app" / "integration_client.py", destination / "integration_client.py")


def add_dotnet_notices(publish):
    assets = json.loads((ROOT / "desktop" / "obj" / "project.assets.json").read_text(encoding="utf-8"))
    config = json.loads((publish / f"{APP_NAME}.runtimeconfig.json").read_text(encoding="utf-8"))
    versions = {entry["name"]: entry["version"] for entry in config["runtimeOptions"]["includedFrameworks"]}
    notices = {
        "Microsoft.NETCore.App": {"LICENSE.TXT": "DotNet-LICENSE.txt", "THIRD-PARTY-NOTICES.TXT": "DotNet-THIRD-PARTY-NOTICES.txt"},
        "Microsoft.WindowsDesktop.App": {"LICENSE": "WindowsDesktop-LICENSE.txt"},
    }
    for framework, files in notices.items():
        package = Path(f"{framework.lower()}.runtime.win-x64") / versions[framework]
        for filename, destination in files.items():
            candidates = (Path(folder) / package / filename for folder in assets["packageFolders"])
            source = next((path for path in candidates if path.is_file()), None)
            if source is None:
                raise FileNotFoundError(f"Missing .NET runtime notice: {package / filename}")
            copy2(source, publish / "licenses" / destination)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--webview2", required=True, type=Path, help="Microsoft x64 Evergreen Standalone Installer")
    parser.add_argument("--webview2-bootstrapper", required=True, type=Path, help="Microsoft Evergreen Bootstrapper")
    parser.add_argument("--dotnet", default="dotnet", help=".NET 10 SDK command or dotnet.exe path")
    parser.add_argument("--iscc", default="ISCC.exe", help="Inno Setup 6.7 compiler command or path")
    parser.add_argument("--portable", type=Path, help="reuse runtimes from a trusted portable archive built by this project")
    args = parser.parse_args()

    version = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))["version"]
    if not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", version):
        parser.error("Set a numeric major.minor.patch release version in package.json.")
    webview2 = args.webview2.resolve()
    bootstrapper = args.webview2_bootstrapper.resolve()
    verify_webview2(webview2, compact=False)
    verify_webview2(bootstrapper, compact=True)

    cache = ROOT / ".package-cache"
    output = ROOT / "dist"
    cache.mkdir(exist_ok=True)
    output.mkdir(exist_ok=True)
    with TemporaryDirectory(dir=cache, prefix="desktop-build-") as temporary:
        stage = Path(temporary)
        portable = args.portable
        if portable is None:
            portable = stage / "portable.zip"
            build_portable(portable, cache)

        publish = stage / "publish"
        subprocess.run([
            args.dotnet, "publish", str(ROOT / "desktop" / "MarkdownToWord.Desktop.csproj"),
            "-c", "Release", "-r", "win-x64", "--self-contained", "true",
            "-o", str(publish), f"-p:Version={version}", "-p:DebugType=None",
        ], check=True)
        add_dotnet_notices(publish)
        (publish / "app").mkdir()
        stage_app(publish / "app", portable, stage)
        artifacts = []
        for runtime, variant, options in (
            (webview2, "", []),
            (bootstrapper, "-Compact", ["/DCompactSetup"]),
        ):
            name = f"{APP_NAME}-Setup{variant}-{version}-win-x64.exe"
            subprocess.run([
                args.iscc, "/Qp", f"/DAppVersion={version}", f"/DPublishDirectory={publish}",
                f"/DWebViewInstaller={runtime}", f"/DOutputDirectory={stage}",
                f"/DInstallerName={Path(name).stem}", *options,
                str(ROOT / "desktop" / "installer.iss"),
            ], check=True)
            installer = stage / name
            checksum = stage / f"{name}.sha256"
            checksum.write_text(f"{sha256(installer)}  {name}\n", encoding="ascii", newline="\n")
            artifacts.extend((installer, checksum))

        for artifact in artifacts:
            artifact.replace(output / artifact.name)
            if artifact.suffix == ".exe":
                print(f"Desktop installer: {output / artifact.name}")


if __name__ == "__main__":
    main()
