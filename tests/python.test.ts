import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import extension, { executor as pythonExecutor } from "../index.ts";
import { runPython } from "../run.ts";

const PIPELINER = path.resolve(import.meta.dirname, "..", "..", "pipeliner");
const { registerExecutor } = await import(path.join(PIPELINER, "executor", "registry.ts"));
const { registerBuiltinExecutors } = await import(path.join(PIPELINER, "executor", "builtin", "index.ts"));
const { executePipeline } = await import(path.join(PIPELINER, "executor", "executor.ts"));
const { parsePipeline, validatePipeline } = await import(path.join(PIPELINER, "pipeline", "parser.ts"));
const { generateReport } = await import(path.join(PIPELINER, "reporter", "report.ts"));
const { initDebugLogger, resetDebugLogger, getLogPath } = await import(path.join(PIPELINER, "debug-logger.ts"));

let passed = 0;
let failed = 0;

function assert(condition: boolean, message: string): void {
  if (condition) { console.log(`  PASS: ${message}`); passed++;
  } else { console.error(`  FAIL: ${message}`); failed++; }
}

registerBuiltinExecutors();
registerExecutor(pythonExecutor, "global");

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pipeliner-python-")));
process.on("exit", () => {
  process.chdir(os.tmpdir());
  fs.rmSync(root, { recursive: true, force: true });
});
const scripts = path.join(root, ".pi", "scripts");
fs.mkdirSync(scripts, { recursive: true });
fs.writeFileSync(path.join(root, ".git"), "");
process.chdir(root);
fs.writeFileSync(path.join(scripts, "args.py"), "import sys\nprint('|'.join(sys.argv[1:]))\n");
fs.writeFileSync(path.join(scripts, "fail.py"), "import sys\nprint('out')\nprint('err', file=sys.stderr)\nsys.exit(3)\n");
fs.writeFileSync(path.join(scripts, "slow.py"), "import os, time\nprint(os.getpid(), flush=True)\ntime.sleep(30)\n");
fs.writeFileSync(path.join(scripts, "pid.py"), "import os, sys, time\nwith open(sys.argv[1], 'w') as file:\n    print(os.getpid(), file=file)\ntime.sleep(20)\n");
fs.writeFileSync(path.join(scripts, "cwd.py"), "import os\nprint(os.getcwd())\n");
fs.writeFileSync(path.join(scripts, "killed.py"), "import os, signal\nos.kill(os.getpid(), signal.SIGKILL)\n");
fs.writeFileSync(path.join(scripts, "chunks.py"), "import sys, time\nfor i in range(3):\n    print('  o%d' % i, flush=True)\n    print('e%d' % i, file=sys.stderr, flush=True)\n    time.sleep(0.2)\n");
fs.writeFileSync(path.join(scripts, "split.py"), "import sys, time\nfor stream in (sys.stdout.buffer, sys.stderr.buffer):\n    for part in (b'\\xe2\\x82', b'\\xac'):\n        stream.write(part)\n        stream.flush()\n        time.sleep(0.2)\n");
fs.writeFileSync(path.join(scripts, "late.py"), "import subprocess\nsubprocess.Popen(['sh', '-c', 'sleep 0.5; echo late'])\nprint('first', flush=True)\n");
fs.writeFileSync(path.join(scripts, "env.py"), "import os\nprint(os.environ.get('PIPELINER_PYTHON_TEST'))\n");
fs.writeFileSync(path.join(scripts, "cleanup.py"), "import signal, sys, time\ndef stop(*_):\n    open('cleaned', 'w').close()\n    sys.exit()\nsignal.signal(signal.SIGTERM, stop)\nprint('out', flush=True)\nprint('err', file=sys.stderr, flush=True)\ntime.sleep(30)\n");
fs.writeFileSync(path.join(scripts, "child.py"), "import signal, subprocess, sys\nchild = subprocess.Popen(['sh', '-c', sys.argv[1]])\nsignal.signal(signal.SIGTERM, signal.SIG_IGN)\nwith open('child.pid', 'w') as file:\n    print(child.pid, file=file)\nchild.wait()\n");
fs.writeFileSync(path.join(scripts, "stubborn.py"), "import os, signal, time\nsignal.signal(signal.SIGTERM, signal.SIG_IGN)\nprint(os.getpid(), flush=True)\ntime.sleep(30)\n");
fs.writeFileSync(path.join(scripts, "endless.py"), "import sys\nwhile True:\n    sys.stdout.write('y\\n' * 30000)\n");
fs.writeFileSync(path.join(scripts, "long.py"), "import sys, time\nprint('first', file=sys.stderr, flush=True)\ntime.sleep(0.2)\nsys.stdout.write('a' * 60000000)\nsys.stdout.flush()\nprint('last', file=sys.stderr)\nsys.exit(3)\n");
fs.writeFileSync(path.join(scripts, "below.py"), "import sys\nsys.stdout.write('a' * 49999999 + 'b')\n");

