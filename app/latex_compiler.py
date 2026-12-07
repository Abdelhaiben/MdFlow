"""Optional Tectonic integration. A staged directory is not an OS sandbox."""

import base64
from contextlib import contextmanager
import os
from pathlib import Path
import re
import signal
import subprocess
from tempfile import TemporaryDirectory
from threading import Event, Lock, Thread
from time import monotonic

from latex_sources import TEXT, validate_tree

REQUIRED_FLAGS = ("--untrusted", "--synctex", "--keep-logs", "--keep-intermediates", "--outdir", "--only-cached")
LOG_LIMIT = 256 * 1024
PDF_LIMIT = 16 * 1024 * 1024
BUILD_LIMIT = 32 * 1024 * 1024
SYNC_LIMIT = 2 * 1024 * 1024
RESOURCE_ERROR = re.compile(r"not (?:in|available in|found in) (?:the )?(?:local )?cache|cached bundle|no cached|not cached|"
                            r"could not open default bundle|no cached resource|error sending request|connection refused|"
                            r"unable to find a suitable format|couldn't find the input file.*\.(?:sty|cls|fmt)|"
                            r"file\s+[\x60'\u2018][^'\u2019\r\n]+\.(?:sty|cls|fmt|fd|def)['\u2019]\s+not found|"
                            r"metric \(TFM\) file or installed font not found", re.I)
COMMENT = re.compile(r"(^|[^\\])((?:\\\\)*)%.*$", re.M)
FILE_ARGUMENT = re.compile(
    r"\\(input|include|includegraphics|InputIfFileExists|IfFileExists|bibliography|bibliographystyle|"
    r"usepackage|RequirePackage|documentclass|LoadClass|lstinputlisting|graphicspath|addbibresource|subfile)\b\*?"
    r"\s*(?:\[[^\]]*\]\s*)*(?:\{((?:[^{}]|\{[^{}]*\})*)\}|([^\s{}%]+))"
)
FILE_PRIMITIVE = re.compile(r"\\(?:openin|openout|readline|XeTeXpicfile|XeTeXpdffile)\b")
ESCAPING_PATH = re.compile(r"(?:^|[,{])\s*(?:[/\\~]|[a-zA-Z]:)|(?:^|[/\\{,])\.\.(?:[/\\},]|$)|\^\^|://")
LOCATED = re.compile(r"^(?:(error|warning|note):\s*)?(.+?\.(?:tex|bib|sty|cls|bst|ltx|tikz|cfg|def|clo)):(\d+):\s*(.+)$", re.I)
BOX_WARNING = re.compile(r"^(?:Overfull|Underfull) \\[hv]box.+?at lines? (\d+)", re.I)


def check_sources(contents):
    """Reject explicit external file references. TeX macros still require trust."""
    for path, data in contents.items():
        if path.suffix.lower() not in TEXT:
            continue
        source = COMMENT.sub(r"\1\2", data.decode("utf-8-sig"))
        for match in FILE_ARGUMENT.finditer(source):
            argument = match[2] if match[2] is not None else match[3]
            if ESCAPING_PATH.search(argument.strip()):
                return str(path), source.count("\n", 0, match.start()) + 1
        match = FILE_PRIMITIVE.search(source)
        if match:
            return str(path), source.count("\n", 0, match.start()) + 1
    return None


def diagnostics(log, main, files, source_root):
    by_path = {str(path).lower(): str(path) for path in files}
    items = []
    seen = set()

    def add(level, message, path=None, line=None):
        item = (level, message[:800], path, line)
        if item not in seen and len(items) < 120:
            seen.add(item)
            items.append(dict(zip(("severity", "message", "path", "line"), item)))

    pending = None
    for raw in log.splitlines():
        text = raw.strip()
        match = LOCATED.match(text)
        if match:
            level, path, line, message = match.groups()
            normalized = path.replace("\\", "/").removeprefix("./")
            root = source_root.as_posix() + "/"
            if normalized.lower().startswith(root.lower()):
                normalized = normalized[len(root):]
            filename = by_path.get(normalized.lower())
            add({"note": "info"}.get(level, level or "error"), message, filename, min(2**31 - 1, int(line[:9])))
        elif text.startswith("! "):
            if pending:
                add("error", pending)
            pending = text[2:]
        elif pending and (match := re.match(r"l\.(\d+)\b", text)):
            add("error", pending, str(main) if len(files) == 1 else None, int(match[1][:9]))
            pending = None
        elif (match := BOX_WARNING.match(text)):
            add("warning", text, str(main) if len(files) == 1 else None, int(match[1][:9]))
        elif (match := re.match(r"(error|warning|note):\s+(.+)", text, re.I)):
            level = match[1].lower()
            add("info" if level == "note" else level, match[2])
        elif (match := re.match(r"(?:LaTeX(?: Font)?|Package \S+) Warning:\s*(.+)", text)):
            add("warning", match[1])
        elif re.search(r"\b(?:undefined (?:citations?|references?)|I couldn't open database file)\b", text, re.I):
            add("warning", text)
    if pending:
        add("error", pending)
    return items


