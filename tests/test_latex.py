import base64
import importlib.util
from io import BytesIO
import json
from pathlib import Path
import os
import shutil
import stat
import sys
from tempfile import TemporaryDirectory
from threading import Event
import unittest
from unittest.mock import patch
from uuid import uuid4
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

APP_DIR = Path(__file__).resolve().parents[1] / "app"
with patch.object(sys, "path", [str(APP_DIR), *sys.path]):
    spec = importlib.util.spec_from_file_location("mdflow_latex_test_app", APP_DIR / "app.py")
    application = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(application)
    from latex_compiler import LatexCompiler, LOG_LIMIT, REQUIRED_FLAGS, compiler_environment, run_engine
    from latex_sources import export_source_zip, import_source_zip, validate_tree
    from project_archive import pack_project, unpack_project


def tree(imported=False):
    return {"version": 1, "main": "entry", "imported": imported, "files": [
        {"id": "entry", "path": "main.tex", "data": r"\documentclass{article}\input{chapters/method}"},
        {"id": "chapter", "path": "chapters/method.tex", "data": r"\section{Methods}\cite{knuth}\label{sec:methods}"},
        {"id": "bib", "path": "references.bib", "data": "@book{knuth, title={The TeXbook}}"},
        {"id": "plot", "path": "figures/curve.pdf", "data": base64.b64encode(b"%PDF-1.4\n").decode()},
    ]}