const base = path.join(root, ".pi", "pipelines", "p.json");
const py = (fields: any = {}) => ({ id: "py", type: "python", command: "python3", file: "args.py", ...fields });
const parse = (steps: any[]) => parsePipeline(JSON.stringify(steps));
const inLoop = (child: any) => [{ id: "l", type: "loop", max: 1, outputEscapeCondition: { py: "ok" }, children: [child] }];
const validate = (steps: any[]) => validatePipeline(parse(steps).pipeline, base);
const run = async (steps: any[], isDebug = false) => {
  const { pipeline } = parse(steps);
  const validation = validatePipeline(pipeline, base);
  if (!validation.success) throw new Error(validation.errors.join("; "));
  return executePipeline(pipeline, "", base, { isDebug, ui: { notify() {}, setStatus() {}, setWorkingMessage() {} } });
};

const isRunning = (pid: number) => {
  try { process.kill(pid, 0); return true; } catch { return false; }
};
const stops = async (pid: number) => {
  for (let i = 0; i < 100 && isRunning(pid); i++) await new Promise((resolve) => setTimeout(resolve, 50));
  return !isRunning(pid);
};

console.log("extension");
{
  assert(typeof extension === "function", "default export is a function, as pi requires");
}

console.log("\nvalidate");
{
  assert(parse([py()]).success, "minimal step accepted");
  assert(parse([py({ args: ["a"], timeout: 30, input: "{s:output}", inputEscapeCondition: "SKIP" })]).success, "step with every optional field accepted");
  assert(parse([py({ command: undefined })]).error === 'Python step "py": missing or invalid command', "missing command rejected");
  assert(parse([py({ file: undefined })]).error === 'Python step "py": missing or invalid file', "missing file rejected");
  for (const value of ["", 5]) {
    assert(parse([py({ command: value })]).error === 'Python step "py": missing or invalid command', `command ${JSON.stringify(value)} rejected`);
    assert(parse([py({ file: value })]).error === 'Python step "py": missing or invalid file', `file ${JSON.stringify(value)} rejected`);
  }
  for (const args of [[5], ["a", null], "a", 5, { a: "b" }]) {
    assert(parse([py({ args })]).error === 'Python step "py": args must be an array of strings', `args ${JSON.stringify(args)} rejected`);
    assert(parse(inLoop(py({ args }))).error === 'Python step "py" in loop "l": args must be an array of strings', `args ${JSON.stringify(args)} rejected in a loop`);
  }
  assert([undefined, null, false, "", []].every((args) => parse([py({ args })]).success), "missing or empty args accepted");
  for (const timeout of ["60", 0, -1, 1.5, null]) {
    assert(parse([py({ timeout })]).error === 'Python step "py": timeout must be a positive integer', `timeout ${JSON.stringify(timeout)} rejected`);
  }
  assert(parse(inLoop(py({ file: "" }))).error === 'Python step "py" in loop "l": missing or invalid file', "loop child error names the loop");
  assert(parse(inLoop(py({ command: "" }))).error === 'Python step "py" in loop "l": missing or invalid command', "loop child command error names the loop");
  assert(!parse(inLoop(py({ inputEscapeCondition: "  " }))).success, "blank inputEscapeCondition rejected in a loop");
  assert(parse([{ ...inLoop(py())[0], summary: { type: "python" } }]).error?.includes('summary.type "python" has no executor that supports summaries') === true, "rejected as a loop summary type");
}

