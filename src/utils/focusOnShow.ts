import { AccessibilityInfo, type HostInstance } from 'react-native';

// A `ref` for the first words of something that appears, so that a screen reader starts there.
export function focusOnShow(shown: HostInstance | null) {
  // react-native-web has no such event.
  if (shown) AccessibilityInfo.sendAccessibilityEvent?.(shown, 'focus');
}
