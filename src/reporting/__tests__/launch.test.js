import AsyncStorage from '@react-native-async-storage/async-storage';

// Each test is its own launch, with a stored yes and a sender that is already open.
async function launch() {
  let reporting;
  let steps;
  jest.isolateModules(() => {
    reporting = require('../reporting');
    steps = require('../launch');
  });
  const sender = { close: jest.fn(async () => {}), count: jest.fn() };
  await AsyncStorage.setItem('lf_reports_choice', 'yes');
  await reporting.startReporting(async () => sender);
  return { ...steps, sender };
}

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

describe('the step "open the app and reach Home"', () => {
  it('counts worked once, with the Language, when Home loads in time', async () => {
    const { launchBegan, launchReached, sender } = await launch();

    launchBegan();
    jest.advanceTimersByTime(3000);
    launchReached('kreole');
    launchReached('cajun');
    jest.advanceTimersByTime(20000);

    expect(sender.count.mock.calls).toEqual([[{ story: 'open_home', outcome: 'worked', language: 'kreole' }]]);
  });

  it('counts worked with no Language when the Language choice is shown', async () => {
    const { launchBegan, launchReached, sender } = await launch();

    launchBegan();
    launchReached();

    expect(sender.count.mock.calls).toEqual([[{ story: 'open_home', outcome: 'worked' }]]);
  });

  it('counts failed once after 10 seconds with nothing shown, and not worked later', async () => {
    const { launchBegan, launchReached, sender } = await launch();

    launchBegan();
    launchBegan();
    jest.advanceTimersByTime(9999);
    expect(sender.count).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1);
    launchReached('cajun');

    expect(sender.count.mock.calls).toEqual([[{ story: 'open_home', outcome: 'failed' }]]);
  });
});
