import type { Mermaid, RenderResult } from 'mermaid';

export type MermaidSecurityLevel = 'strict' | 'sandbox';

type MermaidRenderOptions = {
  id: string;
  code: string;
  isDarkTheme: boolean;
  securityLevel: MermaidSecurityLevel;
};

// The diagram library is heavy and only needed once a diagram actually
// renders, so it loads on demand instead of riding in the boot bundle.
let mermaidLoader: Promise<Mermaid> | null = null;

function loadMermaid(): Promise<Mermaid> {
  if (!mermaidLoader) {
    mermaidLoader = import('mermaid').then((mod) => mod.default);
  }
  return mermaidLoader;
}

// Mermaid's own render queue does not snapshot its process-global config.
// Keep initialization and its matching render in one application-level task.
let renderQueue: Promise<void> = Promise.resolve();

/** Configure Mermaid immediately before one queued render. */
export async function initializeSecureMermaid(
  isDarkTheme: boolean,
  securityLevel: MermaidSecurityLevel = 'strict',
): Promise<void> {
  const mermaid = await loadMermaid();
  mermaid.initialize({
    startOnLoad: false,
    theme: isDarkTheme ? 'dark' : 'default',
    securityLevel,
    suppressErrorRendering: true,
  });
}

/** Render untrusted Mermaid source with configuration isolated from other views. */
export function renderMermaidDiagram({
  id,
  code,
  isDarkTheme,
  securityLevel,
}: MermaidRenderOptions): Promise<RenderResult> {
  const render = async () => {
    await initializeSecureMermaid(isDarkTheme, securityLevel);
    const mermaid = await loadMermaid();
    return mermaid.render(id, code);
  };
  const result = renderQueue.then(render, render);
  renderQueue = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}
