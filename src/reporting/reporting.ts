import { readReportsChoice, saveReportsChoice, type ReportsChoice } from './choice';
import { listedLog, type LogLine } from './logCodes';
import { listedCount, type StoryCount } from './stories';

// What receives app health reports. It exists only after the learner said yes. Two can be open
// for a moment, so close() must end only its own sender.
export type ReportSender = {
  close: () => Promise<void>;
  count: (count: StoryCount) => void;
  log?: (line: LogLine) => void;
};
export type LoadSender = () => Promise<ReportSender | null>;

// No sender ships yet, so a yes is stored and nothing is sent.
const noSender: LoadSender = async () => null;
const CLOSE_MS = 2000;
const HELD_MAX = 20;

let loadSender: LoadSender = noSender;
let sender: ReportSender | null = null;
let choice: ReportsChoice | null = null;
// The newest answer, set before its save starts, so an older yes still waiting can't open a sender.
let wanted: ReportsChoice | null = null;
// Starts and answers run one at a time, so storage ends on the newest answer.
let queue: Promise<unknown> = Promise.resolve();

function inTurn<T>(task: () => Promise<T>): Promise<T> {
  const done = queue.then(task, task);
  queue = done.catch(() => {});
  return done;
}

// A sender that fails or hangs while closing must not hold up the app or the saved answer.
async function close(open: ReportSender | null): Promise<void> {
  if (!open) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([open.close(), new Promise<void>((resolve) => { timer = setTimeout(resolve, CLOSE_MS); })]);
  } catch {
    // Reporting must never stop the app.
  } finally {
    clearTimeout(timer);
  }
}

function drop(): ReportSender | null {
  const open = sender;
  sender = null;
  return open;
}

async function open(): Promise<void> {
  let loaded: ReportSender | null = null;
  try {
    loaded = await loadSender();
  } catch {
    // Reporting must never stop the app.
  }
  if (wanted === 'yes' && !sender) sender = loaded;
  else await close(loaded);
}

// Steps at launch run before the stored answer has been read. Their counts wait here, in memory
// only, and go to the sender after a stored yes. With any other answer they are dropped.
let launching = true;
// How many answers the learner has given in this launch.
let answers = 0;
let held: ({ count: StoryCount } | { log: LogLine })[] = [];

function endLaunch(): void {
  const waiting = held;
  launching = false;
  held = [];
  if (!sender) return;
  for (const item of waiting) {
    try {
      if ('count' in item) sender.count(item.count);
      else sender.log?.(item.log);
    } catch {
      // Reporting must never stop the app.
    }
  }
}
let started: Promise<ReportsChoice | null> | null = null;
let firstStartDone: (choice: ReportsChoice | null) => void = () => {};
const firstStart = new Promise<ReportsChoice | null>((resolve) => {
  firstStartDone = resolve;
});

// Settles once the stored answer has been read at launch. It never starts reporting itself, so a
// screen can wait for the answer without a second read and without choosing the sender.
export function reportingStarted(): Promise<ReportsChoice | null> {
  return started ?? firstStart;
}

// Reads the stored answer and loads the sender only after a yes. Call once when the app starts.
export function startReporting(load: LoadSender = noSender): Promise<ReportsChoice | null> {
  const answersBefore = answers;
  started = inTurn(async () => {
    loadSender = load;
    await close(drop());
    const stored = await readReportsChoice();
    // An answer given while this read ran is newer than what was stored. Its own turn comes next
    // and saves it, so this turn must not put the old answer back or open a sender for it.
    if (answers === answersBefore) {
      choice = stored;
      wanted = stored;
      if (stored === 'yes') await open();
    }
    endLaunch();
    return choice;
  });
  void started.then(firstStartDone);
  return started;
}

// A no stops reports at once and is saved before the sender is closed. A yes counts only once it
// is saved.
export function setReportsChoice(next: ReportsChoice): Promise<void> {
  answers += 1;
  // Counts and log lines held from before this answer were made without it, so none is sent.
  held = [];
  wanted = next;
  if (next === 'no') {
    choice = 'no';
    const stopped = drop();
    return inTurn(async () => {
      choice = 'no';
      const late = drop();
      try {
        await saveReportsChoice('no');
      } finally {
        await close(stopped);
        await close(late);
      }
    });
  }
  return inTurn(async () => {
    await saveReportsChoice('yes');
    if (wanted !== 'yes') return;
    choice = 'yes';
    if (!sender) await open();
  });
}

export function getReportsChoice(): ReportsChoice | null {
  return choice;
}

export function isReporting(): boolean {
  return sender !== null;
}

// Counts one try of a step. It does nothing without a yes, drops a count that is not on the list,
// and never throws into the screen that calls it. True when the count went to the sender. A
// count made before the launch read has finished waits for it.
export function countStory(count: StoryCount): boolean {
  try {
    const listed = sender || launching ? listedCount(count) : null;
    if (!listed) return false;
    if (!sender) {
      if (held.length < HELD_MAX) held.push({ count: listed });
      return false;
    }
    sender.count(listed);
    return true;
  } catch {
    return false;
  }
}

// Sends one coded log line. Like countStory: nothing without a yes, nothing that is not on the
// list, never a throw, and a line from before the launch read waits for it. True when the line
// went to the sender.
export function logCode(code: unknown, level: unknown = 'warn'): boolean {
  try {
    const listed = sender || launching ? listedLog(code, level) : null;
    if (!listed) return false;
    if (!sender) {
      if (held.length < HELD_MAX) held.push({ log: listed });
      return false;
    }
    sender.log?.(listed);
    return true;
  } catch {
    return false;
  }
}
