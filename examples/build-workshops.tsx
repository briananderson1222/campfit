/* eslint-disable @next/next/no-head-element -- This standalone HTML generator runs outside Next.js. */
// Build a standalone static site. All links work from a local folder.
import { mkdir, writeFile } from 'node:fs/promises';
import { renderToStaticMarkup } from 'react-dom/server';
import { site, browse } from './workshops';

const out = new URL('../artifacts/workshops/', import.meta.url);
await mkdir(out, { recursive: true });
for (const [i, area] of site.areas.entries()) {
  const { all, list } = browse(area.slug, {});
  const html = renderToStaticMarkup(<html lang="en">
    <head>
      <meta charSet="utf-8" />
      <meta name="viewport" content="width=device-width,initial-scale=1" />
      <meta name="robots" content="noindex" />
      <title>{area.name + ' · ' + site.brand}</title>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(list).replace(/</g, '\\u003c') }} />
      <style>{`
        body{background:#f9f6ef;color:#242017;margin:auto;max-width:52rem;padding:5vw;font:1rem/1.5 system-ui}
        header,nav{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:1rem}
        header{border-bottom:1px solid;padding-bottom:1rem}b{font-size:1.3rem}
        a{color:#89351a;padding:.6rem}a[aria-current]{background:#89351a;color:white}
        h1{font:normal clamp(2.8rem,7vw,5rem)/1 Georgia;margin:3rem 0 1rem}
        article{margin:1rem 0;border-left:.35rem solid #a44325;padding:1rem 1.5rem;background:white}
        h2,p{margin:.35rem 0}footer{margin-top:3rem;font-size:.85rem}
      `}</style>
    </head>
    <body>
      <header><b>{site.brand}</b><nav aria-label="Area">{site.areas.map(a =>
        <a key={a.slug} href={a.slug + '.html'} aria-current={a === area ? 'page' : undefined}>{a.name}</a>
      )}</nav></header>
      <main><h1>{site.region} {site.items}</h1><p>{site.countLabel(all.length)} in {area.name}</p>
        {all.map(w => <article id={w.slug} key={w.slug}>
          <p>{w.city} · {w.craft}</p><h2>{w.name}</h2><p>{w.level}</p>
        </article>)}
      </main>
      <footer>Fictional workshop listings for a directory demonstration.</footer>
    </body>
  </html>);
  await writeFile(new URL(area.slug + '.html', out), '<!doctype html>' + html);
  if (!i) await writeFile(new URL('index.html', out), '<!doctype html>' + html);
}
