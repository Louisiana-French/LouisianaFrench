/**
 * @jest-environment node
 */
// Jest here cannot load .mjs, so the helpers run in a child Node process.
const { spawnSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');

const MODULE = pathToFileURL(require.resolve('../ui-nodes.mjs')).href;
const APP = { appId: 'com.louisianalanguages.app', appLabel: 'Louisiana Languages' };

function run(expression) {
  const code = `const m = await import(${JSON.stringify(MODULE)});
process.stdout.write(JSON.stringify(${expression}));`;
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8' });
  if (result.status !== 0) throw new Error(result.stderr);
  return JSON.parse(result.stdout);
}

// A uiautomator dump of Android's "isn't responding" dialog, as API 35 lays it out.
const anrXml = (title, waitBounds = '[150,1290][930,1430]') => `<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>
<hierarchy rotation="0">
  <node index="0" text="" resource-id="" class="android.widget.FrameLayout" package="android" content-desc="" clickable="false" bounds="[105,950][975,1600]">
    <node index="0" text="${title}" resource-id="android:id/alertTitle" class="android.widget.TextView" package="android" content-desc="" clickable="false" bounds="[150,1000][930,1100]" />
    <node index="1" text="Close app" resource-id="android:id/aerr_close" class="android.widget.Button" package="android" content-desc="" clickable="true" bounds="[150,1150][930,1290]" />
    <node index="2" text="Wait" resource-id="android:id/aerr_wait" class="android.widget.Button" package="android" content-desc="" clickable="true" bounds="${waitBounds}" />
  </node>
</hierarchy>`;

const appXml = `<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>
<hierarchy rotation="0">
  <node index="0" text="" resource-id="language-select-scroll" class="android.widget.ScrollView" package="com.louisianalanguages.app" content-desc="" clickable="false" bounds="[0,0][1080,2400]" />
</hierarchy>`;

const owner = (xml, anrProcess = null) =>
  run(`(() => {
    const d = m.anrDialog(m.parseNodes(${JSON.stringify(xml)}));
    return d && { title: d.title, owner: m.anrOwner({ title: d.title, anrProcess: ${JSON.stringify(anrProcess)} }, ${JSON.stringify(APP)}) };
  })()`);

describe('verify-app "isn\'t responding" dialog', () => {
  it('finds no dialog on an app screen', () => {
    expect(owner(appXml)).toBeNull();
  });

  it('calls a dialog about the app under test ours', () => {
    expect(owner(anrXml("Louisiana Languages isn't responding"))).toEqual({ title: "Louisiana Languages isn't responding", owner: 'ours' });
  });

  it('calls a dialog that names our process ours', () => {
    expect(owner(anrXml("Process com.louisianalanguages.app isn't responding")).owner).toBe('ours');
  });

  it('calls a dialog about another app other', () => {
    expect(owner(anrXml("System UI isn't responding")).owner).toBe('other');
    expect(owner(anrXml("Process com.louisianalanguages.appx isn't responding")).owner).toBe('other');
  });

  it('falls back to the ActivityManager log when the dialog has no title', () => {
    const log = run(`m.lastAnrProcess(${JSON.stringify('E ActivityManager: ANR in com.android.systemui\nE ActivityManager: ANR in com.louisianalanguages.app (com.louisianalanguages.app/.MainActivity)\n')})`);
    expect(log).toBe('com.louisianalanguages.app');
    expect(owner(anrXml(''), log).owner).toBe('ours');
    expect(owner(anrXml(''), 'com.android.systemui').owner).toBe('other');
    expect(owner(anrXml(''), null).owner).toBe('unknown');
  });

  it('ignores a Wait button with no size', () => {
    expect(owner(anrXml("System UI isn't responding", '[0,0][0,0]'))).toBeNull();
  });
});
