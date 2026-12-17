import { expect, it } from 'vitest';
import { pageImageLink } from '@/lib/listing-images';

const page = 'https://camp.example/summer/';

it('takes the picture a page offers for sharing, as a secure link with its description', () => {
  expect(pageImageLink(`<meta property="og:image" content="/img/camp.jpg"><meta property="og:image:alt" content="  Kids  on a\nclimbing wall ">`, page))
    .toEqual({ url: 'https://camp.example/img/camp.jpg', alt: 'Kids on a climbing wall' });
  // A hosted site keeps its pictures on another host. The link is all that is kept.
  expect(pageImageLink('<meta name="twitter:image" content="https://cdn.sitehost.example/a/b.png?w=1200">', page))
    .toEqual({ url: 'https://cdn.sitehost.example/a/b.png?w=1200', alt: null });
  expect(pageImageLink('<meta property="og:image" content="http://camp.example/plain.jpg"><meta property="og:image:secure_url" content="https://camp.example/secure.jpg">', page)?.url)
    .toBe('https://camp.example/secure.jpg');
});

it('refuses anything that is not a plain secure picture link', () => {
  for (const content of ['', 'http://camp.example/plain.jpg', 'data:image/png;base64,AAAA', 'javascript:alert(1)', 'https://user:pw@camp.example/a.jpg',
    'https://camp.example/logo.svg', 'https://camp.example/' + 'a'.repeat(2000) + '.jpg', 'https://exa mple/a.jpg'])
    expect(pageImageLink(`<meta property="og:image" content="${content}">`, page), content.slice(0, 40)).toBeUndefined();
  expect(pageImageLink('<img src="/hero.jpg"><link rel="image_src" href="/x.jpg">', page)).toBeUndefined();
  // A refused first choice does not hide a usable second one.
  expect(pageImageLink('<meta property="og:image" content="https://camp.example/logo.svg"><meta name="twitter:image" content="https://camp.example/photo.webp">', page)?.url)
    .toBe('https://camp.example/photo.webp');
});
