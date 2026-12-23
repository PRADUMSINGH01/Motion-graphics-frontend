import { spawn } from "node:child_process";

export interface CommandResult {
  stdout: Buffer;
  stderr: string;
  code: number;
}

export class CommandError extends Error {
  constructor(public readonly command: string, public readonly args: string[], public readonly result: CommandResult) {
    super(`${command} exited with ${result.code}: ${result.stderr.slice(-1200)}`);
    this.name = "CommandError";
  }
}

/**
 * Runs a binary directly with an argument array (never through a shell) and
 * captures bounded stdio. Intended for trusted FFmpeg/FFprobe arguments built
 * from validated job metadata.
 */
export function runCommand(command: string, args: string[], opts: { onStdout?: (chunk: Buffer) => void; maxStdoutBytes?: number; maxStderrBytes?: number } = {}): Promise<CommandResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { windowsHide: true, shell: false, stdio: ["ignore", "pipe", "pipe"] });
    const chunks: Buffer[] = [];
    let stdoutBytes = 0;
    let stderr = "";
    const maxOut = opts.maxStdoutBytes ?? 64 * 1024 * 1024;
    const maxErr = opts.maxStderrBytes ?? 256 * 1024;
    child.stdout.on("data", (chunk: Buffer) => {
      stdoutBytes += chunk.length;
      if (stdoutBytes > maxOut) {
        child.kill();
        reject(new Error(`${command} produced more than ${maxOut} bytes on stdout`));
        return;
      }
      if (opts.onStdout) opts.onStdout(chunk);
      else chunks.push(chunk);
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
      if (stderr.length > maxErr) stderr = stderr.slice(-maxErr);
    });
    child.on("error", (error) => reject(error));
    child.on("close", (code) => {
      const result: CommandResult = { stdout: Buffer.concat(chunks), stderr, code: code ?? -1 };
      if (code === 0) resolve(result);
      else reject(new CommandError(command, args, result));
    });
  });
}

export interface ProgressUpdate {
  frame?: number;
  outTimeUs?: number;
  speed?: string;
  progress?: string;
}

/** Runs FFmpeg with machine-readable progress on stdout. */
export async function runFfmpeg(args: string[], onProgress?: (u: ProgressUpdate) => void): Promise<void> {
  const fullArgs = ["-hide_banner", "-nostdin", "-y", "-progress", "pipe:1", "-nostats", ...args];
  let residual = "";
  let current: ProgressUpdate = {};
  await runCommand("ffmpeg", fullArgs, {
    onStdout(chunk) {
      residual += chunk.toString("utf8");
      const lines = residual.split(/\r?\n/);
      residual = lines.pop() ?? "";
      for (const line of lines) {
        const eq = line.indexOf("=");
        if (eq < 0) continue;
        const key = line.slice(0, eq);
        const value = line.slice(eq + 1);
        if (key === "frame") current.frame = Number(value);
        else if (key === "out_time_us" || key === "out_time_ms") current.outTimeUs = Number(value);
        else if (key === "speed") current.speed = value;
        else if (key === "progress") {
          current.progress = value;
          onProgress?.({ ...current });
          if (value === "end") current = {};
        }
      }
    },
  });
}
