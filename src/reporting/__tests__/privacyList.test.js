import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { LOG_CODES, LOG_LEVELS } from '../logCodes';
import { LANGUAGES, OUTCOMES, STORIES } from '../stories';

describe('the lists of what a count and a log line may say', () => {
  it('is the list in docs/privacy-and-data.md', () => {
    const page = readFileSync(join(__dirname, '..', '..', '..', 'docs', 'privacy-and-data.md'), 'utf8');
    const listed = (name) => page.match(new RegExp(`<!-- ${name}: ([a-z_, ]+) -->`))?.[1]?.split(', ');

    expect(listed('steps')).toEqual([...STORIES]);
    expect(listed('outcomes')).toEqual([...OUTCOMES]);
    expect(listed('languages')).toEqual([...LANGUAGES]);
    expect(listed('log codes')).toEqual([...LOG_CODES]);
    expect(listed('log levels')).toEqual([...LOG_LEVELS]);
  });
});
