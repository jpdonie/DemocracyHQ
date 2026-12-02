/**
 * The audit: a reader draws a random sample of what a rule produced, answers one question about each item from the
 * record, and gets the figures and a file of the answers. Nothing leaves the browser; the file is the reader's to send.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { AUDIT_TASKS, type AuditTask } from '../../types/schemas';
import { REPO_URL, correctionUrl } from '../../config';
import {
  ANSWER_LABELS, DEFAULT_SEED, SAMPLE_SIZES, TASKS, buildExport, cleanSeed, drawSample, exportFileName, readSession, selectionItems, tagItems, tally, writeSession,
  type AuditAnswer, type AuditItem, type AuditSession,
} from '../../lib/audit';
import { useCore, useStateLegislation } from '../../lib/core';
import { caseCourtListName } from '../../lib/courts';
import { releaseToken } from '../../lib/data';
import { downloadText } from '../../lib/export';
import { formatNumber, formatPercent } from '../../lib/format';
import { useTagLabels } from '../../lib/labels';
import { buildHash, patchQuery, type Route } from '../../lib/router';
import { dataOf } from '../../lib/useLoad';
import { A, BackLink, Ext, Loading, Section, Segmented, TableScroll, TextField, TypeMark } from '../../components/ui';
import { ShareMeter, intervalText } from './EvaluationPage';

function isTask(value: string | undefined): value is AuditTask {
  return (AUDIT_TASKS as readonly string[]).includes(value ?? '');
}

function sizeOf(value: string | undefined): number {
  const size = Number(value);
  return (SAMPLE_SIZES as readonly number[]).includes(size) ? size : SAMPLE_SIZES[0];
}

function ItemCard({ item, task, position, total, answer, onAnswer, onBack }: {
  item: AuditItem; task: AuditTask; position: number; total: number; answer: AuditAnswer | undefined;
  onAnswer: (answer: AuditAnswer) => void; onBack: (() => void) | null;
}) {
  const heading = useRef<HTMLHeadingElement | null>(null);
  // Each item is a new question: focus moves to its heading, so a screen reader reads it and the keyboard starts there.
  useEffect(() => { heading.current?.focus(); }, [item.id]);
  return (
    <section className="audit-card" aria-labelledby="audit-item-h">
      <p className="audit-progress">Item {position} of {total}</p>
      <h2 id="audit-item-h" tabIndex={-1} ref={heading} className="audit-title">{item.title}</h2>
      <p className="quiet">{item.context}</p>
      {item.tagLabel ? <p className="audit-tag">Issue tag assigned by the rule: <strong>{item.tagLabel}</strong></p> : null}
      {item.evidence.length > 0
        ? item.evidence.map((part) => (
          <figure className="audit-evidence" key={part.label}>
            <figcaption>{part.label}</figcaption>
            <blockquote>{part.text}</blockquote>
          </figure>
        ))
        : <p className="quiet">This record carries no passage. Open it at its source to judge it.</p>}
      <p className="inline-links">
        <Ext href={item.sourceUrl}>Open at the source</Ext>
        <a href={item.href} target="_blank" rel="noopener">Open the record on this site in a new tab</a>
      </p>
      <fieldset className="audit-question">
        <legend>{TASKS[task].question}</legend>
        <p className="quiet">{TASKS[task].guide}</p>
        <div className="btn-row">
          {(Object.keys(ANSWER_LABELS) as AuditAnswer[]).map((value) => (
            <button key={value} type="button" className="btn" aria-pressed={answer === value} onClick={() => onAnswer(value)}>{ANSWER_LABELS[value]}</button>
          ))}
        </div>
      </fieldset>
      {onBack ? <p><button type="button" className="link-btn" onClick={onBack}>Back to the item before</button></p> : null}
    </section>
  );
}

function Results({ session, sample, items, population, releaseGeneratedAt, onRestart, onReview }: {
  session: AuditSession; sample: string[]; items: ReadonlyMap<string, AuditItem>; population: number; releaseGeneratedAt: string | null;
  onRestart: () => void; onReview: (index: number) => void;
}) {
  const [name, setName] = useState('');
  const [role, setRole] = useState('');
  const [status, setStatus] = useState('');
  const heading = useRef<HTMLHeadingElement | null>(null);
  useEffect(() => { heading.current?.focus(); }, []);
  const result = tally(session.answers, sample);
  const refused = sample.filter((id) => session.answers[id] !== 'yes');
  const download = () => {
    const audit = buildExport(session, sample, population, { name, role }, releaseGeneratedAt);
    const fileName = exportFileName(audit);
    downloadText(fileName, 'application/json', `${JSON.stringify(audit, null, 2)}\n`);
    setStatus(`Downloaded ${fileName}`);
  };
  const issue = correctionUrl(`Audit: ${TASKS[session.task].label}`, typeof window === 'undefined' ? '' : window.location.href);
  return (
    <>
      <section className="audit-card" aria-labelledby="audit-result-h">
        <h2 id="audit-result-h" tabIndex={-1} ref={heading}>Your audit</h2>
        <div className="eval-figure">
          <p className="eval-number">{formatPercent(result.confirmed.share, 0)}</p>
          <ShareMeter value={result.confirmed} />
          <p className="eval-count">
            You confirmed <strong>{result.yes} of {result.yes + result.no}</strong> {result.yes + result.no === 1 ? TASKS[session.task].noun : `${TASKS[session.task].noun}s`} you could decide.
            {' '}95% interval: {intervalText(result.confirmed)}.
            {result.unsure > 0 ? ` For ${result.unsure} more you could not tell from the record.` : ''}
          </p>
        </div>
        <p className="quiet">
          A sample of {formatNumber(sample.length)} from {formatNumber(population)}, drawn with seed <span className="hash">{session.seed}</span>. The interval is wide for a small sample; a hundred items narrow it to about a fifth of the scale at most.
        </p>
      </section>

      {refused.length > 0 ? (
        <Section title="What you did not confirm" id="audit-refused">
          <TableScroll label="Items answered no or cannot tell">
            <table className="table table-dense">
              <thead><tr><th scope="col">Record</th>{session.task === 'tags' ? <th scope="col">Tag</th> : null}<th scope="col">Your answer</th><th scope="col"><span className="sr-only">Change</span></th></tr></thead>
              <tbody>
                {refused.map((id) => {
                  const item = items.get(id);
                  return (
                    <tr key={id}>
                      <th scope="row">{item ? <a href={item.href}>{item.title}</a> : id}<br /><span className="quiet">{item?.context}</span></th>
                      {session.task === 'tags' ? <td>{item?.tagLabel}</td> : null}
                      <td>{ANSWER_LABELS[session.answers[id]!]}</td>
                      <td><button type="button" className="link-btn" onClick={() => onReview(sample.indexOf(id))}>Look again</button></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </TableScroll>
        </Section>
      ) : null}

      <Section title="Put it on the record" id="audit-export" note="Your answers are kept only in this browser. The file holds the ids of the items, your answers, the seed and the name you give here. Nothing else.">
        <div className="filters-grid audit-who">
          <TextField label="Name, as it should be published" value={name} onChange={setName} type="search" placeholder="Optional" />
          <TextField label="Role (for example: law student, election lawyer)" value={role} onChange={setRole} type="search" placeholder="Optional" />
        </div>
        <div className="btn-row">
          <button type="button" className="btn btn-primary" onClick={download}>Download the audit file</button>
          <button type="button" className="btn" onClick={onRestart}>Start another audit</button>
        </div>
        <p className="btn-status" role="status">{status}</p>
        <p>
          To have the audit counted, {issue ? <>attach the file to <Ext href={issue}>an issue on GitHub</Ext></> : 'send the file to the maintainers'}{REPO_URL ? <>, or open a pull request that adds it to <span className="hash">pipeline/seeds/audits</span></> : null}. It is published under the name in the file from the next data release, on the <A to={buildHash(['evaluation'], { section: 'audits' })}>evaluation page</A>, beside every other reader&rsquo;s audit. Where two readers judged the same sample, their agreement is published too.
        </p>
      </Section>
    </>
  );
}

export function AuditPage({ route }: { route: Route }) {
  const core = useCore();
  const labels = useTagLabels();
  const [session, setSession] = useState<AuditSession | null>(null);
  // While an audit runs, its own question, seed and size hold, whatever the address says.
  const task: AuditTask = session?.task ?? (isTask(route.query.task) ? route.query.task : 'selection');
  const seed = session?.seed ?? cleanSeed(route.query.seed);
  const size = session?.size ?? sizeOf(route.query.n);
  const stateMeasures = useStateLegislation(task === 'tags');
  const manifest = dataOf(core.manifest);
  const cases = dataOf(core.cases);
  const bills = dataOf(core.bills);
  const courts = dataOf(core.courts);
  const stateBills = dataOf(stateMeasures);
  const release = manifest ? releaseToken(manifest) : null;

  const population = useMemo<AuditItem[] | null>(() => {
    if (!cases) return null;
    const courtName = (record: Parameters<typeof caseCourtListName>[0]) => caseCourtListName(record, courts?.get(record.courtId));
    if (task === 'selection') return selectionItems(cases, courtName);
    if (!bills || !stateBills) return null;
    return tagItems(cases, [...bills.bills, ...stateBills.bills], labels, courtName);
  }, [task, cases, bills, stateBills, courts, labels]);
  const byId = useMemo(() => new Map((population ?? []).map((item) => [item.id, item])), [population]);
  const sample = useMemo(() => (population ? drawSample(population.map((item) => item.id), task, seed, size) : []), [population, task, seed, size]);

  const [index, setIndex] = useState(0);
  const [stored, setStored] = useState(true);
  // An audit begun earlier in this browser is continued when it is of this release.
  useEffect(() => {
    if (!release || session) return;
    const earlier = readSession();
    if (earlier && earlier.release === release && Object.keys(earlier.answers).length > 0) {
      setSession(earlier);
      setIndex(Math.min(Object.keys(earlier.answers).length, earlier.size));
    }
    // Only when the release is known: the choices on the page start a new audit through the button.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [release]);

  const update = (next: AuditSession | null) => {
    setSession(next);
    setStored(writeSession(next));
  };
  const start = () => {
    if (!release) return;
    update({ task, seed, size, release, startedAt: `${new Date().toISOString().slice(0, 19)}Z`, answers: {} });
    setIndex(0);
  };
  const answer = (value: AuditAnswer) => {
    const id = sample[index];
    if (!session || !id) return;
    update({ ...session, answers: { ...session.answers, [id]: value } });
    // After a second look from the results, an answer returns there; otherwise the next item follows.
    const answered = Object.keys(session.answers).length + (session.answers[id] ? 0 : 1);
    setIndex(answered >= sample.length ? sample.length : index + 1);
  };
  const restart = () => { update(null); setIndex(0); };

  const running = session !== null && sample.length > 0;
  const done = running && index >= sample.length;
  const current = running && !done ? byId.get(sample[index]!) : undefined;

  return (
    <article className="view view-wide view-doc view-eval">
      <header className="view-head">
        <BackLink to={buildHash(['evaluation'])}>Evaluation</BackLink>
        <TypeMark type="data" label="Audit" />
        <h1 tabIndex={-1}>Check a sample yourself</h1>
        <p className="lede">A random sample of what the rules produced, one question for each item, and your figures at the end.</p>
      </header>

      {!running ? (
        <Section title="Choose what to check" id="audit-setup">
          <Segmented label="Question" value={task} options={AUDIT_TASKS.map((value) => ({ value, label: TASKS[value].label }))} onChange={(value) => patchQuery(route, { task: value })} />
          <p>{task === 'selection'
            ? 'The sample is drawn from the cases a rule selected in the courts of appeals, the district courts and the state courts. The Supreme Court dockets are left out, because a maintainer lists them by hand.'
            : 'The sample is drawn from every issue tag a keyword rule assigned to a case or to a measure of Congress, California or another state legislature.'}
          </p>
          <Segmented label="Sample size" value={String(size)} options={SAMPLE_SIZES.map((value) => ({ value: String(value), label: `${value} items` }))} onChange={(value) => patchQuery(route, { n: value })} />
          <div className="filters-grid audit-who">
            <TextField label="Seed of the random draw" value={route.query.seed ?? DEFAULT_SEED} onChange={(value) => patchQuery(route, { seed: value.replace(/[^A-Za-z0-9._-]/g, '').slice(0, 40) || null })} type="search" />
          </div>
          <p className="quiet">Keep the seed to judge the same items as another reader, so that your answers can be compared. Change it to draw other items.</p>
          {population
            ? (
              <>
                <p><strong>{formatNumber(Math.min(size, population.length))} of {formatNumber(population.length)}</strong> {TASKS[task].noun}s will be drawn.</p>
                <div className="btn-row"><button type="button" className="btn btn-primary" onClick={start} disabled={!release || population.length === 0}>Start</button></div>
              </>
            )
            : <Loading what="the records" />}
        </Section>
      ) : null}

      {current ? (
        <ItemCard
          item={current} task={session!.task} position={index + 1} total={sample.length} answer={session!.answers[current.id]}
          onAnswer={answer} onBack={index > 0 ? () => setIndex(index - 1) : null}
        />
      ) : null}
      {running && !done && !current ? <Loading what="the sample" /> : null}
      {running && !done ? (
        <p className="audit-foot">
          <progress max={sample.length} value={Object.keys(session!.answers).length} aria-label="Items answered" />
          <span className="quiet">{Object.keys(session!.answers).length} of {sample.length} answered{stored ? '. Your answers are kept in this browser, so you can stop and come back.' : '. This browser does not allow the site to keep them: they are lost when the page is closed.'}</span>
          <button type="button" className="link-btn" onClick={restart}>Discard and start over</button>
        </p>
      ) : null}

      {done ? (
        <Results
          session={session!} sample={sample} items={byId} population={population?.length ?? 0} releaseGeneratedAt={manifest?.generatedAt ?? null}
          onRestart={restart} onReview={setIndex}
        />
      ) : null}
    </article>
  );
}
