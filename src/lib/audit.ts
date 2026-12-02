/**
 * A reader's audit of what the rules produced: a random sample drawn by a seed, one question per item, and the
 * counts that come out of it. Everything here is deterministic, so two readers who keep the same seed on the same
 * release judge the same items, and a published audit can be drawn again by anyone.
 */
import type { AuditTask, LegalCaseSummary, LegislativeInstrumentSummary, Proportion } from '../types/schemas';
import { billLabel } from './bills';
import { SCOTUS_ID } from './courts';
import { buildHash } from './router';

export const AUDIT_SCHEMA = 'dhq-audit-1';
export const AUDIT_STORAGE_KEY = 'dhq.audit.v1';
export const SAMPLE_SIZES = [20, 50, 100] as const;
export const DEFAULT_SEED = 'A';
export type AuditAnswer = 'yes' | 'no' | 'unsure';
export const ANSWER_LABELS: Readonly<Record<AuditAnswer, string>> = { yes: 'Yes', no: 'No', unsure: 'Cannot tell from the record' };

export const TASKS: Readonly<Record<AuditTask, { label: string; noun: string; question: string; guide: string }>> = {
  selection: {
    label: 'Is it an election case?',
    noun: 'selected case',
    question: 'Does this case concern the law of public elections?',
    guide: 'Yes when the dispute is about voting, voter registration, ballots, candidates and ballot access, the drawing of districts, campaign finance, the running of an election or its result. No when elections are only mentioned, or the election is not a public one (a union, a company, an association).',
  },
  tags: {
    label: 'Does the issue tag fit?',
    noun: 'assigned tag',
    question: 'Is this issue a subject of the record?',
    guide: 'Yes when the record itself deals with the issue the tag names. No when the words only appear in passing, describe existing law the record does not change, or mean something else here.',
  },
};

export interface AuditItem {
  /** A case id, or a record id and a tag joined by "|". */
  id: string;
  title: string;
  /** The court or the legislature, and the number the record goes by. */
  context: string;
  /** Passages of the record a reader can judge from, each with what it is. */
  evidence: Array<{ label: string; text: string }>;
  /** The page of the record on this site. */
  href: string;
  /** The record at its source. */
  sourceUrl: string;
  /** For a tag: its label. */
  tagLabel?: string;
}

/* ---------- the sample ---------- */

