// @vitest-environment jsdom
/**
 * The evaluation: the figures of an audit, the sample a seed draws, the file a reader exports, and the page that shows
 * the published comparison with outside lists. Synthetic records only (see fixtures.ts).
 */
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveView } from '../../src/App';
import { EvaluationPage, intervalText } from '../../src/features/evaluation/EvaluationPage';
import {
  AUDIT_STORAGE_KEY, buildExport, cleanSeed, drawSample, exportFileName, parseSession, proportion, selectionItems, tagItems, tally, wilsonInterval,
  type AuditSession,
} from '../../src/lib/audit';
import { clearDataCache } from '../../src/lib/data';
import { parseHash } from '../../src/lib/router';
import { clearResolvedLoads } from '../../src/lib/useLoad';
import { EvaluationFileSchema, type EvaluationFile } from '../../src/types/schemas';
import { makeAppealsCase, makeBill, makeCase, makeManifest } from './fixtures';

afterEach(cleanup);

const IDS = Array.from({ length: 200 }, (_, n) => `cl-${1000 + n}`);
const courtName = () => 'Synthetic Court';

describe('the figures', () => {
  it('gives the Wilson score interval the pipeline gives', () => {
    // The same textbook values as pipeline/tests/test_evaluation.py.
    expect(wilsonInterval(0, 10)).toEqual({ low: 0, high: 0.2775 });
    expect(wilsonInterval(10, 10)).toEqual({ low: 0.7225, high: 1 });
    expect(wilsonInterval(5, 10)).toEqual({ low: 0.2366, high: 0.7634 });
    expect(wilsonInterval(81, 263)).toEqual({ low: 0.2553, high: 0.3662 });
    expect(wilsonInterval(0, 0)).toBeNull();
  });

  it('counts the share confirmed as yes out of yes and no', () => {
    const result = tally({ a: 'yes', b: 'yes', c: 'no', d: 'unsure', notInSample: 'no' }, ['a', 'b', 'c', 'd', 'e']);
    expect(result).toMatchObject({ yes: 2, no: 1, unsure: 1, judged: 4 });
    expect(result.confirmed).toMatchObject({ count: 2, of: 3, share: 0.6667 });
    expect(proportion(0, 0)).toEqual({ count: 0, of: 0, share: null, interval: null });
    expect(intervalText(proportion(0, 0))).toContain('no interval');
    expect(intervalText(proportion(5, 10))).toBe('23.7% to 76.3%');
  });
});

describe('the sample', () => {
  it('is the same for the same seed, whatever order the records arrive in', () => {
    const first = drawSample(IDS, 'selection', 'A', 20);
    expect(drawSample([...IDS].reverse(), 'selection', 'A', 20)).toEqual(first);
    expect(new Set(first).size).toBe(20);
    expect(first.every((id) => IDS.includes(id))).toBe(true);
  });

  it('changes with the seed and with the question', () => {
    const first = drawSample(IDS, 'selection', 'A', 20);
    expect(drawSample(IDS, 'selection', 'B', 20)).not.toEqual(first);
    expect(drawSample(IDS, 'tags', 'A', 20)).not.toEqual(first);
  });

  it('begins a larger sample with the smaller one, so a reader can go on', () => {
    expect(drawSample(IDS, 'selection', 'A', 50).slice(0, 20)).toEqual(drawSample(IDS, 'selection', 'A', 20));
  });

  it('never draws more than there is, or an item twice', () => {
    expect(drawSample(['x', 'y', 'x'], 'tags', 'A', 20).sort()).toEqual(['x', 'y']);
  });

  it('draws every item about equally often over many seeds', () => {
    const pool = IDS.slice(0, 10);
    const drawn = new Map(pool.map((id) => [id, 0]));
    for (let seed = 0; seed < 2000; seed += 1) for (const id of drawSample(pool, 'selection', `s${seed}`, 3)) drawn.set(id, drawn.get(id)! + 1);
    // Each of 10 items is expected in 600 of 2,000 samples of 3; the bounds are more than four standard deviations wide.
    for (const count of drawn.values()) expect(count).toBeGreaterThan(510), expect(count).toBeLessThan(690);
  });

  it('keeps a seed to what a reader can read out', () => {
    expect(cleanSeed(' Team 7/b ')).toBe('Team7b');
    expect(cleanSeed('')).toBe('A');
    expect(cleanSeed(undefined)).toBe('A');
  });
});

