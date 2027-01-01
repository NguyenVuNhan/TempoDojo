/// <reference types="node" />
import { readFileSync } from 'node:fs';

const css = () => readFileSync('src/songs/fill-screen.css', 'utf8');
/** What one @media block holds. */
const media = (query: string) => {
  const text = css();
  const from = text.indexOf(`@media ${query} {`);
  return from < 0 ? '' : text.slice(from, text.indexOf('\n}', from));
};

it.each([
  ['(max-height: 370px)', ":not([data-turned='true'])"],
  ['(max-width: 370px)', "[data-turned='true']"],
])('puts Loop beside All settings on a low stage (%s)', (query, turned) => {
  const block = media(query);
  expect(block).toContain(`[data-touch='youtube']${turned} .fill-left .fill-btn--toggle`);
  expect(block).toMatch(/position: absolute;[^}]*top: 0;[^}]*left: 56px;/s);
});