/** A 32-bit hash of a string (xmur3), used to seed the generator. */
function hashSeed(text: string): number {
  let h = 1779033703 ^ text.length;
  for (let i = 0; i < text.length; i += 1) {
    h = Math.imul(h ^ text.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  h = Math.imul(h ^ (h >>> 16), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return (h ^ (h >>> 16)) >>> 0;
}

/** mulberry32: a small generator with a published algorithm, so a sample can be drawn again outside this site. */
function generator(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * A simple random sample without replacement: the ids sorted, shuffled by the seed, and the first `size` taken. A
 * larger sample of the same seed therefore begins with the smaller one.
 */
export function drawSample(ids: readonly string[], task: AuditTask, seed: string, size: number): string[] {
  const pool = [...new Set(ids)].sort();
  const next = generator(hashSeed(`${task}:${seed}`));
  const take = Math.min(size, pool.length);
  for (let i = 0; i < take; i += 1) {
    const j = i + Math.floor(next() * (pool.length - i));
    [pool[i], pool[j]] = [pool[j]!, pool[i]!];
  }
  return pool.slice(0, take);
}

/* ---------- the figures ---------- */

const Z_95 = 1.959963984540054;

/** The Wilson score interval of a share at 95 percent, as the pipeline computes it (dhq/evaluation.py). */
export function wilsonInterval(successes: number, trials: number): { low: number; high: number } | null {
  if (trials <= 0 || successes < 0 || successes > trials) return null;
  const p = successes / trials;
  const denominator = 1 + (Z_95 * Z_95) / trials;
  const centre = (p + (Z_95 * Z_95) / (2 * trials)) / denominator;
  const half = (Z_95 * Math.sqrt((p * (1 - p)) / trials + (Z_95 * Z_95) / (4 * trials * trials))) / denominator;
  const round = (value: number) => Math.round(value * 10000) / 10000;
  return { low: round(Math.max(0, centre - half)), high: round(Math.min(1, centre + half)) };
}

export function proportion(count: number, of: number): Proportion {
  return { count, of, share: of > 0 ? Math.round((count / of) * 10000) / 10000 : null, interval: wilsonInterval(count, of) };
}

export interface AuditTally { yes: number; no: number; unsure: number; judged: number; confirmed: Proportion }

/** The share confirmed is yes out of yes and no. "Cannot tell" is counted beside it, as neither. */
export function tally(answers: Readonly<Record<string, AuditAnswer>>, sample: readonly string[]): AuditTally {
  const counts = { yes: 0, no: 0, unsure: 0 };
  for (const id of sample) {
    const answer = answers[id];
    if (answer) counts[answer] += 1;
  }
  return { ...counts, judged: counts.yes + counts.no + counts.unsure, confirmed: proportion(counts.yes, counts.yes + counts.no) };
}

/* ---------- what can be audited ---------- */

function clip(text: string, limit = 700): string {
  return text.length > limit ? `${text.slice(0, limit).trimEnd()} […]` : text;
}

function caseEvidence(record: LegalCaseSummary): AuditItem['evidence'] {
  const evidence: AuditItem['evidence'] = [];
  if (record.about?.text) evidence.push({ label: record.about.source === 'opinion' ? 'Opening of the opinion' : 'What the record says it is about', text: clip(record.about.text) });
  if (record.natureOfSuit) evidence.push({ label: 'Nature of suit in the court’s record', text: record.natureOfSuit });
  if (record.matchedTerms?.length) evidence.push({ label: 'Election phrases counted in the opinion', text: record.matchedTerms.map((term) => `${term.term} (${term.count})`).join(', ') });
  return evidence;
}

function caseContext(record: LegalCaseSummary, courtName: (record: LegalCaseSummary) => string): string {
  return `${courtName(record)}, No. ${record.docketNumber}`;
}

/** The cases a rule selected: every case but the Supreme Court dockets, which a maintainer lists by hand. */
export function selectionItems(cases: readonly LegalCaseSummary[], courtName: (record: LegalCaseSummary) => string): AuditItem[] {
  return cases.filter((record) => record.courtId !== SCOTUS_ID).map((record) => ({
    id: record.id,
    title: record.caseName,
    context: caseContext(record, courtName),
    evidence: caseEvidence(record),
    href: buildHash(['litigation', record.id]),
    sourceUrl: record.sourceUrl,
  }));
}

/** Every issue tag a rule assigned to a case or a measure, one item each. */
export function tagItems(
  cases: readonly LegalCaseSummary[],
  bills: readonly LegislativeInstrumentSummary[],
  labels: ReadonlyMap<string, string>,
  courtName: (record: LegalCaseSummary) => string,
): AuditItem[] {
  const items: AuditItem[] = [];
  for (const record of cases) {
    for (const tag of record.issueTags) {
      items.push({
        id: `${record.id}|${tag.tag}`,
        title: record.caseName,
        context: caseContext(record, courtName),
        tagLabel: labels.get(tag.tag) ?? tag.tag,
        evidence: [{ label: `Words the rule matched (${tag.matchedField})`, text: clip(tag.matchedText) }, ...caseEvidence(record).slice(0, 1)],
        href: buildHash(['litigation', record.id]),
        sourceUrl: record.sourceUrl,
      });
    }
  }
  for (const bill of bills) {
    for (const tag of bill.issueTags) {
      const evidence: AuditItem['evidence'] = [{ label: `Words the rule matched (${tag.matchedField})`, text: clip(tag.matchedText) }];
      if (bill.about?.text) evidence.push({ label: 'What the measure would do, from its official text', text: clip(bill.about.text) });
      else if (bill.title) evidence.push({ label: 'Official title', text: clip(bill.title) });
      items.push({
        id: `${bill.id}|${tag.tag}`,
        title: bill.subject?.trim() || bill.title?.trim() || bill.identifier,
        context: `${billLabel(bill)}, ${bill.session}`,
        tagLabel: labels.get(tag.tag) ?? tag.tag,
        evidence,
        href: buildHash(['laws', bill.id]),
        sourceUrl: bill.officialUrl,
      });
    }
  }
  return items;
}

/* ---------- a reader's work, kept in this browser and exported as a file ---------- */

export interface AuditSession {
  task: AuditTask;
  seed: string;
  size: number;
  /** The release the sample was drawn from. A session of another release is not continued. */
  release: string;
  startedAt: string;
  answers: Record<string, AuditAnswer>;
}

function isAnswer(value: unknown): value is AuditAnswer {
  return value === 'yes' || value === 'no' || value === 'unsure';
}

export function parseSession(raw: string | null): AuditSession | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<AuditSession> | null;
    if (!value || (value.task !== 'selection' && value.task !== 'tags')) return null;
    if (typeof value.seed !== 'string' || typeof value.size !== 'number' || typeof value.release !== 'string' || typeof value.startedAt !== 'string') return null;
    const answers: Record<string, AuditAnswer> = {};
    for (const [id, answer] of Object.entries(value.answers ?? {})) if (isAnswer(answer)) answers[id] = answer;
    return { task: value.task, seed: value.seed, size: value.size, release: value.release, startedAt: value.startedAt, answers };
  } catch {
    return null;
  }
}

export function readSession(): AuditSession | null {
  try {
    return parseSession(window.localStorage.getItem(AUDIT_STORAGE_KEY));
  } catch {
    return null;
  }
}

/** False when the browser refuses storage; the audit then lives only as long as the page is open. */
export function writeSession(session: AuditSession | null): boolean {
  try {
    if (session) window.localStorage.setItem(AUDIT_STORAGE_KEY, JSON.stringify(session));
    else window.localStorage.removeItem(AUDIT_STORAGE_KEY);
    return true;
  } catch {
    return false;
  }
}

/** A seed is a short word a reader can say to another reader: letters, digits, dot, dash and underscore. */
export function cleanSeed(value: string | undefined): string {
  const seed = (value ?? '').replace(/[^A-Za-z0-9._-]/g, '').slice(0, 40);
  return seed || DEFAULT_SEED;
}

function utcSeconds(date: Date): string {
  return `${date.toISOString().slice(0, 19)}Z`;
}

export interface AuditExport {
  schema: typeof AUDIT_SCHEMA;
  task: AuditTask;
  release: string;
  releaseGeneratedAt: string | null;
  seed: string;
  sampleSize: number;
  population: number;
  annotator: { name: string; role: string };
  startedAt: string;
  finishedAt: string;
  items: Array<{ id: string; answer: AuditAnswer }>;
}

/** The file a reader sends in: which items were drawn and what was answered, in the order of the sample. */
export function buildExport(
  session: AuditSession, sample: readonly string[], population: number, annotator: { name: string; role: string },
  releaseGeneratedAt: string | null, now: Date = new Date(),
): AuditExport {
  return {
    schema: AUDIT_SCHEMA,
    task: session.task,
    release: session.release,
    releaseGeneratedAt,
    seed: session.seed,
    sampleSize: sample.length,
    population,
    annotator: { name: annotator.name.trim().slice(0, 80), role: annotator.role.trim().slice(0, 120) },
    startedAt: session.startedAt,
    finishedAt: utcSeconds(now),
    items: sample.filter((id) => session.answers[id]).map((id) => ({ id, answer: session.answers[id]! })),
  };
}

export function exportFileName(audit: Pick<AuditExport, 'task' | 'seed' | 'finishedAt' | 'annotator'>): string {
  const who = audit.annotator.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'reader';
  return `audit-${audit.task}-${audit.finishedAt.slice(0, 10)}-${who}-seed-${audit.seed}.json`;
}
