import { DIFFICULTY_TIERS, GRID_SIZE, TECHNIQUE_INFO } from './constants.ts';
import type {
  DiagonalManifest,
  DiagonalTier,
  DiagonalTierManifest,
  DifficultyTier,
  PackEntry,
  PackManifest,
  PackTierManifest,
  SolveFlag,
  TechniqueCode,
} from './types.ts';
import { DIAGONAL_TIERS } from './variants.ts';

function isValidPuzzleString(input: string): boolean {
  if (input.length !== GRID_SIZE) return false;
  for (let i = 0; i < GRID_SIZE; i++) {
    const code = input.charCodeAt(i);
    if (code < 48 || code > 57) return false;
  }
  return true;
}

const VALID_TECH_CODES = new Set<string>(Object.keys(TECHNIQUE_INFO));

export function isTechniqueCode(value: string): value is TechniqueCode {
  return VALID_TECH_CODES.has(value);
}

export function encodePackLine(entry: PackEntry): string {
  if (!isValidPuzzleString(entry.puzzle)) {
    throw new Error('Invalid pack entry: puzzle must be 81 digits (0-9)');
  }
  if (!isTechniqueCode(entry.maxTech)) {
    throw new Error(`Invalid pack entry: unknown technique "${entry.maxTech}"`);
  }
  if (!Number.isInteger(entry.score) || entry.score < 0) {
    throw new Error(`Invalid pack entry: score must be a non-negative integer, got ${entry.score}`);
  }
  if (entry.flag !== 'L' && entry.flag !== 'G') {
    throw new Error(`Invalid pack entry: flag must be L or G, got "${entry.flag}"`);
  }
  if ((entry.flag === 'G') !== (entry.maxTech === 'GUESS')) {
    throw new Error(
      `Invalid pack entry: flag "${entry.flag}" inconsistent with maxTech "${entry.maxTech}"`,
    );
  }
  return `${entry.puzzle}|${entry.maxTech}|${entry.score}|${entry.flag}`;
}

export function decodePackLine(line: string, lineNumber?: number): PackEntry {
  const loc = lineNumber !== undefined ? ` at line ${lineNumber}` : '';
  const trimmed = line.replace(/\r$/, '');
  const parts = trimmed.split('|');
  if (parts.length !== 4) {
    throw new Error(`Invalid pack line${loc}: expected 4 pipe-separated fields, got ${parts.length}`);
  }
  const [puzzle, maxTech, scoreStr, flag] = parts as [string, string, string, string];
  if (!isValidPuzzleString(puzzle)) {
    throw new Error(`Invalid pack line${loc}: puzzle must be 81 digits (0-9)`);
  }
  if (!isTechniqueCode(maxTech)) {
    throw new Error(`Invalid pack line${loc}: unknown technique "${maxTech}"`);
  }
  if (!/^\d+$/.test(scoreStr)) {
    throw new Error(`Invalid pack line${loc}: invalid score "${scoreStr}"`);
  }
  const score = Number.parseInt(scoreStr, 10);
  if (flag !== 'L' && flag !== 'G') {
    throw new Error(`Invalid pack line${loc}: invalid flag "${flag}"`);
  }
  if ((flag === 'G') !== (maxTech === 'GUESS')) {
    throw new Error(
      `Invalid pack line${loc}: flag "${flag}" inconsistent with maxTech "${maxTech}"`,
    );
  }
  return {
    puzzle,
    maxTech,
    score,
    flag: flag as SolveFlag,
  };
}

export function encodePack(entries: readonly PackEntry[]): string {
  if (entries.length === 0) return '';
  return entries.map((e) => encodePackLine(e)).join('\n') + '\n';
}

export function decodePack(content: string): PackEntry[] {
  const normalized = content.replace(/\r\n/g, '\n');
  if (normalized.length === 0) return [];
  const rawLines = normalized.endsWith('\n')
    ? normalized.slice(0, -1).split('\n')
    : normalized.split('\n');
  return rawLines.map((line, idx) => decodePackLine(line, idx + 1));
}

const SHA256_RE = /^[0-9a-f]{64}$/;