console.log("\nresolve");
{
  const { pipeline } = parse([py()]);
  assert(validatePipeline(pipeline, base).success && pipeline[0].file === path.join(scripts, "args.py"), "script found in the project's .pi/scripts");
  const home = path.join(root, "home");
  fs.mkdirSync(path.join(home, ".pi", "scripts"), { recursive: true });
  fs.writeFileSync(path.join(home, ".pi", "scripts", "home.py"), "");
  const realHome = process.env.HOME;
  process.env.HOME = home;
  const inHome = parse([py({ file: "home.py" })]).pipeline;
  assert(validatePipeline(inHome, base).success && inHome[0].file === path.join(home, ".pi", "scripts", "home.py"), "script found in the home folder's .pi/scripts");
  process.env.HOME = realHome;
  assert(validate([py({ file: path.join(scripts, "args.py"), args: [] })]).success, "absolute path and empty args accepted");
  assert(validate([py({ file: "nope.py" })]).errors[0] === `Python step "py": script file not found: ${path.join(scripts, "nope.py")}`, "missing script reported");
  assert(validate(inLoop(py({ file: "nope.py" }))).errors[0] === `Python step "py" in loop "l": script file not found: ${path.join(scripts, "nope.py")}`, "missing script in a loop names the loop");
  assert(validate([py({ file: "  " })]).errors[0] === 'Python step "py": file cannot be empty', "blank file reported");
  assert(validate([py({ args: ["{ghost:output}"] })]).errors[0] === 'Unknown variable reference {ghost:output} in step "py"', "unknown variable in args reported");
  assert(validate([py({ args: ["a", "{ghost:output}"] })]).errors.length === 1, "every arg checked");
  assert(validate([py({ input: "{ghost:output}" })]).errors[0] === 'Unknown variable reference {ghost:output} in step "py"', "unknown variable in input reported");
}

console.log("\nexecute");
{
  const result = await run([
    { ...py({ args: ["hello"] }), id: "say" },
    py({ args: ["{say:output}", "two words", "$HOME"] }),
    { ...py({ args: ["got", "{py:output}"] }), id: "after" },
  ]);
  const step: any = result.steps[1];
  assert(!result.failed && step.output === "hello|two words|$HOME" && step.exitCode === 0, "args are resolved and passed without a shell");
  assert((result.steps[2] as any).output === "got|hello|two words|$HOME", "later steps read the output");
  const report = generateReport(result);
  assert(report.includes("Python Step: py") && report.includes(`File: ${path.join(scripts, "args.py")}`) && report.includes("Command: python3") && report.includes("Exit code: 0") && report.includes("Output length: 21 characters"), "report shows file, command, exit code and output length");
  assert(report.includes("  Args: {say:output} two words $HOME\n") && report.includes(`  Timestamp: ${new Date(step.timestamp).toISOString()}\n`) && step.timestamp >= result.startTime, "report shows args and timestamp");

  const cwd: any = await run([py({ file: "cwd.py" })]);
  assert(cwd.steps[0].output === root, "script runs in the project folder");

  for (const args of [[], "", false]) {
    const empty: any = await run([py({ args })]);
    assert(empty.steps[0].exitCode === 0 && empty.steps[0].output === "" && !generateReport(empty).includes("Args:"), `args ${JSON.stringify(args)} runs without args`);
  }

  const emptyArg: any = await run([py({ args: ["", "b"] })]);
  assert(emptyArg.steps[0].output === "|b", "empty arg keeps its position");

  const chunks: any = await run([py({ file: "chunks.py" })]);
  assert(chunks.steps[0].output === "o0\n  o1\n  o2\ne0\ne1\ne2", "all of stdout, then all of stderr, trimmed at both ends");

  const late: any = await run([py({ file: "late.py" })]);
  assert(late.steps[0].output === "first\nlate", "output written by a child process after the script exits is kept");

  process.env.PIPELINER_PYTHON_TEST = "inherited";
  const env: any = await run([py({ file: "env.py" })]);
  assert(env.steps[0].output === "inherited", "script inherits the environment");

  const unresolved: any = await run([{ ...py(), id: "say" }, py({ command: "{say:output}" })]);
  assert(unresolved.steps[1].output.includes("{say:output}"), "variables in the command are not resolved");

  const signaled: any = await run([py({ file: "killed.py" })]);
  assert(signaled.steps[0].exitCode === 0 && signaled.steps[0].timedOut === undefined, "script ended by a signal has exit code 0");

  const failing: any = await run([py({ file: "fail.py" })]);
  assert(!failing.failed && failing.steps[0].output === "out\nerr" && failing.steps[0].exitCode === 3, "stdout and stderr captured; a non-zero exit code does not fail the pipeline");

  const missing: any = await run([py({ command: "no-such-python" })]);
  assert(!missing.failed && missing.steps[0].exitCode === 1 && missing.steps[0].output.includes("ENOENT"), "missing executable reported in the output; it does not fail the pipeline");

  const loop: any = await run([{ id: "l", type: "loop", max: 2, outputEscapeCondition: { py: "ok" }, children: [py({ args: ["ok"] })] }]);
  assert(!loop.failed && loop.steps[0].iterations === 1, "output ends a loop");
}

