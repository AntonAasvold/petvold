/**
 * Mermaid diagrams in the documentation, drawn in the browser as on GitHub.
 * Mermaid is loaded only when a page has a diagram. Its colours come from the
 * design tokens on the page (docs/teknik/designsystem.md): black and white,
 * lines rather than fills. A diagram that cannot be drawn stays as its code.
 */

/** The block marked's renderer gives a ```mermaid fence, with the source escaped. */
export function diagramBlock(source: string): string {
  const escaped = source.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return `<pre class="pv-diagram">${escaped}</pre>\n`;
}

/** Mermaid's theme variables from the tokens, read by name (e.g. ink) from the page. */
export function themeVariables(token: (name: string) => string): Record<string, string> {
  const ink = token('ink');
  const paper = token('paper');
  const muted = token('surface-muted');
  const control = token('line-control');
  return {
    background: paper,
    mainBkg: paper,
    primaryColor: paper,
    primaryTextColor: ink,
    primaryBorderColor: ink,
    secondaryColor: muted,
    secondaryTextColor: ink,
    secondaryBorderColor: ink,
    tertiaryColor: paper,
    tertiaryTextColor: ink,
    tertiaryBorderColor: control,
    nodeBorder: ink,
    lineColor: ink,
    textColor: ink,
    titleColor: ink,
    edgeLabelBackground: paper,
    clusterBkg: muted,
    clusterBorder: control,
    noteBkgColor: muted,
    noteTextColor: ink,
    noteBorderColor: control,
    fontFamily: token('font-sans'),
    fontSize: '14px',
  };
}

let drawn = 0;

/** Draws the diagram blocks under root that are not drawn yet. */
export async function drawDiagrams(root: ParentNode, host: Element): Promise<void> {
  const blocks = [...root.querySelectorAll<HTMLPreElement>('pre.pv-diagram:not([data-drawn])')];
  if (!blocks.length) return;
  const { default: mermaid } = await import('mermaid');
  const style = getComputedStyle(host);
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    theme: 'base',
    themeVariables: themeVariables((name) => style.getPropertyValue(`--${name}`).trim()),
    flowchart: { htmlLabels: false },
  });
  for (const pre of blocks) {
    pre.dataset.drawn = '';
    const source = pre.textContent ?? '';
    try {
      const { svg } = await mermaid.render(`pv-diagram-${++drawn}`, source);
      if (!pre.isConnected) continue;
      const figure = document.createElement('figure');
      figure.className = 'pv-diagram';
      figure.innerHTML = svg;
      pre.replaceWith(figure);
    } catch {
      // Not valid Mermaid: the code stays, as before diagrams were drawn.
      pre.classList.remove('pv-diagram');
    }
  }
}
