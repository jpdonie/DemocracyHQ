/**
 * Evaluation: how much of the election litigation other people have listed is published here, and what readers found
 * when they checked the rules' output by hand. Every figure is a count out of a total with its interval; every case
 * not found is listed.
 */
import { useEffect } from 'react';
import type { AuditSummary, EvaluationFile, Proportion, ReferenceList, ReferenceMiss } from '../../types/schemas';
import { APP_NAME, REPO_URL } from '../../config';
import { loadEvaluation } from '../../lib/data';
import { TASKS } from '../../lib/audit';
import { formatDate, formatDateTime, formatNumber, formatPercent } from '../../lib/format';
import { buildHash, type Route } from '../../lib/router';
import { useLoad } from '../../lib/useLoad';
import { A, Async, Ext, GapNotice, Method, Section, TableScroll, TypeMark } from '../../components/ui';

/** "78.3 to 86.1 percent", or the words for a share that has no interval. */
export function intervalText(value: Proportion): string {
  return value.interval ? `${formatPercent(value.interval.low)} to ${formatPercent(value.interval.high)}` : 'no interval: nothing to count';
}

/**
 * A share drawn on a track from 0 to 100 percent: the bar ends at the share, and the bracket over it spans the 95 percent
 * interval. The figures stand beside it as text, so the drawing is hidden from screen readers.
 */
export function ShareMeter({ value, slim }: { value: Proportion; slim?: boolean }) {
  if (value.share === null) return <span className="meter meter-empty" aria-hidden="true" />;
  const percent = (fraction: number) => `${(fraction * 100).toFixed(2)}%`;
  return (
    <span className={`meter${slim ? ' meter-slim' : ''}`} aria-hidden="true">
      <span className="meter-fill" style={{ width: percent(value.share) }} />
      {value.interval ? <span className="meter-interval" style={{ left: percent(value.interval.low), width: percent(value.interval.high - value.interval.low) }} /> : null}
    </span>
  );
}

function Headline({ list }: { list: ReferenceList }) {
  return (
    <div className="eval-figure">
      <p className="eval-number">{formatPercent(list.found.share, 0)}</p>
      <ShareMeter value={list.found} />
      <p className="eval-count">
        <strong>{formatNumber(list.found.count)} of {formatNumber(list.found.of)}</strong> listed cases are published here.
        {' '}95% interval: {intervalText(list.found)}.
      </p>
    </div>
  );
}

function courtlistenerDocket(id: string): string {
  return `https://www.courtlistener.com/docket/${id}/`;
}

