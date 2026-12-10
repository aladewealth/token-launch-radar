// Token Launch Radar CLI entrypoint (Node 22, standard library only, erasable TypeScript).

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildRadar, dataScript, parseSnapshot, SnapshotError } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const ROOT_DIR = fileURLToPath(new URL('.', import.meta.url));
const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const DASHBOARD_CAPS = { max_files: 400, max_bytes: 4_194_304 };
const MIN_SCREENSHOTS = 3;
const IMAGE_NAME_PATTERN = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

/** Prints a single-line error reason to stderr and terminates with the given exit code. */
function fail(code: 1 | 2, reason: string): never {
  const singleLine = reason.replace(/[\r\n]+/g, ' ').trim();
  process.stderr.write(`token radar: ${singleLine}\n`);
  process.exit(code);
}

/** Extracts `--flag <value>` or `--flag=<value>` from argv, returning undefined when absent. */
function readFlag(name: string): string | undefined {
  const prefix = `--${name}=`;
  const flag = `--${name}`;
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i++) {
    const token = args[i]!;
    if (token === flag) {
      const next = args[i + 1];
      if (next === undefined || next.startsWith('--')) {
        fail(2, `missing value after ${flag}`);
      }
      return next;
    }
    if (token.startsWith(prefix)) {
      const value = token.slice(prefix.length);
      if (value.length === 0) {
        fail(2, `empty value for ${flag}`);
      }
      return value;
    }
  }
  return undefined;
}

/** Resolves `--input` to a concrete snapshot JSON file path. */
function resolveInputFile(rawInput: string): string {
  if (existsSync(rawInput)) {
    try {
      if (statSync(rawInput).isDirectory()) {
        return join(rawInput, 'snapshot.json');
      }
      return rawInput;
    } catch (err) {
      fail(2, `cannot inspect input path ${rawInput}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return rawInput.endsWith('.json') ? rawInput : join(rawInput, 'snapshot.json');
}

/** Recursively copies regular non-dot files from `srcDir` into `dstDir`, returning copied relative paths. */
function copyDirectoryFiles(srcDir: string, dstDir: string, recursive: boolean): string[] {
  if (!existsSync(srcDir)) return [];
  mkdirSync(dstDir, { recursive: true });
  const copied: string[] = [];
  const entries = readdirSync(srcDir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const srcPath = join(srcDir, entry.name);
    const dstPath = join(dstDir, entry.name);
    if (entry.isDirectory()) {
      if (!recursive) continue;
      for (const nested of copyDirectoryFiles(srcPath, dstPath, true)) {
        copied.push(`${entry.name}/${nested}`);
      }
      continue;
    }
    if (entry.isFile()) {
      copyFileSync(srcPath, dstPath);
      copied.push(entry.name);
    }
  }
  return copied;
}

function main(): void {
  const inputArg = readFlag('input') ?? '/input';
  const inputFile = resolveInputFile(inputArg);
  if (!existsSync(inputFile)) {
    fail(2, `no snapshot at ${inputFile}: pass --input <snapshot.json|dir> or mount /input`);
  }

  const outDir = readFlag('output') ?? (process.env.MAKEFUN_OUTPUT_DIR?.trim() || '/output');

  let rawJson: string;
  try {
    rawJson = readFileSync(inputFile, 'utf8');
  } catch (err) {
    fail(2, `unable to read ${inputFile}: ${err instanceof Error ? err.message : String(err)}`);
  }

  let snapshot;
  try {
    snapshot = parseSnapshot(rawJson);
  } catch (err) {
    if (err instanceof SnapshotError) fail(2, err.message);
    fail(2, `invalid snapshot ${inputFile}: ${err instanceof Error ? err.message : String(err)}`);
  }

  const { board, radar } = buildRadar(snapshot);
  const issue = boardIssue(board, snapshot);
  if (issue !== null) {
    fail(1, `board failed gate check: ${issue}`);
  }

  mkdirSync(outDir, { recursive: true });
  const boardPath = join(outDir, 'board.json');
  const dataPath = join(outDir, 'data.js');
  const dashOutDir = join(outDir, 'dashboard');
  const shotsOutDir = join(outDir, 'screenshots');
  const dossierPath = join(outDir, 'dossier.json');

  writeFileSync(boardPath, `${JSON.stringify({ rows: board })}\n`);
  writeFileSync(dataPath, dataScript(radar));

  const dashFiles = copyDirectoryFiles(join(ROOT_DIR, 'dashboard'), dashOutDir, true);
  const shotFiles = copyDirectoryFiles(join(ROOT_DIR, 'screenshots'), shotsOutDir, false);

  if (shotFiles.length < MIN_SCREENSHOTS) {
    fail(1, `screenshots/ holds ${shotFiles.length} image${shotFiles.length === 1 ? '' : 's'}: require at least ${MIN_SCREENSHOTS}`);
  }
  for (const name of shotFiles) {
    if (!IMAGE_NAME_PATTERN.test(name)) {
      fail(1, `screenshots/${name} must match ${IMAGE_NAME_PATTERN.source}`);
    }
  }

  try {
    const dossierBytes = buildDossier(outDir, {
      text_max_bytes: TEXT_MAX_BYTES,
      screenshots: SCREENSHOT_CAPS,
      dashboard: DASHBOARD_CAPS,
    });
    writeFileSync(dossierPath, dossierBytes);
  } catch (err) {
    fail(1, err instanceof Error ? err.message : String(err));
  }

  process.stdout.write(
    `token radar: ${snapshot.protocols.length} protocols, ${snapshot.watchlist.length} on the watchlist, ${board.length} rows scored (${radar.early_size} early, ${radar.live_size} live set aside)\n` +
      `token radar: wrote ${boardPath}, ${dataPath}, ${dashOutDir} (${dashFiles.length} files), ${shotsOutDir} (${shotFiles.length} images) and ${dossierPath}\n`,
  );
}

main();
