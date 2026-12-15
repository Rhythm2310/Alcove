import { existsSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const stageExe = join(root, "out", "Alcove.stage.exe");
const outExe = join(root, "out", "Alcove.exe");

async function runStep(cmd: string[]) {
  const proc = Bun.spawn(cmd, {
    cwd: root,
    stdout: "inherit",
    stderr: "inherit",
  });
  const code = await proc.exited;
  if (code !== 0) {
    throw new Error(`Command failed (${code}): ${cmd.join(" ")}`);
  }
}

async function withBusyRetry<T>(fn: () => T): Promise<T> {
  for (let attempt = 0; attempt < 15; attempt++) {
    try {
      return fn();
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if ((code === "EBUSY" || code === "EPERM") && attempt < 14) {
        await Bun.sleep(150);
        continue;
      }
      throw err;
    }
  }
  throw new Error("Exhausted file lock retries.");
}

await runStep(["bun", "run", "build"]);
await runStep([
  "bun",
  "build",
  "--compile",
  "--minify",
  "--windows-hide-console",
  "--windows-title=Alcove",
  "./index.ts",
  "--outfile",
  "out/Alcove.stage.exe",
]);

if (process.platform === "win32") {
  const bytes = await withBusyRetry(() => readFileSync(stageExe));
  const peOffset = bytes.readInt32LE(0x3c);
  const sig = bytes.toString("ascii", peOffset, peOffset + 4);
  if (sig !== "PE\0\0") {
    throw new Error(`Unexpected PE signature at 0x${peOffset.toString(16)}`);
  }
  const subOffset = peOffset + 0x5c;
  const before = bytes.readUInt16LE(subOffset);
  if (before !== 2) {
    // Patch Windows PE subsystem to IMAGE_SUBSYSTEM_WINDOWS_GUI (2) so Windows never allocates a cmd window
    bytes.writeUInt16LE(2, subOffset);
  }
  try {
    await withBusyRetry(() => writeFileSync(outExe, bytes));
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "EBUSY" || code === "EPERM") {
      throw new Error(
        `Cannot overwrite ${outExe} because Alcove.exe is currently running. Close Alcove.exe and re-run \`bun run compile\`.`,
      );
    }
    throw err;
  } finally {
    try {
      if (existsSync(stageExe)) unlinkSync(stageExe);
    } catch {
      // Ignore transient antivirus lock on stage cleanup
    }
  }
  const verified = readFileSync(outExe).readUInt16LE(subOffset);
  if (verified !== 2) {
    throw new Error(`Failed to set PE subsystem to GUI (got ${verified})`);
  }
  console.log(`Patched PE subsystem (${before} -> ${verified} GUI) on ${outExe}`);
} else {
  const bytes = readFileSync(stageExe);
  writeFileSync(outExe, bytes);
  if (existsSync(stageExe)) unlinkSync(stageExe);
}
