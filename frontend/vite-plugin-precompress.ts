import { createReadStream, existsSync, statSync } from 'node:fs';
import { readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { brotliCompress, constants as zlibConstants, gzip } from 'node:zlib';
import { promisify } from 'node:util';
import type { Plugin } from 'vite';

const gzipAsync = promisify(gzip);
const brotliAsync = promisify(brotliCompress);

const COMPRESSIBLE = new Set([
  '.js',
  '.mjs',
  '.css',
  '.html',
  '.svg',
  '.json',
  '.txt',
  '.xml',
  '.webmanifest',
]);
const MIN_BYTES = 1024;

const MIME: Record<string, string> = {
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.html': 'text/html',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.txt': 'text/plain',
  '.xml': 'application/xml',
  '.webmanifest': 'application/manifest+json',
};

async function* walk(dir: string): AsyncGenerator<string> {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(full);
    else yield full;
  }
}

/**
 * Pre-generate gzip and brotli siblings for compressible build outputs, and
 * teach `vite preview` to serve them with correct Content-Encoding headers.
 * Serving compressed text is the single biggest lever for first-load time on
 * a large SPA bundle; doing it at build time costs nothing at runtime.
 */
export default function precompress(): Plugin {
  let outDir = 'dist';
  return {
    name: 'precompress-static-assets',
    apply: (_config, env) => env.command === 'build' || env.isPreview === true,
    configResolved(config) {
      outDir = join(config.root, config.build.outDir);
    },
    async closeBundle() {
      // Inline the entry stylesheet into the document: one fewer
      // render-blocking request, and @font-face fetches start at HTML parse.
      const indexPath = join(outDir, 'index.html');
      if (existsSync(indexPath)) {
        let html = await readFile(indexPath, 'utf8');
        const linkRe =
          /<link[^>]+rel="stylesheet"[^>]+href="\/(assets\/[^"]+\.css)"[^>]*>/g;
        const matches = [...html.matchAll(linkRe)];
        for (const match of matches) {
          const css = await readFile(join(outDir, match[1]), 'utf8');
          html = html.replace(match[0], `<style>${css}</style>`);
        }
        if (matches.length > 0) await writeFile(indexPath, html);
      }

      const jobs: Promise<void>[] = [];
      for await (const file of walk(outDir)) {
        const ext = extname(file);
        if (!COMPRESSIBLE.has(ext)) continue;
        const info = await stat(file);
        if (info.size < MIN_BYTES) continue;
        jobs.push(
          (async () => {
            const source = await readFile(file);
            const [gz, br] = await Promise.all([
              gzipAsync(source, { level: 9 }),
              brotliAsync(source, {
                params: {
                  [zlibConstants.BROTLI_PARAM_QUALITY]: 11,
                  [zlibConstants.BROTLI_PARAM_SIZE_HINT]: source.length,
                },
              }),
            ]);
            await Promise.all([
              writeFile(`${file}.gz`, gz),
              writeFile(`${file}.br`, br),
            ]);
          })(),
        );
      }
      await Promise.all(jobs);
    },
    configurePreviewServer(server) {
      server.middlewares.use((req, res, next) => {
        const accept = String(req.headers['accept-encoding'] ?? '');
        const urlPath = (req.url ?? '/').split('?')[0];
        const relPath = urlPath === '/' ? '/index.html' : urlPath;
        const ext = extname(relPath);
        if (!COMPRESSIBLE.has(ext)) return next();
        const filePath = join(outDir, relPath);
        const candidates: Array<[string, string]> = [];
        if (/\bbr\b/.test(accept)) candidates.push(['br', `${filePath}.br`]);
        if (/\bgzip\b/.test(accept)) candidates.push(['gzip', `${filePath}.gz`]);
        for (const [encoding, sibling] of candidates) {
          if (!existsSync(sibling)) continue;
          const info = statSync(sibling);
          // Weak validator (mtime+size), mirroring what the static file
          // server would send, so warm visits keep revalidating to 304s.
          const etag = `W/"${info.size}-${Math.round(info.mtimeMs)}"`;
          res.setHeader('Vary', 'Accept-Encoding');
          // Content-hashed assets never change under the same URL, so repeat
          // visits can skip revalidation entirely. The document gets a short
          // freshness window instead: fast repeats, quick deploy pickup.
          const cacheControl = relPath.startsWith('/assets/')
            ? 'public, max-age=31536000, immutable'
            : ext === '.html'
              ? 'max-age=60'
              : 'no-cache';
          res.setHeader('Cache-Control', cacheControl);
          res.setHeader('ETag', etag);
          res.setHeader('Last-Modified', info.mtime.toUTCString());
          if (req.headers['if-none-match'] === etag) {
            res.statusCode = 304;
            res.end();
            return;
          }
          res.setHeader('Content-Type', MIME[ext] ?? 'application/octet-stream');
          res.setHeader('Content-Encoding', encoding);
          res.setHeader('Content-Length', info.size);
          createReadStream(sibling).pipe(res);
          return;
        }
        next();
      });
    },
  };
}