console.log("\ncannot start");
{
  const noShebang = path.join(root, "no-shebang");
  fs.writeFileSync(noShebang, "echo hi\n", { mode: 0o755 });
  const starts: [string, any, string][] = [
    ["executable file without a #! line", { command: noShebang }, "ENOEXEC"],
    ["path through a file", { command: path.join(noShebang, "python") }, "ENOTDIR"],
    ["arg with a NUL character", { args: ["a\0b"] }, "null bytes"],
  ];
  for (const [name, fields, message] of starts) {
    const result: any = await run([py(fields), { ...py({ args: ["{py:output}"] }), id: "after" }]).catch((error) => ({ steps: [], error }));
    const [step, after] = result.steps;
    assert(step?.exitCode === 1 && step.output.includes(message) && !result.failed, `${name}: error message in the output, exit code 1`);
    assert(after?.output === step?.output && after?.exitCode === 0, `${name}: pipeline continues`);
  }

  const looped: any = await run([{ ...inLoop(py({ command: noShebang }))[0], outputEscapeCondition: { py: "ENOEXEC" } }]).catch(() => undefined);
  assert(looped?.failed === undefined && looped?.steps[0].iterations === 1, "error message ends a loop");

  const lines: string[] = [];
  await runPython(noShebang, [], 30, (line) => lines.push(line)).catch(() => {});
  assert(lines.join() === "Python process error: spawn ENOEXEC", "start error logged");

  const long: any = await run([py({ args: ["a".repeat(5_000_000)] })]).catch((error) => error);
  assert(long.message === "spawn E2BIG", "very long args stop the pipeline");
  assert(!process.getActiveResourcesInfo().includes("Timeout"), "no timer left when the command cannot start");
}

console.log("\ntimeout");
{
  const result: any = await run([py({ file: "slow.py", timeout: 3 }), { ...py({ args: ["next"] }), id: "after" }]);
  const step = result.steps[0];
  const pid = Number(step.output);
  assert(step.timedOut === true && step.exitCode === -1 && step.output === `${pid}\n`, "timed out step keeps the output so far");
  assert(pid > 0 && await stops(pid), "script killed after the timeout");
  assert(result.steps[1].output === "next", "pipeline continues after a timeout");
  const report = generateReport(result);
  assert(report.includes("Python Step (TIMED OUT): py") && report.includes("  Exit code: -1\n  Status: Process was killed for exceeding timeout\n"), "timeout shown in the report");

  const cleaned: any = await run([py({ file: "cleanup.py", timeout: 3 })]);
  assert(cleaned.steps[0].output === "out\nerr\n", "timed out step keeps stdout and stderr");
  for (let i = 0; i < 100 && !fs.existsSync(path.join(root, "cleaned")); i++) await new Promise((resolve) => setTimeout(resolve, 50));
  assert(fs.existsSync(path.join(root, "cleaned")), "script can clean up when it is killed");

  await run([py({ file: "child.py", args: ["sleep 4; echo late; touch wrote"], timeout: 3 })]);
  for (let i = 0; i < 100 && !fs.existsSync("wrote"); i++) await new Promise((resolve) => setTimeout(resolve, 50));
  assert(fs.existsSync("wrote"), "child process keeps running and can still print after the timeout");

  const script = `
    import { runPython } from ${JSON.stringify(new URL("../run.ts", import.meta.url).href)};
    await runPython("python3", [${JSON.stringify(path.join(scripts, "child.py"))}, "exec sleep 20"], 3);
    console.log((await runPython("python3", ["-c", "print('next')"], 60)).output);
  `;
  const ended = spawnSync(process.execPath, ["--input-type=module", "-e", script], { timeout: 12_000, encoding: "utf8" });
  const left = Number(fs.readFileSync("child.pid", "utf8"));
  const leftRunning = isRunning(left);
  if (leftRunning) process.kill(left);
  assert(ended.status === 0 && ended.stdout === "next\n" && leftRunning, "pi can exit after a timeout while a child process keeps running");

  const stubborn: any = await run([py({ file: "stubborn.py", timeout: 3 })]);
  const stubbornPid = Number(stubborn.steps[0].output);
  if (stubbornPid > 0 && isRunning(stubbornPid)) process.kill(stubbornPid, "SIGKILL");
  assert(stubborn.steps[0].timedOut === true && stubborn.totalDurationMs < 15_000, "step ends at the timeout even if the script ignores the kill");
  await stops(stubbornPid);

  const realSetTimeout = globalThis.setTimeout;
  const delays: any[] = [];
  (globalThis as any).setTimeout = (fn: any, ms: any, ...rest: any[]) => { delays.push(ms); return realSetTimeout(fn, ms, ...rest); };
  await run([py()]);
  await run([py({ timeout: 45 })]);
  await run([py({ command: "no-such-python", timeout: 46 })]);
  const largest: any = await run([py({ args: ["done"], timeout: 2147483 })]);
  const larger: any = await run([py({ args: ["done"], timeout: 2147484 })]);
  globalThis.setTimeout = realSetTimeout;
  assert(delays.includes(120_000) && delays.includes(45_000) && delays.includes(46_000), "timeout is in seconds and defaults to 120");
  assert([largest, larger].every((r) => r.steps[0].output === "done" && !r.steps[0].timedOut), "very large timeout does not stop the step at once");
  assert(delays.filter((ms) => ms === 2_147_483_000).length === 2, "timeout above the maximum counts as the maximum");
  assert(!process.getActiveResourcesInfo().includes("Timeout"), "no timer left once the script ends or cannot start");
}

