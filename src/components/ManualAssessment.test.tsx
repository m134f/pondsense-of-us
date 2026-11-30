import assert from 'node:assert/strict';
import test from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { ManualAssessment, ManualRecommendedActions } from './ManualAssessment';

test('pH 9 and 35 °C are both Warning and make up the two manual readings', () => {
  const html = renderToStaticMarkup(<ManualAssessment values={{ ph: 9, temperature: 35 }} lang="en" />);
  assert.match(html, /Preliminary Assessment.*Warning.*2 of 2 measured/);
  assert.match(html, /Missing: 0/);
  assert.doesNotMatch(html, /Dissolved Oxygen|Turbidity/);
  assert.match(html, /DO and turbidity were not measured/);
  assert.match(html, /do not confirm overall water safety/);
  assert.doesNotMatch(html, /Check First/);
  const actions = renderToStaticMarkup(<ManualRecommendedActions values={{ ph: 9, temperature: 35 }} lang="en" />);
  assert.equal((actions.match(/role="tab"/g) ?? []).length, 2);
  assert.match(actions, /aria-selected="true"[^>]*aria-label="pH, Warning"/);
  assert.match(actions, /aria-selected="false"[^>]*aria-label="Water Temperature, Warning"/);
  assert.match(actions, /Why does this matter/);
  assert.match(actions, /href="https:\/\/www\.fao\.org\//);
});

test('measured pH zero remains valid and the critical advice is translated', () => {
  const values = { ph: 0, temperature: 35 };
  const html = renderToStaticMarkup(<ManualAssessment values={values} lang="tl" />);
  assert.match(html, /Paunang Pagtatasa.*Kritikal.*2 sa 2 nasukat/);
  const actions = renderToStaticMarkup(<ManualRecommendedActions values={values} lang="tl" />);
  assert.equal((actions.match(/<article /g) ?? []).length, 1);
  assert.match(actions, /aria-selected="true"[^>]*aria-label="pH, Kritikal"/);
  assert.match(actions, /class="manual-guidance-value">0</);
  assert.match(actions, /Bakit mahalaga ito/);
  assert.doesNotMatch(actions, /Kalagayan sa Monitoring/);
});

test('DO and turbidity cannot affect the manual summary or trigger manual actions', () => {
  const values = { ph: 7, dissolvedOxygen: 2, turbidity: 210 };
  const html = renderToStaticMarkup(<ManualAssessment values={values} lang="en" />);
  assert.match(html, /Measured values in range.*1 of 2 measured.*Missing: 1/);
  assert.doesNotMatch(html, /Dissolved Oxygen|Turbidity|Critical/);
  assert.equal(renderToStaticMarkup(<ManualRecommendedActions values={values} lang="en" />), '');
});