describe('what can be audited', () => {
  it('leaves the hand-picked Supreme Court dockets out of the selection audit', () => {
    const items = selectionItems([makeCase(), makeAppealsCase({ id: 'ca5-25-1', natureOfSuit: '3441 Civil Rights Voting' })], courtName);
    expect(items.map((item) => item.id)).toEqual(['ca5-25-1']);
    expect(items[0]!.context).toContain('Synthetic Court, No.');
    expect(items[0]!.evidence.some((part) => part.label.startsWith('Nature of suit'))).toBe(true);
  });

  it('makes one item of every tag, with the words the rule matched', () => {
    const items = tagItems([makeCase()], [makeBill({ issueTags: [
      { tag: 'mail-voting', ruleId: 'r1', matchedField: 'subject', matchedText: 'vote by mail' },
      { tag: 'redistricting', ruleId: 'r2', matchedField: 'digest', matchedText: 'district lines' },
    ] })], new Map([['mail-voting', 'Mail and absentee voting']]), courtName);
    expect(items.map((item) => item.id)).toEqual(['synthetic-case-1|redistricting', `${makeBill().id}|mail-voting`, `${makeBill().id}|redistricting`]);
    expect(items[1]!.tagLabel).toBe('Mail and absentee voting');
    expect(items[1]!.evidence[0]).toEqual({ label: 'Words the rule matched (subject)', text: 'vote by mail' });
    // The pipeline accepts an item id only in this shape (dhq/evaluation.py, read_audit).
    for (const item of items) expect(item.id).toMatch(/^[A-Za-z0-9|:._-]{1,160}$/);
  });
});

describe('the file a reader exports', () => {
  const session: AuditSession = { task: 'tags', seed: 'A', size: 3, release: 'abc', startedAt: '2026-01-02T03:04:05Z', answers: { b: 'no', a: 'yes', stray: 'yes' } };

  it('holds the sampled items that were answered, in the order of the sample, and nothing else about the reader', () => {
    const audit = buildExport(session, ['a', 'b', 'c'], 500, { name: '  Ada Reader ', role: 'law student' }, '2026-01-01T00:00:00Z', new Date('2026-01-02T04:00:00.123Z'));
    expect(audit).toEqual({
      schema: 'dhq-audit-1', task: 'tags', release: 'abc', releaseGeneratedAt: '2026-01-01T00:00:00Z', seed: 'A', sampleSize: 3, population: 500,
      annotator: { name: 'Ada Reader', role: 'law student' }, startedAt: '2026-01-02T03:04:05Z', finishedAt: '2026-01-02T04:00:00Z',
      items: [{ id: 'a', answer: 'yes' }, { id: 'b', answer: 'no' }],
    });
    expect(exportFileName(audit)).toBe('audit-tags-2026-01-02-ada-reader-seed-A.json');
    expect(exportFileName({ ...audit, annotator: { name: '', role: '' } })).toBe('audit-tags-2026-01-02-reader-seed-A.json');
  });

  it('continues a stored audit only when it is whole', () => {
    expect(parseSession(JSON.stringify(session))).toEqual(session);
    expect(parseSession(JSON.stringify({ ...session, answers: { a: 'yes', b: 'perhaps' } }))!.answers).toEqual({ a: 'yes' });
    expect(parseSession(JSON.stringify({ ...session, task: 'outcome' }))).toBeNull();
    expect(parseSession('{')).toBeNull();
    expect(parseSession(null)).toBeNull();
    expect(AUDIT_STORAGE_KEY).toBe('dhq.audit.v1');
  });
});

describe('the addresses', () => {
  it('lead to the evaluation and to the audit, and nowhere else under them', () => {
    expect(resolveView(parseHash('#/evaluation'))).toEqual({ name: 'evaluation' });
    expect(resolveView(parseHash('#/evaluation/audit?task=tags'))).toEqual({ name: 'audit' });
    expect(resolveView(parseHash('#/evaluation/else'))).toEqual({ name: 'notfound' });
    expect(resolveView(parseHash('#/evaluation/audit/else'))).toEqual({ name: 'notfound' });
  });
});

