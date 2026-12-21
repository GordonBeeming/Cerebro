"""Bundle the existing reporting skill and only its Node runtime dependencies."""
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED
import sys

if len(sys.argv) != 2:
    sys.exit("Usage: package-cloud-skill.py OUTPUT.zip")

root = Path(__file__).resolve().parents[1]
skill = root / ".agents/skills/cerebro-report/SKILL.md"
text = skill.read_text()
start = text.find("Use the installed")
end = text.find("Use a fresh stable key")
if start < 0 or end <= start:
    sys.exit("Cannot identify the local setup instructions in cerebro-report/SKILL.md")
text = text[:start] + """Run from the project directory using Node 24 or newer. Use the installed skill directory as the base for the script path. Send one JSON object on stdin to `node "<skill-directory>/collector/report.mjs"`. This cloud bundle reports to https://cerebro.gordonbeeming.dev. It requires CEREBRO_API_KEY from a trusted runtime secret manager. Never print, store or request the key in chat. If unavailable, report the missing integration and stop. """ + text[end:]
guard = """if (!process.env.CEREBRO_API_KEY) throw Error("Missing runtime CEREBRO_API_KEY");
process.env.CEREBRO_SOURCE = "Cloud";
process.env.CEREBRO_URL = "https://cerebro.gordonbeeming.dev";
await import("./report-core.mjs");
"""
with ZipFile(sys.argv[1], "w", ZIP_DEFLATED) as bundle:
    bundle.writestr("cerebro-report/SKILL.md", text)
    bundle.writestr("cerebro-report/collector/report.mjs", guard)
    bundle.write(root / "collector/report.mjs", "cerebro-report/collector/report-core.mjs")
    for name in ("push", "register", "inspect", "outbox"):
        path = f"collector/{name}.mjs"
        bundle.write(root / path, "cerebro-report/" + path)
