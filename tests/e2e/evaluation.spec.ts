/**
 * The evaluation: what the release holds of the cases on outside lists, and a reader's audit of a random sample from
 * the first item to the exported file. Runs against the published data, like every browser test.
 */
import { readFileSync } from 'node:fs';
import { axeViolations, expect, heading, open, test } from './fixtures';

test.describe('Evaluation', () => {
  test('every outside list gives a count out of a total, an interval, and the cases it did not find', async ({ page }) => {
    await open(page, '#/evaluation');
    await expect(heading(page)).toHaveText('How complete, and how correct?');
    const fjc = page.locator('#list-fjc-idb');
    await expect(fjc.getByRole('heading', { level: 3 })).toHaveText('Federal Judicial Center, Integrated Database');
    await expect(fjc.locator('.eval-count')).toContainText(/\d+ of \d+ listed cases are published here\. 95% interval: [\d.]+% to [\d.]+%\./);
    // The figure can be worked out again from the page: the cases found and the cases listed as not found add up.
    const [found, listed] = (await fjc.locator('.eval-count strong').innerText()).split(' of ').map((text) => Number(text.replace(/,/g, '')));
    const missed = fjc.locator('details.method', { hasText: 'listed cases that are not published here' });
    await expect(missed.locator('summary')).toHaveText(`The ${listed! - found!} listed cases that are not published here`);
    await missed.locator('summary').click();
    await expect(missed.locator('tbody tr')).toHaveCount(listed! - found!);
    await expect(fjc.getByRole('link', { name: /Federal Judicial Center/ })).toHaveAttribute('href', 'https://www.fjc.gov/research/idb');

    const survey = page.locator('#list-sdri-2024');
    await expect(survey.getByRole('row', { name: /Located as a district court docket in the RECAP Archive/ })).toBeVisible();
    // A case the archive holds under another label is named with that label and a link to its docket there.
    await survey.locator('details.method summary').click();
    await expect(survey.getByText(/under another nature of suit \(440 Civil Rights: Other\)/)).toBeVisible();
    await expect(survey.getByRole('link', { name: /^RECAP docket \d+/ }).first()).toHaveAttribute('href', /^https:\/\/www\.courtlistener\.com\/docket\/\d+\/$/);
  });

  test('the summary figures lead to their lists, and the page says what no figure measures', async ({ page }) => {
    await open(page, '#/evaluation');
    await page.locator('.eval-tile').first().click();
    await expect(page).toHaveURL(/#\/evaluation\?section=list-fjc-idb$/);
    await expect(page.locator('#list-fjc-idb')).toBeInViewport();
    await page.getByText('How these figures are made, and their limits').click();
    await expect(page.getByText('State courts are measured by none of these figures.')).toBeVisible();
  });

  test('it is reached from the top bar', async ({ page }) => {
    await open(page, '#/sources');
    await page.getByRole('navigation', { name: 'About this site' }).getByRole('link', { name: 'Evaluation' }).click();
    await expect(heading(page)).toHaveText('How complete, and how correct?');
    await expect(page).toHaveTitle(/Evaluation/);
  });
});

test.describe('Audit', () => {
  test('a reader judges a sample, sees the figures and downloads the answers', async ({ page }) => {
    await open(page, '#/evaluation/audit?task=tags&seed=E2E');
    await expect(heading(page)).toHaveText('Check a sample yourself');
    await expect(page.getByText(/^20 of [\d,]+ assigned tags will be drawn\.$/)).toBeVisible();
    await page.getByRole('button', { name: 'Start' }).click();

    const card = page.locator('.audit-card');
    await expect(card.locator('.audit-progress')).toHaveText('Item 1 of 20');
    // Focus moves to each new item, and every item shows the words the rule matched and a link to the source.
    await expect(card.locator('.audit-title')).toBeFocused();
    await expect(card.locator('.audit-tag strong')).not.toBeEmpty();
    await expect(card.locator('.audit-evidence figcaption').first()).toContainText('Words the rule matched');
    await expect(card.getByRole('link', { name: /Open at the source/ })).toHaveAttribute('href', /^https:\/\//);
    expect(await axeViolations(page)).toEqual([]);
    const first = await card.locator('.audit-title').innerText();

    await card.getByRole('button', { name: 'No', exact: true }).click();
    await expect(card.locator('.audit-progress')).toHaveText('Item 2 of 20');
    // Going back shows the answer given, and it can be changed.
    await card.getByRole('button', { name: 'Back to the item before' }).click();
    await expect(card.locator('.audit-title')).toHaveText(first);
    await expect(card.getByRole('button', { name: 'No', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await card.getByRole('button', { name: 'Cannot tell from the record' }).click();

    // A reload continues the audit: the answers are kept in this browser.
    await page.reload();
    await expect(card.locator('.audit-progress')).toHaveText('Item 2 of 20');
    for (let item = 2; item <= 20; item += 1) {
      await expect(card.locator('.audit-progress')).toHaveText(`Item ${item} of 20`);
      await card.getByRole('button', { name: item === 2 ? 'No' : 'Yes', exact: true }).click();
    }

    await expect(page.getByRole('heading', { name: 'Your audit' })).toBeFocused();
    await expect(page.locator('.eval-count')).toContainText('You confirmed 18 of 19 assigned tags you could decide. 95% interval: 75.4% to 99.1%. For 1 more you could not tell from the record.');
    await expect(page.getByRole('region', { name: 'What you did not confirm' }).locator('tbody tr')).toHaveCount(2);
    expect(await axeViolations(page)).toEqual([]);

    await page.getByLabel('Name, as it should be published').fill('Browser Test');
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download the audit file' }).click();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(/^audit-tags-\d{4}-\d{2}-\d{2}-browser-test-seed-E2E\.json$/);
    const audit = JSON.parse(readFileSync((await file.path())!, 'utf8'));
    expect(audit).toMatchObject({ schema: 'dhq-audit-1', task: 'tags', seed: 'E2E', sampleSize: 20, annotator: { name: 'Browser Test', role: '' } });
    expect(audit.items).toHaveLength(20);
    expect(audit.items.map((item: { answer: string }) => item.answer).slice(0, 3)).toEqual(['unsure', 'no', 'yes']);
    expect(Object.keys(audit).sort()).toEqual(['annotator', 'finishedAt', 'items', 'population', 'release', 'releaseGeneratedAt', 'sampleSize', 'schema', 'seed', 'startedAt', 'task']);

    // Starting over forgets the answers.
    await page.getByRole('button', { name: 'Start another audit' }).click();
    await expect(page.getByRole('button', { name: 'Start' })).toBeVisible();
    await page.reload();
    await expect(page.getByRole('button', { name: 'Start' })).toBeVisible();
  });

  test('the same seed draws the same items, and another seed draws others', async ({ page }) => {
    const firstItem = async (seed: string) => {
      await open(page, `#/evaluation/audit?task=selection&seed=${seed}`);
      await page.getByRole('button', { name: 'Start' }).click();
      const title = await page.locator('.audit-title').innerText();
      const context = await page.locator('.audit-card > .quiet').first().innerText();
      await page.getByRole('button', { name: 'Discard and start over' }).click();
      return `${title} | ${context}`;
    };
    const a = await firstItem('A');
    const b = await firstItem('B');
    expect(await firstItem('A')).toBe(a);
    expect(b).not.toBe(a);
    // The Supreme Court dockets are listed by hand and are never part of this sample.
    await expect(page.getByText('The Supreme Court dockets are left out')).toBeVisible();
  });
});
