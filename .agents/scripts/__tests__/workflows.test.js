/**
 * @jest-environment node
 */
const fs = require('node:fs');
const path = require('node:path');

const DIR = path.resolve(__dirname, '../../../.github/workflows');

function problems(source) {
  const loose = source
    .split('\n')
    .map((line) => /^\s*(?:-\s+)?uses:\s*['"]?([^\s'"#]+)/.exec(line)?.[1])
    .filter((action) => action && !action.startsWith('./') && !/@[0-9a-f]{40}$/.test(action))
    .map((action) => `${action} is not pinned to a commit`);
  const permissions = /^permissions:(.*)$/m.exec(source);
  if (!permissions) return [...loose, 'no top-level permissions'];
  return /write-all/.test(permissions[1]) ? [...loose, 'write-all permissions'] : loose;
}

describe('GitHub workflows', () => {
  // A tag can be moved to other code; a commit can't. Without a permissions block, the token gets
  // whatever the repository's default is that day.
  it.each(fs.readdirSync(DIR).filter((name) => /\.ya?ml$/.test(name)))(
    '%s pins its actions and limits its token',
    (name) => {
      expect(problems(fs.readFileSync(path.join(DIR, name), 'utf8'))).toEqual([]);
    }
  );

  it('reports a tag, a branch and missing or unlimited permissions', () => {
    const jobs = [
      'jobs:',
      '  test:',
      '    permissions:',
      '      contents: read',
      '    steps:',
      '      - uses: actions/checkout@v4 # v4.2.2',
      '      - name: Set up',
      "        uses: 'actions/setup-node@main'",
      '      - uses: ./.github/actions/local',
      `      - uses: actions/cache@${'a'.repeat(40)} # v4`
    ];
    expect(problems(jobs.join('\n'))).toEqual([
      'actions/checkout@v4 is not pinned to a commit',
      'actions/setup-node@main is not pinned to a commit',
      'no top-level permissions'
    ]);
    expect(problems('permissions: write-all')).toEqual(['write-all permissions']);
  });
});