function validateTierManifest(tier: DifficultyTier, value: unknown): PackTierManifest {
  if (typeof value !== 'object' || value === null) {
    throw new Error(`Invalid manifest: tiers.${tier} must be an object`);
  }
  const obj = value as Record<string, unknown>;
  if (obj.tier !== tier) {
    throw new Error(`Invalid manifest: tiers.${tier}.tier mismatch`);
  }
  if (typeof obj.file !== 'string' || obj.file.length === 0) {
    throw new Error(`Invalid manifest: tiers.${tier}.file must be a non-empty string`);
  }
  if (typeof obj.sha256 !== 'string' || !SHA256_RE.test(obj.sha256)) {
    throw new Error(`Invalid manifest: tiers.${tier}.sha256 must be a 64-char lowercase hex string`);
  }
  for (const key of ['count', 'bytes', 'logicalCount', 'guessCount', 'minScore', 'maxScore'] as const) {
    const v = obj[key];
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 0) {
      throw new Error(`Invalid manifest: tiers.${tier}.${key} must be a non-negative integer`);
    }
  }
  if ((obj.logicalCount as number) + (obj.guessCount as number) !== (obj.count as number)) {
    throw new Error(`Invalid manifest: tiers.${tier} logicalCount + guessCount !== count`);
  }
  for (const rangeKey of ['clueRange', 'levelRange'] as const) {
    const range = obj[rangeKey];
    if (
      !Array.isArray(range) ||
      range.length !== 2 ||
      typeof range[0] !== 'number' ||
      typeof range[1] !== 'number' ||
      !Number.isInteger(range[0]) ||
      !Number.isInteger(range[1]) ||
      range[0] > range[1]
    ) {
      throw new Error(`Invalid manifest: tiers.${tier}.${rangeKey} must be [min, max] integers`);
    }
  }
  return obj as unknown as PackTierManifest;
}

export function validateManifest(value: unknown): PackManifest {
  if (typeof value !== 'object' || value === null) {
    throw new Error('Invalid manifest: expected JSON object');
  }
  const obj = value as Record<string, unknown>;
  if (obj.version !== 1) {
    throw new Error(`Invalid manifest: unsupported version "${String(obj.version)}"`);
  }
  if (obj.format !== 'pack-a-v1') {
    throw new Error(`Invalid manifest: unsupported format "${String(obj.format)}"`);
  }
  if (typeof obj.generatedAt !== 'string' || Number.isNaN(Date.parse(obj.generatedAt))) {
    throw new Error('Invalid manifest: generatedAt must be a valid ISO timestamp');
  }
  if (typeof obj.seed !== 'number' || !Number.isInteger(obj.seed)) {
    throw new Error('Invalid manifest: seed must be an integer');
  }
  if (typeof obj.totalPuzzles !== 'number' || !Number.isInteger(obj.totalPuzzles) || obj.totalPuzzles < 0) {
    throw new Error('Invalid manifest: totalPuzzles must be a non-negative integer');
  }
  if (typeof obj.tiers !== 'object' || obj.tiers === null) {
    throw new Error('Invalid manifest: missing tiers');
  }
  const rawTiers = obj.tiers as Record<string, unknown>;
  let sum = 0;
  const tiers = {} as Record<DifficultyTier, PackTierManifest>;
  for (const tier of DIFFICULTY_TIERS) {
    tiers[tier] = validateTierManifest(tier, rawTiers[tier]);
    sum += tiers[tier].count;
  }
  if (sum !== obj.totalPuzzles) {
    throw new Error(
      `Invalid manifest: totalPuzzles (${obj.totalPuzzles}) !== sum of tier counts (${sum})`,
    );
  }
  return {
    version: 1,
    format: 'pack-a-v1',
    generatedAt: obj.generatedAt,
    seed: obj.seed,
    totalPuzzles: obj.totalPuzzles,
    tiers,
  };
}

export function encodeManifest(manifest: PackManifest): string {
  validateManifest(manifest);
  return JSON.stringify(manifest, null, 2) + '\n';
}

export function decodeManifest(json: string): PackManifest {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch (err) {
    throw new Error(`Invalid manifest JSON: ${(err as Error).message}`);
  }
  return validateManifest(parsed);
}

