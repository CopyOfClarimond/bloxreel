// Once per computer with an NVIDIA card of 6 GB or more: node packages/voice/setup.mjs (about 8 GB, Python 3.12 needed).
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const home = join(homedir(), ".bloxreel", "voice"), win = process.platform === "win32";
const py = join(home, "venv", win ? "Scripts/python.exe" : "bin/python");
const run = (cmd, ...args) => execFileSync(cmd, args, { stdio: "inherit" });
mkdirSync(home, { recursive: true });
run(win ? "python" : "python3", "-m", "venv", join(home, "venv"));
run(py, "-m", "pip", "install", "torch", "torchaudio", "--index-url", "https://download.pytorch.org/whl/cu126");
run(py, "-m", "pip", "install", "qwen-tts==0.1.1", "faster-whisper", "soundfile");
copyFileSync(join(dirname(fileURLToPath(import.meta.url)), "qwen.py"), join(home, "qwen.py"));
run(py, join(home, "qwen.py"), "setup");
