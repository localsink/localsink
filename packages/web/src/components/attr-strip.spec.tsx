import { expect, test } from 'vitest';
import { render } from 'vitest-browser-react';

import { AttrStrip } from './attr-strip.tsx';

test('renders the message and caps overflow with a +N counter', async () => {
  const attributes = { a: 1, b: 2, c: 3, d: 4, e: 5 };
  const { getByText } = await render(
    <AttrStrip message="request handled" attributes={attributes} />,
  );

  await expect.element(getByText('request handled')).toBeInTheDocument();
  // MAX_CHIPS = 3 are shown, so two are hidden behind the counter.
  await expect.element(getByText('+2')).toBeInTheDocument();
});

test('hidden attributes are never serialized for a preview', async () => {
  const hidden = {
    toJSON() {
      throw new Error('hidden attribute was serialized');
    },
  };
  const attributes = { a: 1, b: 2, c: 3, d: hidden };
  const screen = await render(
    <AttrStrip message="test" attributes={attributes} />,
  );
  await expect.element(screen.getByText('+1')).toBeInTheDocument();
});
