import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// "at getUser (C:/app/user.ts:12:15)", or without a name "at C:/app/user.ts:12:15"
const WITH_NAME = /^\s*at .+? \((.+):(\d+):(\d+)\)$/;
const WITHOUT_NAME = /^\s*at (.+):(\d+):(\d+)$/;

// "at Function.findOne (" gives findOne. "at Function.findOne [as get] (" gives get.
const CALLED_NAME = /^\s*at \S*?([\w$]+)(?: \[as ([\w$]+)\])? \(/;

// The name of the package is after the last node_modules.
const MONGOOSE =
  /.*[\\/]node_modules[\\/](?:mongoose|kareem|mquery|mongodb|mongoose-index-guard)[\\/]/;

/** Did Mongoose make this query itself, for example for populate()? Then no other code called it. */
export function madeByMongoose(stack: string): boolean {
  const files = framesOf(stack)
    .flatMap((frame) => positionOf(frame)?.file ?? [])
    .filter((file) => !file.startsWith('node:'));
  return files.length > 0 && files.every((file) => MONGOOSE.test(file));
}

/** Finds the line that called the method. Returns 'src/user.ts:12', or undefined when it is not certain. */
export function findPlace(stack: string, method: string): string | undefined {
  const frames = framesOf(stack);
  const frame = userFrame(frames);
  if (!frame) return undefined;

  // The frame before the user's line is the function that the user called.
  const index = frames.indexOf(frame);
  const called = index === 0 ? method : calledName(frames[index - 1]);
  const position = positionOf(frame);
  if (!called || !position) return undefined;

  // A build tool can move lines. So look in the file if the call is really there.
  try {
    const file = position.file.startsWith('file:') ? fileURLToPath(position.file) : position.file;
    const line = linesOf(file)[position.line - 1] ?? '';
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

// Opening a file is slow, and many bad queries can come from the same one. So read it only once.
const files = new Map<string, string[]>();

function linesOf(file: string): string[] {
  const lines = files.get(file) ?? readFileSync(file, 'utf8').split('\n');
  files.set(file, lines);
  return lines;
}

// Only the code that was running. "at async getUser" waits for the query, it did not make it.
// Some tools leave out the word "async", but such lines always come after processTicksAndRejections.
function framesOf(stack: string): string[] {
  const frames = stack.split('\n').filter((line) => /^\s*at /.test(line));
  const waiting = frames.findIndex((frame) =>
    /^\s*at async |processTicksAndRejections \(node:/.test(frame),
  );
  return waiting === -1 ? frames : frames.slice(0, waiting);
}

// The first frame that is not in a library and not in Node itself.
function userFrame(frames: string[]): string | undefined {
  return frames.find((frame) => {
    const file = positionOf(frame)?.file;
    return file && !file.startsWith('node:') && !/[\\/]node_modules[\\/]/.test(file);
  });
}

function positionOf(frame: string) {
  const [, file, line, column] = WITH_NAME.exec(frame) ?? WITHOUT_NAME.exec(frame) ?? [];
  return file ? { file, line: Number(line), column: Number(column) } : undefined;
}

function calledName(frame = ''): string | undefined {
  const [, name, alias] = CALLED_NAME.exec(frame) ?? [];
  return alias ?? name;
}
