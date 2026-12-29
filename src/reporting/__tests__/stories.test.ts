import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import AsyncStorage from '@react-native-async-storage/async-storage';

import { countStory, setReportsChoice, startReporting, type ReportSender } from '../reporting';
import { listedCount, type StoryCount } from '../stories';

function sender() {
  const count = jest.fn<(count: StoryCount) => void>();
  const open: ReportSender = { close: jest.fn(async () => {}), count };
  return { open, count };
}

async function launch(stored: 'yes' | 'no' | null, open: ReportSender) {
  await AsyncStorage.clear();
  if (stored) await AsyncStorage.setItem('lf_reports_choice', stored);
  await startReporting(async () => open);
}

beforeEach(async () => {
  await AsyncStorage.clear();
  await startReporting();
});

describe('counts of a step', () => {
  it('sends a listed count after a yes', async () => {
    const { open, count } = sender();
    await launch('yes', open);

    expect(countStory({ story: 'answer_saved', outcome: 'worked', language: 'kreole' })).toBe(true);
    expect(countStory({ story: 'card_ids_moved', outcome: 'failed' })).toBe(true);

    expect(count.mock.calls).toEqual([
      [{ story: 'answer_saved', outcome: 'worked', language: 'kreole' }],
      [{ story: 'card_ids_moved', outcome: 'failed' }]
    ]);
  });

  it.each([['no answer', null], ['a no', 'no']] as const)('sends nothing after %s', async (_name, stored) => {
    const { open, count } = sender();
    await launch(stored, open);

    expect(countStory({ story: 'answer_saved', outcome: 'worked' })).toBe(false);

    expect(count).not.toHaveBeenCalled();
  });

  it('sends nothing more once the learner says no', async () => {
    const { open, count } = sender();
    await launch('yes', open);

    const no = setReportsChoice('no');
    expect(countStory({ story: 'answer_saved', outcome: 'worked' })).toBe(false);
    await no;

    expect(count).not.toHaveBeenCalled();
  });

  it.each([
    ['an unknown step', { story: 'lesson_unit_7', outcome: 'worked' }],
    ['an unknown outcome', { story: 'answer_saved', outcome: 'slow' }],
    ['an unknown Language', { story: 'answer_saved', outcome: 'worked', language: 'fr-FR' }],
    ['an extra word', { story: 'answer_saved', outcome: 'worked', answer: 'bonjour' }],
    ['an inherited name', { story: 'toString', outcome: 'worked' }],
    ['a number', { story: 1, outcome: 'worked' }]
  ])('drops a count with %s', async (_name, unlisted) => {
    const { open, count } = sender();
    await launch('yes', open);

    // @ts-expect-error the type already refuses these; the check must hold for untyped callers too
    expect(countStory(unlisted)).toBe(false);

    expect(listedCount(unlisted)).toBeNull();
    expect(count).not.toHaveBeenCalled();
  });

  it.each([
    ['a step that changes when read twice', () => {
      let reads = 0;
      return { get story() { return reads++ ? 'typed text' : 'answer_saved'; }, outcome: 'worked' };
    }],
    ['a Language that appears on the second read', () => {
      let reads = 0;
      return { story: 'answer_saved', outcome: 'worked', get language() { return reads++ ? 'typed text' : undefined; } };
    }],
    ['an inherited Language', () => Object.assign(Object.create({ language: 'typed text' }), { story: 'answer_saved', outcome: 'worked' })],
    ['a hidden Language', () => Object.defineProperty({ story: 'answer_saved', outcome: 'worked' }, 'language', { value: 'typed text' })]
  ])('never sends an unlisted word from %s', async (_name, make) => {
    const { open, count } = sender();
    await launch('yes', open);

    countStory(make() as never);

    for (const [sent] of count.mock.calls) {
      expect(Object.keys(sent).every((key) => ['story', 'outcome', 'language'].includes(key))).toBe(true);
      expect(JSON.stringify(sent)).not.toContain('typed text');
    }
  });

  it.each([
    ['null', () => null],
    ['an object that throws when its keys are read', () => new Proxy({}, { ownKeys() { throw new Error('trap'); } })],
    ['an object that throws when a word is read', () => ({ story: 'answer_saved', outcome: 'worked', get language(): string { throw new Error('trap'); } })]
  ])('does not throw into the screen for %s', async (_name, make) => {
    const { open, count } = sender();
    await launch('yes', open);

    expect(countStory(make() as never)).toBe(false);

    expect(count).not.toHaveBeenCalled();
  });

  it('passes on only the listed words', async () => {
    const { open, count } = sender();
    await launch('yes', open);
    const typed: StoryCount = { story: 'word_audio', outcome: 'refused', language: undefined };

    countStory(typed);

    expect(count).toHaveBeenCalledWith({ story: 'word_audio', outcome: 'refused' });
  });

  it('does not throw into the screen when the sender fails', async () => {
    const { open, count } = sender();
    count.mockImplementation(() => { throw new Error('sender'); });
    await launch('yes', open);

    expect(countStory({ story: 'daily_review', outcome: 'failed' })).toBe(false);
  });
});
