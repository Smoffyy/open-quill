import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withoutScripts, hasScripts, usesChart, looksVisual, visualLabel, fade, visualTheme, firstFamily } from '../src/lib/visual.js';

test('scripts never reach the streamed markup, finished or not', () => {
  assert.equal(withoutScripts('<div>a</div><script>alert(1)</script><p>b</p>'), '<div>a</div><p>b</p>');
  assert.equal(withoutScripts('<div>a</div><script src="x.js"></script>'), '<div>a</div>');
  assert.equal(withoutScripts('<div>a</div><script>const x = 1;'), '<div>a</div>', 'a script still being written');
  assert.equal(withoutScripts('<div>a</div><script type="module"'), '<div>a</div>', 'an opening tag still being written');
  assert.equal(withoutScripts('<SCRIPT>x</SCRIPT ><b>c</b>'), '<b>c</b>');
  assert.equal(withoutScripts(''), '');
  assert.equal(withoutScripts(null), '');
});

test('hasScripts notices any script tag', () => {
  assert.equal(hasScripts('<svg></svg>'), false);
  assert.equal(hasScripts('<div></div><script>1</script>'), true);
});

test('usesChart loads Chart.js only for markup that needs it', () => {
  assert.equal(usesChart('<canvas id="c"></canvas><script>new Chart(c, {})</script>'), true);
  assert.equal(usesChart('<script>Chart.defaults.color = "red"</script>'), true);
  assert.equal(usesChart('<script src="https://cdn.jsdelivr.net/npm/chart.js"></script>'), true);
  assert.equal(usesChart('<h2>Chart of sales</h2><svg></svg>'), false, 'the word alone is not a chart');
});

test('looksVisual catches a visual mislabelled as html, and nothing a member asked to read as code', () => {
  assert.equal(looksVisual('<div style="color:var(--color-text-secondary)">Rate</div><input type="range">'), true, 'the theme tokens exist only for visuals');
  assert.equal(looksVisual('<svg viewBox="0 0 10 10"><g class="c-blue"><rect/></g></svg>'), true);
  assert.equal(looksVisual('<canvas id="c"></canvas><script>new Chart(document.getElementById("c"), {})</script>'), true, 'Chart.js with nothing loading it only runs in a visual');
  assert.equal(looksVisual('<!DOCTYPE html><html><body style="color:var(--color-text-primary)"></body></html>'), false, 'a whole page is code to save');
  assert.equal(looksVisual('<script src="chart.js"></script><canvas></canvas><script>new Chart(c, {})</script>'), false, 'code that loads its own Chart.js is a page');
  assert.equal(looksVisual('<form><input name="user"><button>Sign in</button></form>'), false);
  assert.equal(looksVisual('<div style="color: var(--brand-blue)">x</div>'), false, 'other variables are ordinary CSS');
  assert.equal(looksVisual(''), false);
});

test('visualLabel names the frame from the markup', () => {
  assert.equal(visualLabel('<svg aria-label="Water cycle"></svg>'), 'Water cycle');
  assert.equal(visualLabel('<h2 class="sr-only">Six <b>fan</b> curves</h2><div></div>'), 'Six fan curves');
  assert.equal(visualLabel('<div>no title</div>'), '');
});

test('fade turns a theme color into a translucent one', () => {
  assert.equal(fade('#f3f2ec', 0.65), 'rgba(243, 242, 236, 0.65)');
  assert.equal(fade('#fff', 0.5), 'rgba(255, 255, 255, 0.5)');
  assert.equal(fade('#ffffff80', 0.5), 'rgba(255, 255, 255, 0.251)');
  assert.equal(fade('rgb(18, 18, 18)', 0.4), 'rgba(18, 18, 18, 0.4)');
  assert.equal(fade('rgba(18, 18, 18, 0.5)', 0.5), 'rgba(18, 18, 18, 0.25)');
  assert.equal(fade('oklch(70% 0.1 200)', 0.3), 'color-mix(in srgb, oklch(70% 0.1 200) 30%, transparent)');
});

test('visualTheme maps the app palette onto the frame tokens', () => {
  const app = { '--text': '#f3f2ec', '--surface': '#30302e', '--surface-2': '#353532', '--bg': '#262624', '--accent': '#d97757', '--font-sans': "'Open Sans', sans-serif" };
  const dark = visualTheme((name) => app[name] || '', 'dark');
  assert.equal(dark.scheme, 'dark');
  assert.equal(dark.vars['--color-text-primary'], '#f3f2ec');
  assert.equal(dark.vars['--color-background-secondary'], '#353532');
  assert.equal(dark.vars['--color-border-tertiary'], 'rgba(243, 242, 236, 0.15)');
  assert.equal(dark.vars['--font-sans'], "'Open Sans', sans-serif");
  assert.equal(dark.vars['--chart-1'], '#338ced');
  const light = visualTheme(() => '', 'light');
  assert.equal(light.scheme, 'light');
  assert.equal(light.vars['--chart-1'], '#257de0');
  assert.equal(light.vars['--color-text-primary'], '#121212', 'a missing token falls back');
  assert.equal(visualTheme(() => '', 'sepia').scheme, 'dark');
});

test('firstFamily picks the font family to embed', () => {
  assert.equal(firstFamily("'Open Sans', system-ui, sans-serif"), 'Open Sans');
  assert.equal(firstFamily('"Literata Variable", serif'), 'Literata Variable');
  assert.equal(firstFamily(''), '');
});