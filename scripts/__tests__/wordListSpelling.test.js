const { spawnSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const CONFIG = path.join(ROOT, 'scripts', 'word-list-spelling.yaml');
const CSPELL = path.join(ROOT, 'node_modules', 'cspell', 'bin.mjs');

// Only these columns are English. The others hold Kouri-Vini, French or notes that mix languages.
const ENGLISH_COLUMNS = ['english', 'english_alt_response'];

// Like Python's csv reader, a quote counts only at the start of a cell, so both checks read the same rows.
function parseCsv(csv) {
  const text = csv.replace(/^\uFEFF/, '');
  const rows = [[]];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char !== '"') cell += char;
      else if (text[i + 1] === '"') cell += text[++i];
      else quoted = false;
    } else if (char === '"' && cell === '') quoted = true;
    else if (char === ',' || char === '\n') {
      rows.at(-1).push(cell);
      cell = '';
      if (char === '\n') rows.push([]);
    } else if (char !== '\r') cell += char;
  }
  if (quoted) throw new Error('A quote (") at the start of a cell is never closed, so the rows after it cannot be read.');
  rows.at(-1).push(cell);
  const [header, ...body] = rows.filter((row) => row.some(Boolean));
  return body.map((row) => Object.fromEntries(header.map((name, i) => [name, row[i] ?? ''])));
}

function misspelled(fileName, csv) {
  const cells = parseCsv(csv).flatMap((row) =>
    ENGLISH_COLUMNS.map((column) => {
      if (row[column] === undefined) throw new Error(`${fileName} has no "${column}" column.`);
      return { id: row.id, column, text: row[column].replace(/\s+/g, ' ') };
    })
  );
  const run = spawnSync(
    process.execPath,
    [CSPELL, 'stdin', '--config', CONFIG, '--no-progress', '--no-summary', '--no-color', '--show-suggestions'],
    { cwd: ROOT, input: cells.map((cell) => cell.text).join('\n'), encoding: 'utf8' }
  );
  const lines = run.stdout.split('\n').filter(Boolean);
  // cspell exits with 1 when it finds a word. Anything else unexpected means that it checked nothing.
  if (run.error || ![0, 1].includes(run.status) || (run.status === 1 && lines.length === 0)) {
    throw new Error(`cspell did not run: ${run.error || run.stderr || run.stdout}`);
  }
  return lines.map((line) => {
    const [, number, word, , guesses] =
      line.match(/:(\d+):\d+ - .*?\((.+?)\)(.*?\[(.*)\])?/) || [];
    if (!number) throw new Error(`Could not read this line from cspell: ${line}`);
    const { id, column } = cells[number - 1];
    return (
      `${fileName} ${id}: "${word}" in "${column}" is not a known English word. ` +
      `Correct it${guesses ? ` (did you mean: ${guesses}?)` : ''}, then run python3 scripts/generate_lessons.py. ` +
      'If it is a name or place that is spelled right, add it to scripts/word-list-spelling.yaml.'
    );
  });
}

// cspell starts a new process, which can be slow in CI.
jest.setTimeout(60000);

describe('English spelling in the word lists', () => {
  it.each(['kreole.csv', 'cajun.csv'])('has no misspelled English in %s', (fileName) => {
    expect(misspelled(fileName, readFileSync(path.join(ROOT, fileName), 'utf8'))).toEqual([]);
  });

  it('finds a typo and a Kouri-Vini word in the English, and says which row to correct', () => {
    const csv = [
      'id,english,english_alt_response,variant_text',
      'u01_w0001,"good, well",make acquintance of,fé lakònésans',
      'u01_w0002,"say ""kouzinn""",,kouzinn',
      'u01_w0003,Mr. Boudreaux,,Msyé Boudreaux'
    ].join('\n');

    const found = misspelled('kreole.csv', csv);

    expect(found).toHaveLength(2);
    expect(found[0]).toMatch(/^kreole\.csv u01_w0001: "acquintance" in "english_alt_response".*acquaintance/);
    expect(found[1]).toMatch(/^kreole\.csv u01_w0002: "kouzinn" in "english" /);
  });

  it('still reads every row after a loose quote, and lists every copy of a typo', () => {
    const typos = Array.from({ length: 8 }, (_, i) => `u01_w000${i + 2},acquintance,,bon`);
    const csv = ['\uFEFFid,english,english_alt_response,extra_details', 'u01_w0001,tall,,5" tall', ...typos].join('\n');

    expect(misspelled('kreole.csv', csv).map((problem) => problem.split(':')[0])).toEqual(
      typos.map((row) => `kreole.csv ${row.split(',')[0]}`)
    );
    expect(() => misspelled('kreole.csv', 'id,english,english_alt_response\nu01_w0001,"hello,')).toThrow('never closed');
  });
});
