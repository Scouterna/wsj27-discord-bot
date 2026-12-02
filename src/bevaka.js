// Pure logic behind /bevaka and /sluta-bevaka. Nothing in here touches
// Discord, so it can be tested with `npm test` and read without the client.
//
// Why the command exists: past 2 500 members Discord stops sending mobile push
// for a channel set to "All messages" — only mentions still push. A leader who
// wants to know when the troop writes therefore cannot get it from Discord's
// own settings. A DM always pushes, whatever the server's size, so the bot
// sends one instead.
//
// What a notice says is deliberately thin: who wrote, where, and a link. The
// bot runs without the Message Content intent and never sees the text.

import { escape } from "./eventlog.js";
import { troopsFromRoles } from "./tysta.js";

/**
 * At most one DM per watcher and troop in this long. The first message goes
 * out at once; what follows is counted and summed up when the window closes.
 */
export const WATCH_WINDOW_MS = 5 * 60 * 1000;

/** Troops ("07") a member may watch: the ones they lead, sorted. */
export function watchableTroops(roleNames) {
  return [...troopsFromRoles(roleNames, "leader")].sort();
}

/**
 * Has Discord already pushed this message to the watcher? Then a DM on top
 * would be the same notification twice.
 *
 * `mentionsEveryone` is Discord's own flag and covers @here too. @here only
 * reaches members who are online, so an offline watcher misses that one —
 * without the message text the two cannot be told apart.
 */
export function alreadyNotified({ watcherId, troop, mentionsEveryone, mentionedUserIds, mentionedRoleNames }) {
  return (
    mentionsEveryone === true ||
    mentionedUserIds.includes(watcherId) ||
    mentionedRoleNames.includes(`Ledare-${troop}`)
  );
}

/** The DM for one window: a single message, or a count and where to start. */
export function watchNotice({ troop, items }) {
  const [first] = items;
  if (items.length === 1) {
    return `🔔 **${escape(first.author)}** skrev i <#${first.channelId}>: ${first.url}`;
  }
  return `🔔 ${items.length} nya meddelanden i avdelning ${troop} sedan förra notisen. Det första: ${first.url}`;
}

/** The DM that confirms /bevaka — and proves the bot can reach the leader at all. */
export function watchConfirmation({ troop }) {
  const minutes = Math.round(WATCH_WINDOW_MS / 60000);
  return (
    `🔔 Du bevakar avdelning ${troop}. Jag skickar ett DM hit när något skrivs i avdelningens kanaler, ` +
    `högst ett var ${minutes}:e minut. Discord skickar inga mobilnotiser för "Alla meddelanden" på servrar ` +
    `med över 2 500 medlemmar, därför kommer de härifrån. Stäng av med /sluta-bevaka i servern.`
  );
}

/** What /bevaka answers, per troop, for each outcome of WatchRegistry.watch. */
export function watchReply(outcome, troop) {
  switch (outcome) {
    case "watching":
      return `🔔 Du bevakar nu avdelning ${troop}. Jag har skickat ett DM som bekräftelse — notiserna kommer dit.`;
    case "already":
      return `Du bevakar redan avdelning ${troop}. Stäng av med /sluta-bevaka.`;
    case "no-dm":
      return (
        `Jag kan inte skicka DM till dig, så bevakningen av avdelning ${troop} slogs inte på. ` +
        `Tillåt direktmeddelanden från servermedlemmar (servernamnet → Sekretessinställningar) och kör /bevaka igen.`
      );
    case "foreign":
      return (
        `Avdelning ${troop}: chatten har redan en egen behörighetsregel för dig, satt för hand. ` +
        `Jag rör den inte — be en Discord Admin ta bort den och kör /bevaka igen.`
      );
    default:
      throw new Error(`Okänt utfall av bevakning: ${outcome}`);
  }
}

/**
 * Leading-edge throttle with a trailing summary, one window per key.
 *
 * The first item for a key is sent at once and opens a window. Items arriving
 * while it is open are held; when it closes they go out together and a new
 * window opens, and an empty window just closes. So a quiet channel notifies
 * immediately, and a busy one at most once per window.
 *
 * `send(key, items)` does the delivering and must not throw. Windows live in
 * memory only: a restart forgets them, and the next message notifies at once.
 */
export class Throttle {
  constructor({ windowMs = WATCH_WINDOW_MS, send, setTimer = setTimeout, clearTimer = clearTimeout }) {
    this.windowMs = windowMs;
    this.send = send;
    this.setTimer = setTimer;
    this.clearTimer = clearTimer;
    /** key → { items[], timer } */
    this.windows = new Map();
  }

  record(key, item) {
    const open = this.windows.get(key);
    if (open) {
      open.items.push(item);
      return;
    }
    this.open(key);
    this.send(key, [item]);
  }

  open(key) {
    const timer = this.setTimer(() => this.close(key), this.windowMs);
    timer?.unref?.();
    this.windows.set(key, { items: [], timer });
  }

  close(key) {
    const closed = this.windows.get(key);
    this.windows.delete(key);
    if (!closed || closed.items.length === 0) return;
    this.open(key);
    this.send(key, closed.items);
  }

  /** Forget a key without sending what it held — the watch is gone. */
  drop(key) {
    const open = this.windows.get(key);
    if (open) this.clearTimer(open.timer);
    this.windows.delete(key);
  }
}