function MissedTable({ missed, name }: { missed: ReferenceMiss[]; name: string }) {
  const reasons = [...new Set(missed.map((item) => item.reason))];
  return (
    <>
      {reasons.map((reason) => {
        const rows = missed.filter((item) => item.reason === reason);
        return (
          <div className="eval-missed-group" key={reason}>
            <h4>{formatNumber(rows.length)} {rows.length === 1 ? 'case' : 'cases'}</h4>
            <p className="quiet">{reason}</p>
            <TableScroll label={`Cases of ${name} that are not published here: ${reason}`}>
              <table className="table table-dense">
                <thead><tr><th scope="col">Case, as the list names it</th><th scope="col">Court</th><th scope="col">Docket</th><th scope="col">Date in the list</th></tr></thead>
                <tbody>
                  {rows.map((item, index) => (
                    <tr key={index}>
                      <th scope="row">{item.title}</th>
                      <td>{item.court ?? 'Not recorded'}</td>
                      <td>{item.docketId ? <Ext href={courtlistenerDocket(item.docketId)}>RECAP docket {item.docketId}</Ext> : item.docketNumber ?? 'Not located'}</td>
                      <td>{item.date ? formatDate(item.date) : 'Not recorded'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableScroll>
          </div>
        );
      })}
    </>
  );
}

function ShareRows({ caption, head, rows, counts = 'Published, of listed' }: { caption: string; head: string; rows: Array<Proportion & { label: string }>; counts?: string }) {
  return (
    <TableScroll label={caption}>
      <table className="table table-dense eval-shares eval-shares-fixed">
        <caption className="sr-only">{caption}</caption>
        <thead><tr><th scope="col">{head}</th><th scope="col" className="num eval-count-head">{counts}</th><th scope="col" className="num">Share</th><th scope="col" className="eval-interval-head">95% interval</th></tr></thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.label}>
              <th scope="row">{row.label}</th>
              <td className="num">{formatNumber(row.count)} of {formatNumber(row.of)}</td>
              <td className="num">{formatPercent(row.share, 0)}</td>
              <td className="eval-interval-cell"><ShareMeter value={row} slim /><span>{intervalText(row)}</span></td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableScroll>
  );
}

function Reference({ list }: { list: ReferenceList }) {
  return (
    <section className="eval-list" id={`list-${list.id}`} aria-labelledby={`list-${list.id}-h`}>
      <h3 id={`list-${list.id}-h`}>{list.name}</h3>
      <Headline list={list} />
      <dl className="facts facts-tight eval-facts">
        <div><dt>What the list holds</dt><dd>{list.scope}</dd></div>
        <div><dt>Who decides what is on it</dt><dd>{list.definition}</dd></div>
        <div><dt>How a case is matched</dt><dd>{list.matching}</dd></div>
        <div><dt>What this figure cannot show</dt><dd>{list.caveat}</dd></div>
        <div><dt>Source</dt><dd><Ext href={list.url}>{list.publisher}</Ext>, read on {formatDate(list.retrievedOn)}</dd></div>
      </dl>
      {list.steps.length > 0 ? <ShareRows caption={`Where the cases of ${list.name} drop out`} head="Step" rows={list.steps} counts="Cases" /> : null}
      {list.strata.map((stratum) => (
        <ShareRows key={stratum.dimension} caption={`${list.name}: share published, by ${stratum.dimension.toLowerCase()}`} head={stratum.dimension} rows={stratum.rows} />
      ))}
      {list.missed.length > 0 ? (
        <Method summary={`The ${formatNumber(list.missed.length)} listed cases that are not published here`}>
          <MissedTable missed={list.missed} name={list.name} />
        </Method>
      ) : <p className="quiet">Every listed case is published here.</p>}
    </section>
  );
}

function AuditRow({ audit }: { audit: AuditSummary }) {
  return (
    <tr>
      <th scope="row">{audit.annotator}{audit.role ? <span className="quiet">, {audit.role}</span> : null}</th>
      <td>{TASKS[audit.task].label}</td>
      <td>{formatDate(audit.finishedAt.slice(0, 10))}</td>
      <td className="num">{formatNumber(audit.judged)}{audit.population ? <span className="quiet"> of {formatNumber(audit.population)}</span> : null}</td>
      <td className="num">{audit.yes}</td>
      <td className="num">{audit.no}</td>
      <td className="num">{audit.unsure}</td>
      <td className="num">{formatPercent(audit.confirmed.share, 0)}</td>
      <td className="eval-interval-cell"><ShareMeter value={audit.confirmed} slim /><span>{intervalText(audit.confirmed)}</span></td>
      <td>{audit.seed ? <span className="hash">{audit.seed}</span> : 'Not recorded'}</td>
    </tr>
  );
}

function Audits({ data }: { data: EvaluationFile['audits'] }) {
  const names = new Map(data.audits.map((audit) => [audit.id, audit.annotator]));
  return (
    <>
      {data.audits.length === 0 ? (
        <GapNotice>
          <strong>No audit has been recorded yet.</strong> Nobody outside the project has checked a sample of the rules&rsquo; output by hand, so this site publishes no figure for how often a selected case or an assigned tag is right. The comparison with outside lists above measures what is missing. It does not measure what is wrongly included.
        </GapNotice>
      ) : (
        <TableScroll label="Recorded audits">
          <table className="table table-dense eval-shares">
            <thead>
              <tr>
                <th scope="col">Reader</th><th scope="col">Question</th><th scope="col">Date</th><th scope="col" className="num">Judged</th>
                <th scope="col" className="num">Yes</th><th scope="col" className="num">No</th><th scope="col" className="num">Cannot tell</th>
                <th scope="col" className="num">Confirmed</th><th scope="col">95% interval</th><th scope="col">Seed</th>
              </tr>
            </thead>
            <tbody>{data.audits.map((audit) => <AuditRow key={audit.id} audit={audit} />)}</tbody>
          </table>
        </TableScroll>
      )}
      {data.comparisons.length > 0 ? (
        <>
          <h3>Agreement between readers</h3>
          <TableScroll label="Agreement between two readers who judged the same items">
            <table className="table table-dense eval-shares">
              <thead><tr><th scope="col">Readers</th><th scope="col">Question</th><th scope="col" className="num">Same items</th><th scope="col" className="num">Answered alike</th><th scope="col" className="num">Cohen&rsquo;s kappa</th></tr></thead>
              <tbody>
                {data.comparisons.map((pair) => (
                  <tr key={`${pair.first}-${pair.second}`}>
                    <th scope="row">{names.get(pair.first) ?? pair.first} and {names.get(pair.second) ?? pair.second}</th>
                    <td>{TASKS[pair.task].label}</td>
                    <td className="num">{formatNumber(pair.shared)}</td>
                    <td className="num">{formatPercent(pair.agreed.share, 0)}</td>
                    <td className="num">{pair.kappa === null ? 'Not defined' : pair.kappa.toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableScroll>
        </>
      ) : null}
      <div className="eval-cta">
        <div>
          <h3>Check a sample yourself</h3>
          <p>The audit page draws a random sample of the cases a rule selected, or of the issue tags a rule assigned, shows each with the passage it rests on and a link to the source, and asks one question. Twenty items take about ten minutes. At the end it shows your figures and gives you a file with your answers.</p>
        </div>
        <p><A to={buildHash(['evaluation', 'audit'])} className="btn btn-primary">Start an audit</A></p>
      </div>
    </>
  );
}

function Body({ data }: { data: EvaluationFile }) {
  return (
    <>
      <Section
        title="Completeness: outside lists" id="completeness"
        note={`Each list was compiled by someone else, for another purpose and by another definition of an election case. The figures are measured again with every data release; these are of ${formatDateTime(data.generatedAt)}.`}
      >
        {data.references.length === 0
          ? <GapNotice><strong>No outside list has been compared with this release.</strong></GapNotice>
          : (
            <>
              <div className="eval-summary">
                {data.references.map((list) => (
                  <a key={list.id} className="eval-tile" href={buildHash(['evaluation'], { section: `list-${list.id}` })}>
                    <span className="eval-tile-number">{formatPercent(list.found.share, 0)}</span>
                    <ShareMeter value={list.found} />
                    <span className="eval-tile-count">{formatNumber(list.found.count)} of {formatNumber(list.found.of)}</span>
                    <span className="eval-tile-name">{list.publisher.split(',')[0]}</span>
                  </a>
                ))}
              </div>
              <p>
                The figures differ because the lists answer different questions. The courts&rsquo; own label for voting cases is a narrow category, and most of it is here. Researchers and trackers who read each lawsuit count many cases that a clerk filed under a general label, and the selection rule for district court dockets does not find those. The first figure says how much of the courts&rsquo; label is here. The others say how much of what researchers and trackers count as election litigation is here, and that is the broader question.
              </p>
              {data.references.map((list) => <Reference key={list.id} list={list} />)}
            </>
          )}
        <Method summary="How these figures are made, and their limits">
          <p>
            The lists are kept with the pipeline&rsquo;s code{REPO_URL ? <> (<Ext href={`${REPO_URL}/tree/main/pipeline/seeds/reference`}>pipeline/seeds/reference</Ext>)</> : null}. A listed case counts as published only when a published case has the same court, year and sequence number of the docket number, or the same docket id in the RECAP Archive. Titles are never compared at that point, because two cases against the same election board often differ in one name.
          </p>
          <p>
            The interval beside each share is the Wilson score interval at 95 percent. It describes sampling error only: how far the share could move if the listed cases were a random draw from the cases such a list would hold. It does not cover a case that is on nobody&rsquo;s list, an error in a list, or an error in looking a title up.
          </p>
          <p>
            State courts are measured by none of these figures. Their cases are published here only where CourtListener holds a decision, and no outside list has been matched to them yet. Legislation is not measured either: no outside list of election bills has been compared.
          </p>
        </Method>
      </Section>

      <Section
        title="Correctness: readers’ audits" id="audits"
        note="A comparison of lists cannot say whether a case that was selected, or a tag that was assigned, is right. Only a person who reads the record can."
      >
        <Audits data={data.audits} />
        <Method summary="How an audit is recorded and counted">
          <p>
            The sample is a simple random sample without replacement, drawn in the browser from the current release by a seed. The same seed on the same release draws the same items, so a second reader can judge exactly what the first judged. The share confirmed is the answers &ldquo;yes&rdquo; out of &ldquo;yes&rdquo; and &ldquo;no&rdquo;; &ldquo;cannot tell&rdquo; is shown beside it. Two audits of the same question that share at least {data.audits.minSharedItems} items are compared by the share of items answered alike and by Cohen&rsquo;s kappa, which discounts the agreement two readers would reach by chance.
          </p>
          <p>
            An audit file is added to the repository by a maintainer, under the name its reader gave, and is counted from the next data release. An audit covers only what a rule selected. It cannot find what a rule missed, and the reader knows that every item shown was selected, which can pull answers towards &ldquo;yes&rdquo;.
          </p>
        </Method>
      </Section>

      <Section title="What is checked on every release" id="checks">
        <p>
          These are tests the data must pass before it is published. They show that the site repeats its sources faithfully. They do not show that a rule&rsquo;s output is right, which is what the audits are for.
        </p>
        <ul className="plain-list spaced">
          <li><strong>Every record is validated twice</strong>, by the pipeline that builds it and again, by a second program in another language, before the site is built. A release that fails either check is not published.</li>
          <li><strong>Every quoted passage is found again in its document</strong> on every run that fetches the document. A link or a tag whose passage is no longer there is withdrawn and listed for review.</li>
          <li><strong>A record that shrinks is held back.</strong> A docket that suddenly has fewer entries, or a bill with fewer versions, keeps its last published state until a maintainer has looked.</li>
          <li><strong>A source that fails keeps its date.</strong> The last successful check of each source is shown under <A to={buildHash(['sources'])}>Data and methodology</A>, and a record that has not been refreshed for longer than its source allows is listed as stale.</li>
        </ul>
      </Section>
    </>
  );
}

export function EvaluationPage({ route }: { route: Route }) {
  const evaluation = useLoad('evaluation', loadEvaluation);
  const section = route.query.section;
  const ready = evaluation.status === 'ready';
  useEffect(() => {
    if (section && ready) document.getElementById(section)?.scrollIntoView({ block: 'start' });
  }, [section, ready]);
  return (
    <article className="view view-wide view-doc view-eval">
      <header className="view-head">
        <TypeMark type="data" label="Evaluation" />
        <h1 tabIndex={-1}>How complete, and how correct?</h1>
        <p className="lede">What {APP_NAME} holds, measured against lists that other people compiled, and what readers found when they checked its rules by hand.</p>
        <nav className="toc" aria-label="On this page">
          <A to={buildHash(['evaluation'], { section: 'completeness' })}>Completeness</A>
          <A to={buildHash(['evaluation'], { section: 'audits' })}>Readers&rsquo; audits</A>
          <A to={buildHash(['evaluation'], { section: 'checks' })}>Checks on every release</A>
          <A to={buildHash(['evaluation', 'audit'])}>Start an audit</A>
        </nav>
      </header>
      <Async of={evaluation} what="the evaluation">{(data) => <Body data={data} />}</Async>
    </article>
  );
}
