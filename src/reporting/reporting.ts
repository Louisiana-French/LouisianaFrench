import { readReportsChoice, saveReportsChoice, type ReportsChoice } from './choice';

// What receives app health reports. It exists only after the learner said yes.
export type ReportSender = { close: () => Promise<void> };
export type LoadSender = () => Promise<ReportSender | null>;

// No sender ships yet, so a yes is stored and nothing is sent.
const noSender: LoadSender = async () => null;

let loadSender: LoadSender = noSender;
let sender: ReportSender | null = null;
let choice: ReportsChoice | null = null;
// Each start and each answer gets a number, so a slow load can't bring back a sender after a no.
let turn = 0;

async function open(mine: number): Promise<void> {
  let loaded: ReportSender | null = null;
  try {
    loaded = await loadSender();
  } catch {
    // Reporting must never stop the app.
  }
  if (!loaded) return;
  if (mine === turn && choice === 'yes') sender = loaded;
  else await loaded.close().catch(() => {});
}

async function shut(): Promise<void> {
  const open = sender;
  sender = null;
  if (open) await open.close().catch(() => {});
}

// Reads the stored answer and loads the sender only after a yes. Call once when the app starts.
export async function startReporting(load: LoadSender = noSender): Promise<ReportsChoice | null> {
  const mine = ++turn;
  loadSender = load;
  await shut();
  const stored = await readReportsChoice();
  if (mine !== turn) return choice;
  choice = stored;
  if (choice === 'yes') await open(mine);
  return choice;
}

// A no stops reports at once, also when it can't be saved. A yes counts only once it is saved.
export async function setReportsChoice(next: ReportsChoice): Promise<void> {
  const mine = ++turn;
  if (next === 'no') {
    choice = 'no';
    await shut();
    await saveReportsChoice('no');
    return;
  }
  await saveReportsChoice('yes');
  if (mine !== turn) return;
  choice = 'yes';
  if (!sender) await open(mine);
}

export function getReportsChoice(): ReportsChoice | null {
  return choice;
}

export function isReporting(): boolean {
  return sender !== null;
}