console.log("\ninput escape condition");
{
  const result: any = await run([py({ args: ["a"], input: "{user:prompt}NOTHING", inputEscapeCondition: "prompt\nNOTHING" })]);
  assert(result.steps[0].escaped === true && result.steps[0].output === "", "step skipped");
  assert(result.steps[0].exitCode === 0 && result.steps[0].command === "python3" && result.steps[0].file === path.join(scripts, "args.py") && result.steps[0].args[0] === "a", "skipped result has the command, file, args and exit code 0");
  const report = generateReport(result);
  assert(report.includes("Python Step (SKIPPED): py") && report.includes('  Input: "# Original user prompt\\nNOTHING" (30 chars)'), "skip and its escaped input with length shown in the report");
  const runs: any = await run([py({ args: ["ran"], input: "go", inputEscapeCondition: "NOTHING" })]);
  assert(runs.steps[0].output === "ran", "step runs when the condition is not in the input");
  const prior: any = await run([{ ...py({ args: ["NOTHING"] }), id: "say" }, py({ input: "{say:output}", inputEscapeCondition: "NOTHING" })]);
  assert(prior.steps[1].escaped === true, "step skipped on an earlier step's output");
}

console.log("\ndebug log");
{
  resetDebugLogger();
  initDebugLogger(base);
  await run([py({ args: ["logged"] })], true);
  await run([py({ file: "fail.py" })], true);
  await run([py({ command: "no-such-python" })], true);
  await run([{ ...py({ input: "SKIP", inputEscapeCondition: "SKIP" }), id: "skip" }], true);
  fs.writeFileSync("AGENTS.md", "RULES");
  const agents: any = await run([{ ...py({ input: "{agents_md:prompt}", inputEscapeCondition: "RULES" }), id: "agents" }], true);
  fs.rmSync("AGENTS.md");
  await run([{ ...py({ input: "GO", inputEscapeCondition: "SKIP" }), id: "go" }], true);
  await run([py({ file: "slow.py", timeout: 1 })], true);
  await run([py({ file: "chunks.py" })], true);
  const split: any = await run([py({ file: "split.py" })], true);
  await run([py({ args: ["silent"] })]);
  const log = fs.readFileSync(getLogPath(), "utf8");
  assert(log.includes(`python3 ${path.join(scripts, "args.py")} logged`) && log.includes("[stdout] logged") && log.includes("exited with code: 0"), "command, output and exit code logged");
  assert(log.includes("[stderr] err") && log.includes("output (7 chars):\nout\nerr"), "stderr and the complete output logged");
  assert(log.includes('Python step "skip" input: "SKIP" (4 chars)') && log.includes('Python step "skip" SKIPPED') && log.includes('Python step "go" input: "GO" (2 chars)'), "resolved input and skip logged");
  assert(agents.steps[0].escaped === true && log.includes('Python step "agents" input: "RULES" (5 chars)'), "step skipped on AGENTS.md content, which is logged as the input");
  assert(log.includes("Python process error: ") && log.includes("timed out after 1s"), "start error and timeout logged");
  assert(log.includes("[stdout] o1\n") && log.includes("[stderr] e1\n"), "output logged as it is written");
  assert(split.steps[0].output === "€€" && log.includes("[stdout] €\n") && log.includes("[stderr] €\n") && !log.includes("\uFFFD"), "character split between two chunks kept whole in the output and the log");
  assert(!log.includes("silent"), "nothing logged without debug");
  resetDebugLogger();
}

