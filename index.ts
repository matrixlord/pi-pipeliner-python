import * as fs from "node:fs";
import { runPython } from "./run.ts";
import { reportLines } from "./report.ts";

const DEFAULT_TIMEOUT = 120;
const MAX_TIMEOUT = 2_147_483;

const label = (step: any, loopId?: string) =>
  loopId ? `Python step "${step.id}" in loop "${loopId}"` : `Python step "${step.id}"`;

export const executor = {
  type: "python",

  validate(step: any, ctx: any) {
    const p = label(step, ctx.loopId);
    if (!step.command || typeof step.command !== "string") return `${p}: missing or invalid command`;
    if (!step.file || typeof step.file !== "string") return `${p}: missing or invalid file`;
    if (step.args && (!Array.isArray(step.args) || step.args.some((arg: unknown) => typeof arg !== "string"))) {
      return `${p}: args must be an array of strings`;
    }
    if ("timeout" in step && (!Number.isInteger(step.timeout) || step.timeout <= 0)) {
      return `${p}: timeout must be a positive integer`;
    }
    return null;
  },

  resolve(step: any, ctx: any) {
    const p = label(step, ctx.loopId);
    if (!step.file.trim()) {
      ctx.errors.push(`${p}: file cannot be empty`);
    } else {
      const script = ctx.helpers.resolveScriptPath(step.file, ctx.basePath);
      if (fs.existsSync(script)) {
        step.file = script;
      } else {
        ctx.errors.push(`${p}: script file not found: ${script}`);
      }
    }
    for (const arg of step.args || []) ctx.helpers.validateVariableRefs(arg, step.id, ctx.errors, ctx.allScopedPaths);
    if (step.input) ctx.helpers.validateVariableRefs(step.input, step.id, ctx.errors, ctx.allScopedPaths);
  },

  async execute(step: any, ctx: any) {
    const { helpers, variables, isDebug } = ctx;
    const { command, file, args } = step;

    if (isDebug && step.input && step.inputEscapeCondition) {
      const input = helpers.resolveInput(step.input, variables);
      helpers.debugLog(`Python step "${step.id}" input: ${JSON.stringify(input)} (${input.length} chars)`);
    }
    const skipped = helpers.checkInputEscape(step, variables);
    if (skipped) {
      if (isDebug) helpers.debugLog(`Python step "${step.id}" SKIPPED: inputEscapeCondition "${step.inputEscapeCondition}" matched`);
      return { ...skipped, file, command, args, exitCode: 0 };
    }

    const scriptArgs = [file, ...(args || [])].map((arg: string) => helpers.resolveVariables(arg, variables));
    if (isDebug) helpers.debugLog(`Python step "${step.id}": ${command} ${scriptArgs.join(" ")}`);

    const run = await runPython(command, scriptArgs, Math.min(step.timeout ?? DEFAULT_TIMEOUT, MAX_TIMEOUT), isDebug ? helpers.debugLog : undefined, (proc) => helpers.killOnStop?.(proc, ctx.signal));
    if (isDebug) helpers.debugLog(`  output (${run.output.length} chars):\n${run.output}`);

    return { stepId: step.id, file, command, args, ...run, timestamp: Date.now() };
  },

  report: reportLines,
};

export default function () {}
