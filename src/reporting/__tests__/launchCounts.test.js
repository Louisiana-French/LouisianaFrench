import AsyncStorage from '@react-native-async-storage/async-storage';

// Each test gets its own launch: a fresh copy of the modules, with no answer read yet.
function launch() {
  let reporting;
  let storage;
  jest.isolateModules(() => {
    reporting = require('../reporting');
    storage = require('../../utils/storage');
  });
  const sender = { close: jest.fn(async () => {}), count: jest.fn() };
  return { reporting, storage, sender, start: () => reporting.startReporting(async () => sender) };
}

const counts = (sender) => sender.count.mock.calls.map(([count]) => `${count.story} ${count.outcome}`);

beforeEach(async () => {
  jest.restoreAllMocks();
  await AsyncStorage.clear();
});

describe('counts made at launch, before the stored answer is read', () => {
  it('reach the sender after a stored yes', async () => {
    await AsyncStorage.setItem('lf_reports_choice', 'yes');
    const { reporting, sender, start } = launch();

    expect(reporting.countStory({ story: 'open_home', outcome: 'worked' })).toBe(false);
    await start();

    expect(counts(sender)).toEqual(['open_home worked']);
  });

  it.each([null, 'no'])('are dropped when the stored answer is %s, also after a later yes', async (answer) => {
    if (answer) await AsyncStorage.setItem('lf_reports_choice', answer);
    const { reporting, sender, start } = launch();

    reporting.countStory({ story: 'open_home', outcome: 'worked' });
    await start();
    await reporting.setReportsChoice('yes');

    expect(sender.count).not.toHaveBeenCalled();
  });

  it('hold 20 at most, and nothing that is not on the list', async () => {
    await AsyncStorage.setItem('lf_reports_choice', 'yes');
    const { reporting, sender, start } = launch();

    reporting.countStory({ story: 'open_home', outcome: 'worked', answer: 'Merci' });
    for (let i = 0; i < 30; i += 1) reporting.countStory({ story: 'open_home', outcome: 'worked' });
    await start();

    expect(sender.count).toHaveBeenCalledTimes(20);
    sender.count.mock.calls.forEach(([count]) => expect(count).toEqual({ story: 'open_home', outcome: 'worked' }));
  });
});

describe('an answer given while the launch read is still running', () => {
  it('a yes sends nothing that was counted before it, and opens the sender', async () => {
    const { reporting, sender, start } = launch();

    reporting.countStory({ story: 'open_home', outcome: 'worked' });
    const yes = reporting.setReportsChoice('yes');
    await start();
    await yes;

    expect(sender.count).not.toHaveBeenCalled();
    expect(reporting.isReporting()).toBe(true);
  });

  it('a yes tapped after the read began is kept, and opens the sender', async () => {
    const { reporting, sender, start } = launch();

    reporting.countStory({ story: 'open_home', outcome: 'worked' });
    const started = start();
    await reporting.setReportsChoice('yes');
    await started;

    expect(sender.count).not.toHaveBeenCalled();
    expect(reporting.getReportsChoice()).toBe('yes');
    expect(reporting.isReporting()).toBe(true);
  });

  it('a no tapped after the read began wins over a stored yes: nothing is sent or opened', async () => {
    await AsyncStorage.setItem('lf_reports_choice', 'yes');
    const { reporting, sender, start } = launch();

    reporting.countStory({ story: 'open_home', outcome: 'worked' });
    const started = start();
    await reporting.setReportsChoice('no');
    await started;

    expect(sender.count).not.toHaveBeenCalled();
    expect(reporting.isReporting()).toBe(false);
    expect(await AsyncStorage.getItem('lf_reports_choice')).toBe('no');
  });
});

describe('launch steps counted by storage', () => {
  it('counts the Card id pass once as worked', async () => {
    await AsyncStorage.setItem('lf_reports_choice', 'yes');
    const { storage, sender, start } = launch();

    await storage.migrateLegacyCardIds();
    await storage.migrateLegacyCardIds();
    await start();

    expect(counts(sender)).toEqual(['card_ids_moved worked']);
  });

  it('counts a failed Card id pass once, then the pass that worked', async () => {
    await AsyncStorage.setItem('lf_reports_choice', 'yes');
    const { storage, sender, start } = launch();
    const getItem = jest.spyOn(AsyncStorage, 'getItem');
    getItem.mockRejectedValueOnce(new Error('disk'));
    await expect(storage.migrateLegacyCardIds()).rejects.toThrow('disk');
    getItem.mockRejectedValueOnce(new Error('disk'));
    await expect(storage.migrateLegacyCardIds()).rejects.toThrow('disk');

    await storage.migrateLegacyCardIds();
    await start();

    expect(counts(sender)).toEqual(['card_ids_moved failed', 'card_ids_moved worked']);
  });

  it('counts readable progress once and each unreadable key once, without the key', async () => {
    await AsyncStorage.setItem('lf_reports_choice', 'yes');
    await AsyncStorage.setItem('lf_word_progress', '{"cajun":{}}');
    await AsyncStorage.setItem('lf_lesson_progress', '{broken');
    const { storage, sender, start } = launch();
    await start();

    await storage.getWordProgress('cajun');
    await storage.getWordProgress('cajun');
    await storage.getLessonProgress('cajun');
    await storage.getLessonProgress('cajun');

    expect(sender.count.mock.calls).toEqual([
      [{ story: 'progress_read', outcome: 'worked' }],
      [{ story: 'progress_read', outcome: 'failed' }]
    ]);
  });
});
