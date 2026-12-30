import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { Keyboard, KeyboardAvoidingView, PixelRatio, ScrollView, StyleSheet, TextInput } from 'react-native';

import type { AccountView } from '../../../account/accountMachine';
import { accentFor } from '../../../theme/languageAccent';
import { AccountModal } from '../AccountModal';

const signIn: AccountView = { kind: 'signIn', email: '', password: '', submit: { status: 'editing' } };
let shown: (() => void) | undefined;

beforeEach(() => {
  shown = undefined;
  jest.spyOn(Keyboard, 'addListener').mockImplementation((name, listener) => {
    if (name === 'keyboardDidShow') shown = listener as () => void;
    return { remove: () => { if (name === 'keyboardDidShow') shown = undefined; } } as ReturnType<typeof Keyboard.addListener>;
  });
});
afterEach(() => { jest.restoreAllMocks(); });

function open(onClose = () => {}) {
  render(<AccountModal visible view={signIn} dispatch={() => {}} accentColor={accentFor('cajun')} onClose={onClose} />);
}

describe('the Account window', () => {
  it('lets VoiceOver reach each part: nothing around it is one element', () => {
    open();
    expect(screen.getByTestId('account-backdrop').props.accessible).toBe(false);
    expect(within(screen.getByTestId('account-backdrop')).queryByTestId('account-modal')).toBeNull();
    for (let node = screen.getByTestId('account-email').parent; node; node = node.parent) {
      expect(node.props.accessible).not.toBe(true);
    }
  });

  it('fits the room that is left and scrolls inside it', () => {
    open();
    expect(StyleSheet.flatten(screen.getByTestId('account-modal').props.style).maxHeight).toBe('100%');
    const scroll = screen.getByTestId('account-scroll');
    expect(within(scroll).getByRole('button', { name: 'Sign in' })).toBeOnTheScreen();
    // Close stays in view above the part that scrolls.
    expect(within(scroll).queryByTestId('account-close')).toBeNull();
    expect(scroll.props.keyboardShouldPersistTaps).toBe('handled');
  });

  it('moves up for the keyboard, and lets a tap beside it through', () => {
    open();
    const room = screen.UNSAFE_getByType(KeyboardAvoidingView);
    expect(room.props).toMatchObject({ behavior: 'padding', pointerEvents: 'box-none' });
    expect(within(room).getByTestId('account-modal').props.accessibilityViewIsModal).toBe(true);
  });

  it('starts each step at its top', () => {
    open();
    const before = screen.UNSAFE_getByType(ScrollView).instance;
    screen.rerender(<AccountModal visible view={{ ...signIn, kind: 'forgot' } as AccountView} dispatch={() => {}} accentColor={accentFor('cajun')} onClose={() => {}} />);
    expect(screen.UNSAFE_getByType(ScrollView).instance).not.toBe(before);
  });

  it('keeps the header small at the largest type, so that the rest has room', () => {
    open();
    const header = within(screen.getByTestId('account-header'));
    for (const words of ['Sign in', 'Close']) expect(header.getByText(words).props.maxFontSizeMultiplier).toBe(1.6);
  });

  it('puts the keyboard away on the first tap beside it, and closes on the next', () => {
    const onClose = jest.fn();
    const visible = jest.spyOn(Keyboard, 'isVisible').mockReturnValue(true);
    const dismiss = jest.spyOn(Keyboard, 'dismiss').mockImplementation(() => {});
    open(onClose);
    fireEvent.press(screen.getByTestId('account-backdrop'));
    expect(dismiss).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
    visible.mockReturnValue(false);
    fireEvent.press(screen.getByTestId('account-backdrop'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('brings the field and its label above the keyboard, and stops listening when it goes', () => {
    open();
    const field = { measureLayout: jest.fn((_content: unknown, done: (x: number, y: number) => void) => done(0, 300)) };
    jest.spyOn(TextInput.State, 'currentlyFocusedInput').mockReturnValue(field as never);
    const { scrollTo } = screen.UNSAFE_getByType(ScrollView).instance as { scrollTo: jest.Mock };
    scrollTo.mockClear();
    const type = jest.spyOn(PixelRatio, 'getFontScale').mockReturnValue(1);
    act(() => { shown?.(); });
    expect(scrollTo).toHaveBeenCalledWith({ y: 268, animated: true });
    // The label grows with the phone's type size.
    type.mockReturnValue(3);
    act(() => { shown?.(); });
    expect(scrollTo).toHaveBeenLastCalledWith({ y: 220, animated: true });
    screen.unmount();
    expect(shown).toBeUndefined();
  });
});