console.log("\noutput limit");
{
  const LIMIT = 50_000_000;
  const endless: any = await run([py({ file: "endless.py", timeout: 3 }), { ...py({ args: ["next"] }), id: "after" }]);
  assert(endless.steps[0].timedOut === true && endless.steps[0].output.length === LIMIT, "endless output cut at the limit, step ends at its timeout");
  assert(!endless.failed && endless.steps[1].output === "next", "pipeline continues after endless output");

  const logged: string[] = [];
  const long = await runPython("python3", [path.join(scripts, "long.py")], 30, (line) => {
    if (line.startsWith("[std")) logged.push(line.replace(/^\[std(out|err)\] /, ""));
  });
  assert(long.exitCode === 3 && !long.timedOut, "script that prints more than the limit runs to its end");
  assert(long.output.length === LIMIT - 1 && long.output.endsWith("afirst"), "stdout and stderr share the limit");
  assert(logged.join("").length === LIMIT - 1 && !logged.includes(""), "only the kept output logged");

  const below = await runPython("python3", [path.join(scripts, "below.py")], 30);
  assert(below.output.length === LIMIT && below.output.endsWith("ab"), "output up to the limit kept whole");
}

console.log("\npi quits");
{
  const script = `
    import { ChildProcess } from "node:child_process";
    import * as fs from "node:fs";
    import { runPython } from ${JSON.stringify(new URL("../run.ts", import.meta.url).href)};
    const { kill } = ChildProcess.prototype;
    let killed = 0;
    ChildProcess.prototype.kill = function (signal) { killed++; return kill.call(this, signal); };
    process.on("exit", () => fs.writeFileSync("killed", String(killed)));
    await runPython("python3", ["-c", "pass"], 60);
    await runPython("no-such-python", [], 60);
    for (const name of ["first.pid", "second.pid"]) runPython("python3", [${JSON.stringify(path.join(scripts, "pid.py"))}, name], 60);
    const written = (name) => fs.existsSync(name) && fs.readFileSync(name, "utf8").endsWith("\\n");
    while (!["first.pid", "second.pid"].every(written)) await new Promise((resolve) => setTimeout(resolve, 20));
    process.exit(0);
  `;
  const quit = spawnSync(process.execPath, ["--input-type=module", "-e", script], { timeout: 10_000 });
  const pids = ["first.pid", "second.pid"].map((name) => Number(fs.readFileSync(path.join(root, name), "utf8")));
  const stopped = await Promise.all(pids.map(stops));
  for (const pid of pids) if (isRunning(pid)) process.kill(pid);
  assert(quit.status === 0 && stopped.every(Boolean), "every running script stopped");
  assert(fs.readFileSync(path.join(root, "killed"), "utf8") === "2", "finished scripts are not kept");
}

console.log("\npipeline is stopped");
{
  fs.writeFileSync(path.join(scripts, "starts.py"), 'import subprocess\nchild = subprocess.Popen(["sleep", "20"])\nopen("starts.pid", "w").write(str(child.pid))\nchild.wait()\n');
  const stop = new AbortController();
  setTimeout(() => stop.abort(), 1000);
  const start = Date.now();
  const { pipeline } = parse([py({ file: "starts.py" })]);
  await validatePipeline(pipeline, base);
  const result: any = await executePipeline(pipeline, "", base, { signal: stop.signal });
  assert(result.stopped === true && Date.now() - start < 5000, "step ends at once");
  assert(await stops(Number(fs.readFileSync(path.join(root, "starts.pid"), "utf8"))), "programs that the script started end too");
  assert(generateReport(result).includes("(STOPPED)"), "report says stopped");
}

console.log(`\nResults: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
