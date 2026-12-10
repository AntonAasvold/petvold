import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diagramBlock, themeVariables } from '../src/diagrams.ts';

test('a Mermaid fence becomes a block with its source escaped, so nothing in it is HTML', () => {
  assert.equal(diagramBlock('A[<b>x</b>] --> B & C'), '<pre class="pv-diagram">A[&lt;b&gt;x&lt;/b&gt;] --&gt; B &amp; C</pre>\n');
});

test('the diagram colours are the design tokens: ink on paper, quiet fills, no colour of its own', () => {
  const tokens: Record<string, string> = { ink: '#000000', paper: '#ffffff', 'surface-muted': '#f2f2f2', 'line-control': '#8a8a8a', 'font-sans': 'Inter' };
  const v = themeVariables((name) => tokens[name] ?? 'missing');
  assert.equal(v.primaryColor, '#ffffff');
  assert.equal(v.primaryBorderColor, '#000000');
  assert.equal(v.lineColor, '#000000');
  assert.equal(v.clusterBkg, '#f2f2f2');
  assert.equal(v.fontFamily, 'Inter');
  const colours = Object.entries(v).filter(([k]) => k !== 'fontFamily' && k !== 'fontSize').map(([, c]) => c);
  assert.deepEqual([...new Set(colours)].sort(), ['#000000', '#8a8a8a', '#f2f2f2', '#ffffff']);
});
