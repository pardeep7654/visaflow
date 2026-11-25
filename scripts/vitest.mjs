/**
 * Runs Vitest from a working directory with an upper-case drive letter.
 *
 * On Windows, a shell cwd of "d:\..." while Node resolves modules as "D:\..."
 * makes Vitest load its runner twice; every suite then fails with
 * "Cannot read properties of undefined (reading 'config')". No-op elsewhere.
 */
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";

const cwd = process.cwd().replace(/^[a-z]:/, (d) => d.toUpperCase());
const require = createRequire(path.join(cwd, "package.json"));
const pkgPath = require.resolve("vitest/package.json");
const bin = path.join(path.dirname(pkgPath), "vitest.mjs");

const child = spawn(process.execPath, [bin, ...process.argv.slice(2)], { cwd, stdio: "inherit" });
child.on("exit", (code, signal) => process.exit(signal ? 1 : (code ?? 1)));
