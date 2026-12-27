import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// "at getUser (C:/app/user.ts:12:15)", or without a name "at C:/app/user.ts:12:15"
const WITH_NAME = /^\s*at .+? \((.+):(\d+):(\d+)\)$/;
const WITHOUT_NAME = /^\s*at (?:async )?(.+):(\d+):(\d+)$/;

// "at Function.findOne (" gives findOne. "at Function.findOne [as get] (" gives get.
const CALLED_NAME = /^\s*at (?:async )?\S*?([\w$]+)(?: \[as ([\w$]+)\])? \(/;

/** Finds the line that called the method. Returns 'src/user.ts:12', or undefined when it is not certain. */
export function findPlace(stack: string, method: string): string | undefined {
  const frames = stack.split('\n').filter((line) => /^\s*at /.test(line));
  const index = frames.findIndex(isUserCode);
  const frame = frames[index];
  if (!frame) return undefined;
  if (/^\s*at async /.test(frame)) return undefined; // it only waits for the query, it did not make it

  // The frame before the user's line is the function that the user called.
  const called = index === 0 ? method : calledName(frames[index - 1]);
  const position = positionOf(frame);
  if (!called || !position) return undefined;

  // A build tool can move lines. So look in the file if the call is really there.
  try {
    const file = position.file.startsWith('file:') ? fileURLToPath(position.file) : position.file;
    const line = readFileSync(file, 'utf8').split('\n')[position.line - 1] ?? '';
    if (!callIsAt(line, position.column, called)) return undefined;
    return `${path.relative(process.cwd(), file).replaceAll('\\', '/')}:${position.line}`;
  } catch {
    return undefined;
  }
}

/** Is this name called exactly here? Columns start at 1. */
export function callIsAt(line: string, column: number, name: string): boolean {
  const text = line.slice(column - 1);
  const next = text.charAt(name.length);
  return text.startsWith(name) && !/\w/.test(next);
}

function isUserCode(frame: string): boolean {
  const file = positionOf(frame)?.file;
  return file !== undefined && !file.startsWith('node:') && !/[\\/]node_modules[\\/]/.test(file);
}

function positionOf(frame: string) {
  const [, file, line, column] = WITH_NAME.exec(frame) ?? WITHOUT_NAME.exec(frame) ?? [];
  return file ? { file, line: Number(line), column: Number(column) } : undefined;
}

function calledName(frame = ''): string | undefined {
  const [, name, alias] = CALLED_NAME.exec(frame) ?? [];
  return alias ?? name;
}