function validateDiagonalTierManifest(tier: DiagonalTier, value: unknown): DiagonalTierManifest {
  if (typeof value !== 'object' || value === null) {
    throw new Error(`Invalid diagonal manifest: tiers.${tier} must be an object`);
  }
  const obj = value as Record<string, unknown>;
  if (obj.tier !== tier) {
    throw new Error(`Invalid diagonal manifest: tiers.${tier}.tier mismatch`);
  }
  if (typeof obj.file !== 'string' || obj.file.length === 0) {
    throw new Error(`Invalid diagonal manifest: tiers.${tier}.file must be a non-empty string`);
  }
  if (typeof obj.sha256 !== 'string' || !SHA256_RE.test(obj.sha256)) {
    throw new Error(`Invalid diagonal manifest: tiers.${tier}.sha256 must be a 64-char lowercase hex string`);
  }
  for (const key of ['count', 'bytes', 'logicalCount', 'guessCount', 'minScore', 'maxScore'] as const) {
    const v = obj[key];
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 0) {
      throw new Error(`Invalid diagonal manifest: tiers.${tier}.${key} must be a non-negative integer`);
    }
  }
  if ((obj.logicalCount as number) + (obj.guessCount as number) !== (obj.count as number)) {
    throw new Error(`Invalid diagonal manifest: tiers.${tier} logicalCount + guessCount !== count`);
  }
  for (const rangeKey of ['clueRange', 'levelRange'] as const) {
    const range = obj[rangeKey];
    if (
      !Array.isArray(range) ||
      range.length !== 2 ||
      typeof range[0] !== 'number' ||
      typeof range[1] !== 'number' ||
      !Number.isInteger(range[0]) ||
      !Number.isInteger(range[1]) ||
      range[0] > range[1]
    ) {
      throw new Error(`Invalid diagonal manifest: tiers.${tier}.${rangeKey} must be [min, max] integers`);
    }
  }
  return obj as unknown as DiagonalTierManifest;
}

export function validateDiagonalManifest(value: unknown): DiagonalManifest {
  if (typeof value !== 'object' || value === null) {
    throw new Error('Invalid diagonal manifest: expected JSON object');
  }
  const obj = value as Record<string, unknown>;
  if (obj.version !== 1) {
    throw new Error(`Invalid diagonal manifest: unsupported version "${String(obj.version)}"`);
  }
  if (obj.format !== 'pack-a-v1') {
    throw new Error(`Invalid diagonal manifest: unsupported format "${String(obj.format)}"`);
  }
  if (obj.variant !== 'diagonal') {
    throw new Error(`Invalid diagonal manifest: expected variant "diagonal", got "${String(obj.variant)}"`);
  }
  if (typeof obj.generatedAt !== 'string' || Number.isNaN(Date.parse(obj.generatedAt))) {
    throw new Error('Invalid diagonal manifest: generatedAt must be a valid ISO timestamp');
  }
  if (typeof obj.seed !== 'number' || !Number.isInteger(obj.seed)) {
    throw new Error('Invalid diagonal manifest: seed must be an integer');
  }
  if (typeof obj.totalPuzzles !== 'number' || !Number.isInteger(obj.totalPuzzles) || obj.totalPuzzles < 0) {
    throw new Error('Invalid diagonal manifest: totalPuzzles must be a non-negative integer');
  }
  if (typeof obj.tiers !== 'object' || obj.tiers === null) {
    throw new Error('Invalid diagonal manifest: missing tiers');
  }
  const rawTiers = obj.tiers as Record<string, unknown>;
  let sum = 0;
  const tiers = {} as Record<DiagonalTier, DiagonalTierManifest>;
  for (const tier of DIAGONAL_TIERS) {
    tiers[tier] = validateDiagonalTierManifest(tier, rawTiers[tier]);
    sum += tiers[tier].count;
  }
  if (sum !== obj.totalPuzzles) {
    throw new Error(
      `Invalid diagonal manifest: totalPuzzles (${obj.totalPuzzles}) !== sum of tier counts (${sum})`,
    );
  }
  return {
    version: 1,
    format: 'pack-a-v1',
    variant: 'diagonal',
    generatedAt: obj.generatedAt,
    seed: obj.seed,
    totalPuzzles: obj.totalPuzzles,
    tiers,
  };
}

export function encodeDiagonalManifest(manifest: DiagonalManifest): string {
  validateDiagonalManifest(manifest);
  return JSON.stringify(manifest, null, 2) + '\n';
}

export function decodeDiagonalManifest(json: string): DiagonalManifest {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch (err) {
    throw new Error(`Invalid diagonal manifest JSON: ${(err as Error).message}`);
  }
  return validateDiagonalManifest(parsed);
}
