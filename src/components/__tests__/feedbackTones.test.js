import { createAudioPlayer } from 'expo-audio';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { readFileSync } from 'fs';
import path from 'path';

import { fixtureActivities } from '../../test/fixtures/catalog/activities';
import ActivityRenderer from '../ActivityRenderer';

function readTone(name) {
  const file = readFileSync(path.join(process.cwd(), 'assets/audio/feedback', `${name}.wav`));
  const bytesPerSecond = file.readUInt32LE(28);
  const promised = file.readUInt32LE(40);
  const samples = new Int16Array(file.subarray(44).buffer.slice(file.byteOffset + 44, file.byteOffset + file.length));
  return {
    promised,
    held: file.length - 44,
    seconds: (file.length - 44) / bytesPerSecond,
    peak: Math.max(...samples.map(Math.abs)) / 32768
  };
}

describe('the right and wrong tones', () => {
  it.each(['correct', 'wrong'])('%s.wav holds all the sound its header promises, long and loud enough to hear', (name) => {
    const tone = readTone(name);
    expect(tone.held).toBe(tone.promised);
    expect(tone.seconds).toBeGreaterThanOrEqual(0.1);
    expect(tone.peak).toBeGreaterThan(0.15);
  });

  it.each([['correct', 'Bonjour!'], ['wrong', 'Merci']])('plays the %s tone for "%s"', (name, option) => {
    createAudioPlayer.mockClear();
    render(
      <ActivityRenderer
        language="cajun"
        activity={{ ...fixtureActivities.multipleChoice, answer: 'Bonjour!', options: ['Bonjour!', 'Merci'], audioKey: null }}
        onCorrect={jest.fn()}
        onWrong={jest.fn()}
      />
    );
    fireEvent.press(screen.getByText(option));
    fireEvent.press(screen.getByText('Check'));

    expect(createAudioPlayer.mock.calls).toEqual([[`${name} tone`]]);
    expect(createAudioPlayer.mock.results[0].value.playing).toBe(true);
  });
});
