/**
 * @jest-environment node
 */
const path = require('path');
const { getConfig } = require('expo/config');

describe('Expo app config', () => {
  const projectRoot = path.dirname(require.resolve('../../app.json'));
  const { exp } = getConfig(projectRoot, { skipSDKVersionRequirement: true });

  it('builds Android with the Google Play listing package name', () => {
    expect(exp.android.package).toBe('com.louisianalanguages.app');
  });

  // The Apple team has not turned on Declared Age Range for this app yet, and
  // a build that asks for it fails at signing. Put the entitlement back once
  // the capability is on (Identifiers on developer.apple.com).
  it('leaves the Declared Age Range entitlement out until Apple turns it on', () => {
    expect(exp.ios.entitlements?.['com.apple.developer.declared-age-range']).toBeUndefined();
  });
});
