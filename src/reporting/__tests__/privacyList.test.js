import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { LANGUAGES, OUTCOMES, STORIES } from '../stories';

describe('the list of what a count may say', () => {
  it('is the list in docs/privacy-and-data.md', () => {
    const page = readFileSync(join(__dirname, '..', '..', '..', 'docs', 'privacy-and-data.md'), 'utf8');
    const listed = (name) => page.match(new RegExp(`<!-- ${name}: ([a-z_, ]+) -->`))?.[1]?.split(', ');

    expect(listed('steps')).toEqual([...STORIES]);
    expect(listed('outcomes')).toEqual([...OUTCOMES]);
    expect(listed('languages')).toEqual([...LANGUAGES]);
  });
});
