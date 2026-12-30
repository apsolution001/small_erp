/** Every page of the website must be served by the web image and listed for search engines. */
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LEGAL_PAGES, PAGES } from './site';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const addresses = readdirSync(new URL('./pages/', import.meta.url))
  .map((file) => file.replace('.astro', ''))
  .filter((name) => name !== 'index')
  .sort();

describe('website pages', () => {
  it('are all linked in the footer', () => {
    expect([...PAGES, ...LEGAL_PAGES].map((page) => page.href.slice(1)).sort()).toEqual(addresses);
  });

  it('all have their address in the Nginx of the web image, or the app would answer there', () => {
    const served = /\(\?<site_page>([^)]+)\)/.exec(read('../../web/nginx/nginx.conf'))?.[1];
    expect(served?.split('|').sort()).toEqual(addresses);
  });

  it('are all in the sitemap', () => {
    const listed = [
      ...read('../public/sitemap.xml').matchAll(/<loc>https:\/\/sakh\.in\/([^<]+)<\/loc>/g),
    ];
    expect(listed.map((match) => match[1]).sort()).toEqual(addresses);
  });
});