def compiler_environment(stage, network=False):
    env = {key: os.environ[key] for key in ("SYSTEMROOT", "WINDIR", "LANG", "LC_ALL") if key in os.environ}
    env.update({
        "TECTONIC_UNTRUSTED_MODE": "1",
        "TMP": str(stage), "TEMP": str(stage), "TMPDIR": str(stage),
        "XDG_CONFIG_HOME": str(stage), "XDG_DATA_HOME": str(stage), "XDG_CACHE_HOME": str(stage),
    })
    if os.name == "nt":
        # Required by the Windows known-folder APIs used by Tectonic and the font loader.
        env.update({key: os.environ[key] for key in ("APPDATA", "LOCALAPPDATA", "USERPROFILE", "HOMEDRIVE",
                                                    "HOMEPATH", "PROGRAMDATA", "ALLUSERSPROFILE", "PUBLIC")
                    if key in os.environ})
        shared_cache = Path(os.environ.get("LOCALAPPDATA", Path.home())) / "TectonicProject" / "Tectonic"
        env["PATH"] = str(Path(os.environ.get("SYSTEMROOT", r"C:\Windows")) / "System32")
    else:
        shared_cache = Path.home() / ("Library/Caches/Tectonic" if os.uname().sysname == "Darwin" else ".cache/Tectonic")
        env["PATH"] = os.defpath
    configured_cache = Path(os.environ.get("TECTONIC_CACHE_DIR", ""))
    if configured_cache.is_absolute() and not str(configured_cache).startswith(("//", "\\\\")):
        shared_cache = configured_cache
    env["TECTONIC_CACHE_DIR"] = str(shared_cache)
    if not network:
        # Prevent an upstream bundle metadata lookup from going directly to the network.
        env.update({"HTTP_PROXY": "http://127.0.0.1:9", "HTTPS_PROXY": "http://127.0.0.1:9", "ALL_PROXY": "http://127.0.0.1:9"})
    return env


def engine_path(selected):
    name = "tectonic.exe" if os.name == "nt" else "tectonic"
    if selected is not None and (not isinstance(selected, str) or len(selected) > 4096 or "\0" in selected):
        raise ValueError("Choose a local Tectonic executable.")
    if selected:
        path = Path(selected)
        if not path.is_absolute() or path.name.lower() != name or str(path).startswith(("//", "\\\\")):
            raise ValueError(f"Choose a local file named {name}.")
        candidates = [path]
    else:
        candidates = [Path(item) / name for item in os.get_exec_path() if Path(item).is_absolute()]
    for path in candidates:
        if path.is_file() and os.access(path, os.X_OK):
            resolved = path.resolve()
            if not str(resolved).startswith(("//", "\\\\")) and (os.name != "nt" or resolved.suffix.lower() == ".exe"):
                return resolved
    raise ValueError("Tectonic is unavailable. Install it or choose the local executable.")


