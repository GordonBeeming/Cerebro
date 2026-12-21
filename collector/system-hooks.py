"""Small macOS privileged writer. Only merge Cerebro's UID-scoped Codex entries."""
import json
import os
from pathlib import Path
import shlex
import stat
import sys
import tempfile
import time

EVENTS = ("SessionStart", "UserPromptSubmit", "PermissionRequest",
          "PostToolUse", "Stop", "SessionEnd")


def merge(config, uid, node, script, remove):
    if uid <= 0 or not all(os.path.isabs(p) for p in (node, script)):
        raise ValueError("Expected a non-root account and absolute paths")
    prefix = f'if [ "$(/usr/bin/id -u)" = "{uid}" ]; then # cerebro-{uid}\n'
    if not isinstance(config, dict) or not isinstance(config.get("hooks", {}), dict):
        raise ValueError("Expected a Codex settings object with a hooks mapping")
    hooks = config.setdefault("hooks", {})
    for event in EVENTS:
        entries = hooks.get(event, [])
        kept = []
        if not isinstance(entries, list):
            raise ValueError(f"Expected a list of Codex {event} hook groups")
        for index, entry in enumerate(entries):
            commands = entry.get("hooks") if isinstance(entry, dict) else None
            if not isinstance(commands, list) or not all(
                isinstance(c, dict) and isinstance(c.get("command", ""), str) for c in commands
            ):
                raise ValueError(f"Expected a hooks list in Codex {event} group {index + 1}")
            remaining = [c for c in commands if not c.get("command", "").startswith(prefix)]
            if remaining or not commands:
                kept.append(dict(entry, hooks=remaining))
        if not remove:
            command = prefix + "exec " + shlex.join([node, script, "Codex", event]) + "\nfi"
            timeout = 3 if event == "SessionEnd" else 5
            kept.append({"hooks": [{"type": "command", "command": command, "timeout": timeout}]})
        if kept:
            hooks[event] = kept
        else:
            hooks.pop(event, None)
    return config


def update(directory, uid, node, script, remove):
    if remove and not directory.exists():
        return
    directory.mkdir(mode=0o755, exist_ok=True)
    target = directory / "hooks.json"
    for p in (directory, target):
        if p.is_symlink():
            raise ValueError("Refusing a symlink in managed configuration")
        if p.exists() and (p.stat().st_uid != os.geteuid() or p.stat().st_mode & 0o022):
            raise ValueError("Managed configuration must be administrator-controlled")
    if not target.exists() and remove:
        return
    old = target.read_bytes() if target.exists() else None
    config = json.loads(old) if old is not None else {}
    updated = merge(config, uid, node, script, remove)
    if old is not None and json.loads(old) == updated:
        return
    mode = stat.S_IMODE(target.stat().st_mode) if old is not None else 0o644
    if old is not None:
        backup = directory / ("hooks.json.before-cerebro-" + str(time.time_ns()))
        with backup.open("xb") as f:
            f.write(old)
    with tempfile.NamedTemporaryFile(dir=directory, delete=False) as f:
        f.write((json.dumps(updated, indent=2) + "\n").encode())
        os.fchmod(f.fileno(), mode)
    os.replace(f.name, target)


if __name__ == "__main__":
    if len(sys.argv) != 5 or sys.argv[4] not in ("install", "remove") or not sys.argv[1].isdecimal():
        sys.exit("Usage: system-hooks.py UID NODE SCRIPT install|remove")
    if os.geteuid() != 0:
        raise PermissionError("Administrator approval is required")
    os.umask(0o077)
    directory = Path("/private/etc/codex")
    if not directory.exists() and sys.argv[4] != "remove":
        directory.mkdir(mode=0o755)
        directory.chmod(0o755)
    update(directory, int(sys.argv[1]), sys.argv[2], sys.argv[3], sys.argv[4] == "remove")
