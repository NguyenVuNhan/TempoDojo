/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { cleanup, render } from '@testing-library/react';
import { FillBar } from './FillBar';

afterEach(cleanup);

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

it.each(['ours', 'sheet', 'youtube'] as const)('has edges for a mouse only with YouTube’s button (%s)', (touch) => {
  render(
    <FillBar touch={touch} playing={false} onToggle={vi.fn()} loopOn={false} onLoop={vi.fn()} onExit={vi.fn()} onSettings={vi.fn()} />,
  );
  expect(document.querySelectorAll('.fill-edge')).toHaveLength(touch === 'youtube' ? 2 : 0);
});

it('lets the edges take only a mouse, narrow and clear of YouTube’s rows', () => {
  expect(css()).toMatch(/\.fill-edge \{[^}]*display: none;/s);
  const mouse = media('(hover: hover) and (pointer: fine)');
  expect(mouse).toMatch(/\.fill-edge \{[^}]*display: block;/s);
  const rule = css().slice(css().indexOf('.fill-edge {'));
  expect(rule.slice(0, rule.indexOf('}'))).toMatch(/top: 20%;\s*bottom: 20%;\s*width: 16px;/);
});