class LatexTests(unittest.TestCase):
    def test_source_zip_preserves_files_and_rejects_unsafe_entries(self):
        main, files = validate_tree(tree())
        restored = import_source_zip(export_source_zip(tree()))
        self.assertTrue(restored["imported"])
        self.assertEqual(validate_tree(restored), (main, files))
        symlink = ZipInfo("linked.tex")
        symlink.create_system = 3
        symlink.external_attr = (stat.S_IFLNK | 0o777) << 16
        for name, data in [("../bad.tex", ""), ("C:/bad.tex", ""), ("MAIN.TEX", ""), ("app.exe", ""),
                           ("figures/file.pdf", "not a PDF"), ("main.tex/child.tex", ""), ("a.tex", " " * (2**21 + 1)),
                           (symlink, "target.tex")]:
            with self.subTest(name=name):
                stream = BytesIO()
                with ZipFile(stream, "w", ZIP_DEFLATED) as archive:
                    archive.writestr("main.tex", "A document")
                    archive.writestr(name, data)
                with self.assertRaises(ValueError):
                    import_source_zip(stream.getvalue())

    def test_archive_supports_latex_and_keeps_version_one(self):
        row = {"id": "doc", "name": "Study", "kind": "latex", "schema": 3, "settings": {}, "details": {},
               "assetIds": [], "references": [], "content": json.dumps(tree())}
        archive = {"version": 2, "project": {"id": "proj", "name": "Study", "defaultPreset": None},
                   "presets": [], "templates": {}, "assets": {}, "documents": [row]}
        saved = unpack_project(pack_project(archive))
        self.assertEqual(validate_tree(json.loads(saved["documents"][0]["content"])), validate_tree(tree()))
        with self.assertRaises(ValueError):
            pack_project({**archive, "version": 1})
        self.assertEqual(unpack_project(pack_project({**archive, "version": 1, "documents": []}))["version"], 1)

    def test_compiler_uses_fixed_safe_arguments_and_clears_staging(self):
        with TemporaryDirectory(prefix="mdflow-fake-tectonic-") as folder:
            executable = Path(folder) / ("tectonic.exe" if os.name == "nt" else "tectonic")
            executable.touch()
            executable.chmod(0o700)
            calls = []

            def runner(args, cwd, env, timeout, cancel, output=None):
                self.assertEqual(Path(args[0]), executable.resolve())
                calls.append((args[1:], cwd, env))
                if args[1] == "--version":
                    return 0, "Tectonic 0.17.0", None
                if args[1] == "--help":
                    return 0, " ".join(REQUIRED_FLAGS), None
                self.assertEqual(args[-2:], ["--", "./main.tex"])
                self.assertEqual(env["TECTONIC_UNTRUSTED_MODE"], "1")
                self.assertTrue(all(option in args for option in REQUIRED_FLAGS[:-1]))
                self.assertNotIn("--shell-escape", args)
                self.assertTrue((cwd / "chapters/method.tex").is_file())
                if "--only-cached" in args:
                    self.assertEqual(env["HTTPS_PROXY"], "http://127.0.0.1:9")
                    return 1, "error: no cached resource for article.cls", None
                self.assertNotIn("HTTPS_PROXY", env)
                (output / "main.pdf").write_bytes(b"%PDF-1.4\n")
                (output / "main.synctex.gz").write_bytes(b"\x1f\x8bexample")
                return 0, "warning: chapters/method.tex:1: Citation was undefined", None

            compiler = LatexCompiler(runner)
            self.assertEqual(compiler.test(str(executable))["version"], "0.17.0")
            payload = {"job": str(uuid4()), "engine": str(executable), "tree": tree(True)}
            with self.assertRaisesRegex(ValueError, "Confirm"):
                compiler.compile(payload)
            payload["confirmed"] = True
            self.assertTrue(compiler.compile(payload)["needsPackages"])
            success = compiler.compile({**payload, "allowPackages": True})
            self.assertTrue(success["pdf"] and success["synctex"])
            self.assertEqual((success["diagnostics"][0]["path"], success["diagnostics"][0]["line"]), ("chapters/method.tex", 1))
            self.assertTrue(all(not cwd.exists() for _, cwd, _ in calls))
            unsafe = tree()
            unsafe["files"][0]["data"] = r"\includegraphics*[scale=1]{../outside.pdf}"
            self.assertIn("project-relative", compiler.compile({**payload, "tree": unsafe})["message"])
            old = LatexCompiler(lambda *args: (0, "Tectonic 0.16.9", None))
            with self.assertRaisesRegex(ValueError, "0.17.0"):
                old.test(str(executable))
            missing = LatexCompiler(lambda args, *_: (0, "Tectonic 0.17.0" if args[1] == "--version" else "--only-cached", None))
            with self.assertRaisesRegex(ValueError, "required compile options"):
                missing.test(str(executable))

    def test_child_timeout_cancel_log_and_output_limits(self):
        with TemporaryDirectory(prefix="mdflow-tectonic-process-") as folder:
            cwd = Path(folder)
            env = compiler_environment(cwd)
            args = [sys.executable, "-I", "-c"]
            result = run_engine([*args, "print('x' * 400000)"], cwd, env, 5, Event())
            self.assertEqual(result[0], 0)
            self.assertIn("truncated", result[1])
            self.assertLess(len(result[1]), LOG_LIMIT + 100)
            self.assertIn("time limit", run_engine([*args, "import time; time.sleep(15)"], cwd, env, 0.2, Event())[2])
            cancel = Event()
            cancel.set()
            self.assertIn("cancelled", run_engine([*args, "import time; time.sleep(15)"], cwd, env, 5, cancel)[2])
            output = cwd / "output"
            output.mkdir()
            (output / "limit.log").write_bytes(b"")
            with (output / "limit.log").open("ab") as oversized:
                oversized.truncate(33 * 1024 * 1024)
            self.assertIn("output size limit", run_engine([*args, "import time; time.sleep(15)"], cwd, env, 5, Event(), output)[2])

    @unittest.skipUnless(shutil.which("pandoc"), "Pandoc is required for conversion")
    def test_markdown_conversion_is_reviewable_latex_with_citations(self):
        value = application.markdown_to_latex({
            "markdown": "# Study\n\nRead [@sample].\n\n| A | B |\n|---|---|\n| 3 | 4 |\n\n$$x^2=4$$\n",
        }, shutil.which("pandoc"))
        main, files = validate_tree(value["tree"])
        self.assertIn(rb"\section{Study}", files[main])
        self.assertIn(rb"\citep{sample}", files[main])
        self.assertIn(rb"\begin{longtable}", files[main])
        self.assertIn(rb"x^2=4", files[main])
        self.assertIn(rb"\bibliography{references}", files[main])
        self.assertIn("references.bib", str(list(files)))
        self.assertTrue(value["warnings"])
