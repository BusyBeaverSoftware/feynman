# The Python half of the Python lab runtime (spec: Platform & Stack » Lab runtimes and sandboxing). python-worker.js
# runs this file inside Pyodide and then calls `run_lab` or `test_lab`. lab-runner.test.ts runs it in Node.
import contextlib
import importlib
import io
import os
import shutil
import sys
import traceback
import types

LAB_DIR = "/home/pyodide/lab"
TEST_FILE = "<test>"

# A cached .pyc could outlive the source it came from, since every test writes the files again.
sys.dont_write_bytecode = True


def _drop_lab_modules():
    """Forgets every module imported from the lab folder, so the next import runs the file again."""
    stale = []
    for name, module in list(sys.modules.items()):
        namespace = getattr(module, "__dict__", None)
        if not isinstance(namespace, dict):
            continue
        # A package without __init__.py has no __file__, only a __path__.
        paths = [namespace.get("__file__"), *list(namespace.get("__path__", []))]
        if any(isinstance(path, str) and path.startswith(LAB_DIR + "/") for path in paths):
            stale.append(name)
    for name in stale:
        del sys.modules[name]


def _prepare(files):
    """Writes the lab's files into an empty lab folder and makes it the working and first import directory."""
    _drop_lab_modules()
    os.chdir("/")
    shutil.rmtree(LAB_DIR, ignore_errors=True)
    os.makedirs(LAB_DIR)
    for path, source in files.items():
        full = os.path.join(LAB_DIR, path)
        os.makedirs(os.path.dirname(full), exist_ok=True)
        with open(full, "w", encoding="utf-8") as file:
            file.write(source)
    os.chdir(LAB_DIR)
    if LAB_DIR in sys.path:
        sys.path.remove(LAB_DIR)
    sys.path.insert(0, LAB_DIR)
    importlib.invalidate_caches()


def _execute(files, entry, name):
    """Runs the entry file as the module `name`, in fresh globals, and returns those globals."""
    module = types.ModuleType(name)
    module.__file__ = os.path.join(LAB_DIR, entry)
    sys.modules[name] = module
    sys.argv = [entry]
    exec(compile(files[entry], entry, "exec"), module.__dict__)
    return module.__dict__


@contextlib.contextmanager
def _isolated(name, stdin):
    """Gives lab code its own stdin, and puts back what it may have replaced."""
    saved = sys.stdin, sys.stdout, sys.stderr, sys.argv
    previous = sys.modules.get(name)
    sys.stdin = io.StringIO(stdin)
    try:
        yield
    finally:
        sys.stdin, sys.stdout, sys.stderr, sys.argv = saved
        if previous is None:
            sys.modules.pop(name, None)
        else:
            sys.modules[name] = previous


def _describe(error):
    try:
        message = str(error)
    except Exception:
        message = "<unprintable>"
    name = type(error).__name__
    return f"{name}: {message}" if message else name


def _relative(filename):
    return filename.removeprefix(LAB_DIR + "/")


def _trim(report, files):
    """Keeps only the frames in the lab's own files and in test code, with paths relative to the lab folder."""
    frames = []
    for frame in report.stack:
        filename = _relative(frame.filename)
        if filename in files or filename == TEST_FILE:
            frame.filename = filename
            frames.append(frame)
    report.stack = traceback.StackSummary.from_list(frames)
    if getattr(report, "filename", None):  # a SyntaxError names its file apart from the stack
        report.filename = _relative(report.filename)
    for chained in (report.__cause__, report.__context__, *(getattr(report, "exceptions", None) or [])):
        if chained is not None:
            _trim(chained, files)


def _print_traceback(error, files):
    report = traceback.TracebackException.from_exception(error)
    _trim(report, files)
    sys.stderr.write("".join(report.format()))


def _exited_ok(exit_request):
    return exit_request.code is None or exit_request.code == 0


def _flush():
    for stream in (sys.stdout, sys.stderr):
        with contextlib.suppress(Exception):
            stream.flush()


def run_lab(files, entry, stdin):
    """Runs `entry` as __main__. Output goes to sys.stdout and sys.stderr."""
    with _isolated("__main__", stdin):
        # So that what was printed before a timeout has already arrived.
        with contextlib.suppress(Exception):
            sys.stdout.reconfigure(line_buffering=True)
        try:
            _prepare(files)
            if entry not in files:
                raise FileNotFoundError(f'no file "{entry}"')
            _execute(files, entry, "__main__")
        except SystemExit as exit_request:
            if _exited_ok(exit_request):
                return {"exitOk": True}
            if not isinstance(exit_request.code, int):
                print(exit_request.code, file=sys.stderr)
            return {"exitOk": False, "error": _describe(exit_request)}
        except BaseException as error:
            _print_traceback(error, files)
            return {"exitOk": False, "error": _describe(error)}
        finally:
            _flush()
        return {"exitOk": True}


def _run_test(files, entry, test):
    test_id = test["testId"]
    is_assert = test["kind"] == "assert"
    # An assert test imports the entry under its module name, so its `if __name__ == "__main__":` block does not run.
    name = entry.removesuffix(".py").replace("/", ".") if is_assert else "__main__"
    captured = io.TextIOWrapper(io.BytesIO(), encoding="utf-8", write_through=True)

    def failed(message):
        return {"testId": test_id, "passed": False, "message": message}

    with _isolated(name, test.get("stdin") or ""):
        try:
            _prepare(files)
            with contextlib.redirect_stdout(captured):
                try:
                    namespace = _execute(files, entry, name)
                    if is_assert:
                        exec(compile(test.get("code") or "", TEST_FILE, "exec"), namespace)
                except SystemExit as exit_request:
                    # Exiting early would otherwise pass an assert test whose assertions never ran.
                    if is_assert or not _exited_ok(exit_request):
                        raise
                captured.flush()
                stdout = captured.buffer.getvalue().decode("utf-8", errors="replace")
        except BaseException as error:
            return failed(_describe(error))

    if is_assert or stdout.rstrip() == (test.get("expectedStdout") or "").rstrip():
        return {"testId": test_id, "passed": True}
    # The expected text stays out of the message: it would give away a hidden test.
    return failed("stdout did not match")


def test_lab(files, entry, tests):
    """Runs each test against a fresh copy of the lab. Without `entry`, the only Python file is the entry."""
    if entry is None:
        sources = [path for path in files if path.endswith(".py")]
        entry = sources[0] if len(sources) == 1 else None
    if entry not in files:
        message = "no entry file" if entry is None else f'no file "{entry}"'
        return [{"testId": test["testId"], "passed": False, "message": message} for test in tests]
    return [_run_test(files, entry, test) for test in tests]