@contextmanager
def process_limits(child):
    if os.name != "nt":
        yield
        return
    from ctypes import Structure, WinDLL, byref, c_size_t, c_ulonglong, sizeof
    from ctypes.wintypes import BOOL, DWORD, HANDLE, LARGE_INTEGER, LPVOID

    class BasicLimits(Structure):
        _fields_ = [("process_time", LARGE_INTEGER), ("job_time", LARGE_INTEGER), ("flags", DWORD),
                    ("min_working_set", c_size_t), ("max_working_set", c_size_t), ("max_processes", DWORD),
                    ("affinity", c_size_t), ("priority", DWORD), ("scheduling", DWORD)]

    class JobLimits(Structure):
        _fields_ = [("basic", BasicLimits), ("io_counters", c_ulonglong * 6),
                    ("process_memory", c_size_t), ("job_memory", c_size_t),
                    ("peak_process_memory", c_size_t), ("peak_job_memory", c_size_t)]

    api = WinDLL("kernel32", use_last_error=True)
    api.CreateJobObjectW.argtypes = [LPVOID, LPVOID]
    api.CreateJobObjectW.restype = HANDLE
    api.SetInformationJobObject.argtypes = [HANDLE, DWORD, LPVOID, DWORD]
    api.SetInformationJobObject.restype = BOOL
    api.AssignProcessToJobObject.argtypes = [HANDLE, HANDLE]
    api.AssignProcessToJobObject.restype = BOOL
    api.CloseHandle.argtypes = [HANDLE]
    api.CloseHandle.restype = BOOL
    job = api.CreateJobObjectW(None, None)
    if not job:
        yield
        return
    try:
        limits = JobLimits()
        # ACTIVE_PROCESS, PROCESS_MEMORY and KILL_ON_JOB_CLOSE.
        limits.basic.flags = 0x0008 | 0x0100 | 0x2000
        limits.basic.max_processes = 1
        limits.process_memory = 768 * 1024 * 1024
        if api.SetInformationJobObject(job, 9, byref(limits), sizeof(limits)):
            api.AssignProcessToJobObject(job, int(child._handle))
        yield
    finally:
        api.CloseHandle(job)


def output_size(output):
    total = 0
    for item in output.rglob("*"):
        try:
            if item.is_file() and not item.is_symlink():
                total += item.stat().st_size
        except FileNotFoundError:
            continue
        if total > BUILD_LIMIT:
            break
    return total


def run_engine(args, cwd, env, timeout, cancel, output=None):
    log = bytearray()
    truncated = False
    with subprocess.Popen(
        args, cwd=cwd, env=env, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
        shell=False, creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
        start_new_session=os.name != "nt",
    ) as child, process_limits(child):
        def drain():
            nonlocal truncated
            while chunk := child.stdout.read1(8192):
                room = LOG_LIMIT - len(log)
                log.extend(chunk[:room])
                truncated |= len(chunk) > room

        reader = Thread(target=drain, daemon=True)
        reader.start()
        deadline = monotonic() + timeout
        problem = None
        try:
            while True:
                if cancel.is_set():
                    problem = "Compilation cancelled."
                elif monotonic() >= deadline:
                    problem = "Tectonic reached the time limit."
                elif output is not None and output_size(output) > BUILD_LIMIT:
                    problem = "Tectonic reached the build output size limit."
                if problem or child.poll() is not None:
                    break
                cancel.wait(0.05)
        finally:
            if child.poll() is None:
                if os.name == "nt":
                    child.kill()
                else:
                    try:
                        os.killpg(child.pid, signal.SIGKILL)
                    except ProcessLookupError:
                        pass
            child.wait()
            reader.join()
    return child.returncode, log.decode("utf-8", errors="replace") + ("\n[Build output truncated.]" if truncated else ""), problem


def test_engine(selected, stage, cancel, runner=run_engine):
    path = engine_path(selected)
    env = compiler_environment(stage)
    code, version, problem = runner([str(path), "--version"], stage, env, 5, cancel)
    if problem:
        raise ValueError(problem)
    match = re.search(r"(?im)^tectonic\s+(\d+)\.(\d+)\.(\d+)([+.-][\w.+-]+)?\b", version)
    if code or not match or tuple(map(int, match.groups()[:3])) < (0, 17, 0):
        raise ValueError("Use Tectonic 0.17.0 or later.")
    code, help_text, problem = runner([str(path), "--help"], stage, env, 5, cancel)
    if problem:
        raise ValueError(problem)
    if code or any(not re.search(r"(?<!\S)" + option + r"(?=[\s,]|$)", help_text) for option in REQUIRED_FLAGS):
        raise ValueError("This Tectonic executable is missing required compile options.")
    return {"path": str(path), "version": match[0].split()[1]}


