import assert from 'node:assert/strict';
import test from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { fishDatabase } from '../data/fish';
import { ManualFishComparison } from './ManualFishComparison';

test('equal match counts share the top result even when distances differ', () => {
  const html = renderToStaticMarkup(<ManualFishComparison lang="en" fish={fishDatabase} values={{ ph: 8.6, temperature: 28 }} />);
  assert.match(html, /Tied for top match: Bangus \(Milkfish\), Tilapia/);
  assert.equal((html.match(/value="50"/g) ?? []).length, 2);
  assert.match(html, /Mamali.*Not scored/);
});

test('only valid pH and temperature enter the denominator; absent values are not failures', () => {
  const html = renderToStaticMarkup(<ManualFishComparison lang="en" fish={fishDatabase}
    values={{ ph: 7.5, temperature: NaN, dissolvedOxygen: 0, turbidity: 250 }} />);
  assert.equal((html.match(/value="100"/g) ?? []).length, 2);
  assert.match(html, /1 of 1 measurements in range/);
  assert.doesNotMatch(html, /Dissolved Oxygen|Turbidity|No stocking recommendation/);
});

test('a full match ranks above a one-of-two match', () => {
  const html = renderToStaticMarkup(<ManualFishComparison lang="en" fish={fishDatabase} values={{ ph: 7.5, temperature: 25 }} />);
  assert.match(html, /Tilapia.*value="100".*Bangus \(Milkfish\).*value="50"/);
  assert.doesNotMatch(html, /Tied for top match/);
});

test('expanded range details render a dash in English and Filipino', () => {
  const values = { ph: 8, temperature: 30 };
  for (const [lang, label] of [['en', 'Within range'], ['tl', 'Pasok sa saklaw']] as const) {
    const html = renderToStaticMarkup(<ManualFishComparison lang={lang} fish={fishDatabase} values={values} />);
    assert.ok(html.includes(`${label} (7\u20138.5)`));
    assert.ok(html.includes(`${label} (26\u201332 \u00b0C)`));
    assert.ok(!html.includes('\\u2013'));
  }
});

test('a confirmed Critical manual reading suppresses the stocking comparison', () => {
  const html = renderToStaticMarkup(<ManualFishComparison lang="en" fish={fishDatabase} values={{ ph: 5, temperature: 28 }} />);
  assert.match(html, /No stocking recommendation.*A manual reading is Critical/);
  assert.doesNotMatch(html, /<progress|Tied for top match/);
});
