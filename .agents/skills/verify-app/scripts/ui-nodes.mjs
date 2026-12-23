// Pure helpers for lfv's UI tree: no adb calls, so Jest can test them with fixture XML.

// Parses `uiautomator dump` XML into flat nodes with their bounds.
export function parseNodes(xml) {
  const unescape = (s) => s.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#10;/g, '\n').replace(/&amp;/g, '&');
  const nodes = [];
  for (const m of xml.matchAll(/<node ([^>]*?)\/?>/g)) {
    const attrs = Object.fromEntries([...m[1].matchAll(/([\w-]+)="([^"]*)"/g)].map(([, k, v]) => [k, unescape(v)]));
    const b = attrs.bounds?.match(/\[(\d+),(\d+)\]\[(\d+),(\d+)\]/);
    if (!b) continue;
    const [x1, y1, x2, y2] = b.slice(1).map(Number);
    nodes.push({ id: attrs['resource-id'] || '', text: attrs.text || '', desc: attrs['content-desc'] || '', clickable: attrs.clickable === 'true', x1, y1, x2, y2 });
  }
  return nodes;
}

export const visible = (n) => n.x2 > n.x1 && n.y2 > n.y1;

// Android's "isn't responding" dialog: its Wait button and the line that names the frozen app,
// "<app label> isn't responding" or "Process <process name> isn't responding". Recent Android
// puts that line in the dialog title; older versions put it in the message, so both are read.
// Returns null when no such dialog is on screen.
export function anrDialog(nodes) {
  const wait = nodes.find((n) => n.id === 'android:id/aerr_wait' && visible(n));
  if (!wait) return null;
  const line = (id) => nodes.find((n) => n.id === id && n.text)?.text;
  const title = line('android:id/alertTitle') || line('android:id/message') || '';
  return { wait, title };
}

// The process named by the newest "ANR in <process>" line of an ActivityManager log, or null.
export function lastAnrProcess(log) {
  const names = [...(log || '').matchAll(/ANR in (\S+)/g)].map((m) => m[1]);
  return names.length ? names[names.length - 1] : null;
}

// Whose dialog this is: 'ours' when it names the app under test, by its label or its process,
// 'other' when it names something else, 'unknown' when neither the title nor the log says.
// The title is read first because it belongs to this very dialog; the log is only a fallback.
export function anrOwner({ title, anrProcess }, { appId, appLabel }) {
  const ours = (process) => process === appId || process.startsWith(`${appId}:`);
  if (title) {
    if (title.includes(appLabel) || title.split(/\s+/).some(ours)) return 'ours';
    return 'other';
  }
  if (anrProcess) return ours(anrProcess) ? 'ours' : 'other';
  return 'unknown';
}