function makeEvaluation(overrides: Partial<EvaluationFile> = {}): EvaluationFile {
  return EvaluationFileSchema.parse({
    generatedAt: '2026-06-14T10:00:00Z', interval: { level: 0.95, method: 'wilson' }, publishedDistrictAndStateCases: 12,
    references: [{
      id: 'synthetic-list', ruleId: 'eval-recall-1', name: 'Synthetic list of election cases', publisher: 'Synthetic Institute, a department',
      url: 'https://example.test/list', scope: 'Synthetic scope.', definition: 'Synthetic definition.', matching: 'By docket number.', caveat: 'Synthetic caveat.',
      periodFrom: '2024-01-01', periodTo: '2024-12-31', retrievedOn: '2026-01-01', listed: 10,
      steps: [{ label: 'Located in the archive', ...proportion(8, 10) }],
      found: proportion(5, 10),
      strata: [{ dimension: 'Year filed', rows: [{ label: '2024', ...proportion(5, 10) }] }],
      missed: [
        { title: 'Synthetic Gamma v. Delta', court: 'azd', docketNumber: null, date: '2024-10-30', docketId: '200', reason: 'Held under another nature of suit.' },
        { title: 'Synthetic Iota v. Kappa', court: null, docketNumber: '3:24-cv-00007', date: null, docketId: null, reason: 'Not located.' },
      ],
    }],
    audits: { ruleId: 'eval-audit-1', schema: 'dhq-audit-1', minSharedItems: 10, audits: [], comparisons: [] },
    ...overrides,
  });
}

describe('the evaluation page', () => {
  beforeEach(() => {
    clearDataCache();
    clearResolvedLoads();
  });
  afterEach(() => vi.unstubAllGlobals());

  function serve(evaluation: EvaluationFile | null) {
    vi.stubGlobal('fetch', async (url: string) => {
      const path = new URL(url, 'http://localhost').pathname.replace(/^.*?\/data\//, '');
      const body = path === 'manifest.json' ? makeManifest() : path === 'evaluation.json' ? evaluation : null;
      return new Response(JSON.stringify(body ?? {}), { status: body ? 200 : 404 });
    });
  }

  it('gives every share as a count out of a total with its interval, and lists the cases not found by reason', async () => {
    serve(makeEvaluation());
    render(<EvaluationPage route={parseHash('#/evaluation')} />);
    const list = (await screen.findByRole('heading', { name: 'Synthetic list of election cases' })).closest('section')!;
    expect(within(list).getAllByText('5 of 10').length).toBeGreaterThan(0);
    expect(list.textContent).toContain('95% interval: 23.7% to 76.3%');
    expect(within(list).getByRole('link', { name: /Synthetic Institute, a department/ }).getAttribute('href')).toBe('https://example.test/list');
    const located = within(list).getByRole('row', { name: /Located in the archive/ });
    expect(located.textContent).toContain('8 of 10');
    expect(located.textContent).toContain('80%');
    expect(within(list).getByText('The 2 listed cases that are not published here')).toBeTruthy();
    expect(within(list).getByRole('link', { name: /RECAP docket 200/ }).getAttribute('href')).toBe('https://www.courtlistener.com/docket/200/');
    expect(within(list).getByText('3:24-cv-00007')).toBeTruthy();
  });

  it('says plainly that no audit has been recorded, and offers one', async () => {
    serve(makeEvaluation());
    render(<EvaluationPage route={parseHash('#/evaluation')} />);
    expect(await screen.findByText('No audit has been recorded yet.')).toBeTruthy();
    expect(screen.getAllByRole('link', { name: 'Start an audit' }).every((link) => link.getAttribute('href') === '#/evaluation/audit')).toBe(true);
  });

  it('publishes an audit under its reader’s name, and the agreement of two readers', async () => {
    const audit = { ruleId: 'eval-audit-1', task: 'selection' as const, role: 'law student', finishedAt: '2026-02-03T04:05:06Z', release: 'abc', seed: 'A', population: 500, judged: 20, yes: 17, no: 2, unsure: 1, confirmed: proportion(17, 19) };
    serve(makeEvaluation({ audits: {
      ruleId: 'eval-audit-1', schema: 'dhq-audit-1', minSharedItems: 10,
      audits: [{ ...audit, id: 'one', annotator: 'Ada Reader' }, { ...audit, id: 'two', annotator: 'Ben Reader', role: null }],
      comparisons: [{ task: 'selection', first: 'one', second: 'two', shared: 20, agreed: proportion(18, 20), kappa: 0.61 }],
    } }));
    render(<EvaluationPage route={parseHash('#/evaluation')} />);
    const row = (await screen.findAllByRole('row', { name: /^Ada Reader, law student/ }))[0]!;
    expect(row.textContent).toContain('law student');
    expect(row.textContent).toContain('89%');
    expect(screen.queryByText('No audit has been recorded yet.')).toBeNull();
    const pair = screen.getByRole('row', { name: /Ada Reader and Ben Reader/ });
    expect(pair.textContent).toContain('90%');
    expect(pair.textContent).toContain('0.61');
  });

  it('shows a release without the file as an error, not as an empty evaluation', async () => {
    serve(null);
    render(<EvaluationPage route={parseHash('#/evaluation')} />);
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.queryByText('No audit has been recorded yet.')).toBeNull();
  });
});
