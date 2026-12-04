"""Run the staged setup after the installed desktop app has exited."""

import ctypes as api
from ctypes import wintypes as win
from hashlib import file_digest
from pathlib import Path
import subprocess
import sys


class ShellExecuteInfo(api.Structure):
    _fields_ = [
        ("size", win.DWORD), ("mask", win.ULONG), ("window", win.HWND),
        ("verb", win.LPCWSTR), ("file", win.LPCWSTR), ("parameters", win.LPCWSTR),
        ("directory", win.LPCWSTR), ("show", api.c_int), ("instance", win.HINSTANCE),
        ("id_list", api.c_void_p), ("class_name", win.LPCWSTR), ("class_key", win.HKEY),
        ("hotkey", win.DWORD), ("icon", win.HANDLE), ("process", win.HANDLE),
    ]


def run_setup(installer, installation):
    launch = api.windll.shell32.ShellExecuteExW
    launch.argtypes = [api.POINTER(ShellExecuteInfo)]
    call = ShellExecuteInfo(size=api.sizeof(ShellExecuteInfo), mask=0x40 | 0x100,
                            verb="open", file=str(installer), directory=str(installer.parent),
                            show=1, parameters=subprocess.list2cmdline([
                                "/SP-", "/SILENT", "/NORESTART", "/NOCLOSEAPPLICATIONS",
                                f"/DIR={installation}",
                            ]))
    if not launch(api.byref(call)) or not call.process:
        raise OSError("Windows did not start the MdFlow installer.")
    try:
        if wait(call.process, 0xFFFFFFFF) != 0:
            raise OSError("Couldn’t wait for the installer.")
        code = win.DWORD()
        if not exit_code(call.process, api.byref(code)):
            raise OSError("Couldn’t check the installer result.")
        return code.value
    finally:
        close_handle(call.process)


def notify(message):
    api.windll.user32.MessageBoxW(None, message, "MdFlow update", 0x40)


def main():
    version, expected, pid, installation = sys.argv[1:]
    stage = Path(__file__).resolve().parent
    installation = Path(installation)
    installer = stage / f"MdFlow-Setup-Compact-{version}-win-x64.exe"
    with installer.open("rb") as stream:
        if file_digest(stream, "sha256").hexdigest() != expected:
            raise ValueError("The staged installer failed verification.")
    parent = open_process(0x100000, False, int(pid))
    if not parent:
        raise OSError("MdFlow was closed before setup was ready.")
    try:
        (stage / "ready").touch(exist_ok=False)
        if wait(parent, 30_000) != 0:
            return
    finally:
        close_handle(parent)

    try:
        result = run_setup(installer, installation)
        if result:
            notify("Setup didn’t complete. You can reopen MdFlow and try the update again.")
        elif (updated := installation / "MdFlow.exe").is_file():
            subprocess.Popen([str(updated)], cwd=installation)
        else:
            notify("Setup finished. Open MdFlow from the Windows Start menu.")
    finally:
        installer.unlink(missing_ok=True)


if __name__ == "__main__":
    kernel = api.WinDLL("kernel32", use_last_error=True)
    open_process = kernel.OpenProcess
    open_process.argtypes = [win.DWORD, win.BOOL, win.DWORD]
    open_process.restype = win.HANDLE
    wait = kernel.WaitForSingleObject
    wait.argtypes = [win.HANDLE, win.DWORD]
    wait.restype = win.DWORD
    close_handle = kernel.CloseHandle
    close_handle.argtypes = [win.HANDLE]
    exit_code = kernel.GetExitCodeProcess
    exit_code.argtypes = [win.HANDLE, api.POINTER(win.DWORD)]
    try:
        main()
    except (OSError, ValueError) as error:
        notify(str(error))
        sys.exit(1)