def artifact(path, limit, prefix=None):
    if not path.is_file() or path.is_symlink() or path.stat().st_size > limit:
        return None
    with path.open("rb") as source:
        data = source.read(limit + 1)
    return data if len(data) <= limit and (not prefix or data.startswith(prefix)) else None


class LatexCompiler:
    def __init__(self, runner=run_engine):
        self.jobs = {}
        self.pending_cancellations = {}
        self.lock = Lock()
        self.runner = runner

    def test(self, selected):
        with TemporaryDirectory(prefix="mdflow-tectonic-") as stage:
            return test_engine(selected, Path(stage), Event(), self.runner)

    def cancel(self, job):
        with self.lock:
            if job in self.jobs:
                self.jobs[job].set()
            elif re.fullmatch(r"[a-f0-9-]{36}", job):
                self.pending_cancellations[job] = monotonic()
                if len(self.pending_cancellations) > 16:
                    self.pending_cancellations.pop(next(iter(self.pending_cancellations)))

    def compile(self, payload):
        job = payload.get("job")
        if not isinstance(job, str) or not re.fullmatch(r"[a-f0-9-]{36}", job):
            raise ValueError("Invalid LaTeX build request.")
        cancel = Event()
        with self.lock:
            if self.jobs:
                raise ValueError("Wait for the current LaTeX build or cancel it before starting another.")
            cancelled_at = self.pending_cancellations.pop(job, None)
            if cancelled_at is not None and monotonic() - cancelled_at < 60:
                return {"message": "Compilation cancelled."}
            self.jobs[job] = cancel
        try:
            tree = payload.get("tree")
            main, contents = validate_tree(tree)
            if tree["imported"] and payload.get("confirmed") is not True:
                raise ValueError("Confirm you trust this project's source before compiling.")
            unsafe = check_sources(contents)
            if unsafe:
                path, line = unsafe
                message = "Use project-relative paths and standard LaTeX file commands."
                return {"message": message, "diagnostics": [{"severity": "error", "path": path, "line": line, "message": message}]}
            return self.compile_snapshot(payload, main, contents, cancel)
        finally:
            with self.lock:
                self.jobs.pop(job, None)

    def compile_snapshot(self, payload, main, contents, cancel):
        with TemporaryDirectory(prefix="mdflow-latex-") as folder:
            stage = Path(folder)
            source, output, scratch = (stage / name for name in ("source", "output", "scratch"))
            for directory in (source, output, scratch):
                directory.mkdir()
            engine = test_engine(payload.get("engine"), scratch, cancel, self.runner)
            for path, data in contents.items():
                target = source.joinpath(*path.parts)
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(data)
            network = payload.get("allowPackages") is True
            args = [engine["path"], "--untrusted", "--synctex", "--keep-logs", "--keep-intermediates",
                    "--outdir", str(output)]
            if not network:
                args.append("--only-cached")
            args.extend(("--", "./" + main.as_posix()))
            code, console, problem = self.runner(args, source, compiler_environment(scratch, network), 180 if network else 60, cancel, output)
            log_data = artifact(output / (main.stem + ".log"), LOG_LIMIT)
            log = console + ("\n\n" + log_data.decode("utf-8", errors="replace") if log_data else "")
            log = log[:LOG_LIMIT]
            result = {"log": log, "engine": engine["version"], "diagnostics": diagnostics(log, main, contents, source)}
            if problem or cancel.is_set():
                return {**result, "message": problem or "Compilation cancelled."}
            if code:
                missing = not network and bool(RESOURCE_ERROR.search(log))
                return {**result, "needsPackages": missing, "message":
                        "Required TeX resources are missing from the offline cache." if missing else "Compilation failed."}
            if output_size(output) > BUILD_LIMIT:
                return {**result, "message": "Tectonic reached the build output size limit."}
            pdf = artifact(output / (main.stem + ".pdf"), PDF_LIMIT, b"%PDF-")
            if not pdf:
                return {**result, "message": "Tectonic produced no readable PDF within the 16 MB preview limit."}
            sync = artifact(output / (main.stem + ".synctex.gz"), SYNC_LIMIT, b"\x1f\x8b")
            return {**result, "pdf": base64.b64encode(pdf).decode("ascii"),
                    "synctex": base64.b64encode(sync).decode("ascii") if sync else None}
