import path from "path";
import fs from "fs";
import {
  WHATSAPP_STATES, WhatsappState, credsArePaired, whatsappCanSend, whatsappJid, whatsappSendRefusal,
} from "../../../utils/whatsapp";
import type { OutgoingMessage, SendResult } from "./drivers";

/**
 * The company's own WhatsApp line, held open as a linked device.
 *
 * One socket per process, the shape `rateRefresh` already takes: there is one
 * line, the application is one process, and a second socket on the same
 * credentials is how a device gets itself logged out.
 *
 * **The library is loaded through a dynamic `import()` at call time**, and that
 * is not a style choice. `@whiskeysockets/baileys` is ESM-only, the deploy
 * bundles `server.ts` to **CJS**, and a top-level `import` of it would become a
 * `require()` that throws `ERR_REQUIRE_ESM` on the server — a failure that
 * appears at run time, on the production box, with a green build behind it.
 * Verified by bundling exactly as `npm run build` does and running the result:
 * esbuild leaves an external dynamic import as a real `import()`, so this works
 * in both `tsx` (dev) and the CJS bundle. `pdf-parse` is loaded at call time for
 * a different reason and is the precedent for the shape.
 *
 * Nothing here decides *whether* to send. The queue, the quiet hours, the
 * opt-outs, the dry-run switch and the retries are the messaging module's, and
 * this is one more driver behind `sendThrough`.
 */

/* ------------------------------ where it lives ---------------------------- */

/**
 * The folder baileys keeps its credentials and signal keys in.
 *
 * Beside `uploads/` and gitignored for the same reason: it is *this
 * installation's* state, not code, and `deploy.ps1` resets the tree to
 * `origin/main` on every deploy — an untracked folder survives that, a tracked
 * one would be overwritten and the line would need re-linking after every
 * release. It is deliberately **not** in the database: the key state is
 * rewritten on almost every message, and putting that write on a SQL Server
 * shared with Report Server would be the busiest table in the system.
 */
export const WHATSAPP_SESSION_DIR = path.join(process.cwd(), "whatsapp-session");

/**
 * Whether a device is really **paired**, which the file's existence does not say.
 *
 * This read `fs.existsSync("creds.json")` and that was wrong in the direction
 * that costs the number. `useMultiFileAuthState` seeds the credentials from
 * `initAuthCreds()` — which sets `registered: false` — and `saveCreds` writes the
 * file during the very first connection attempt, before anybody has scanned
 * anything. So one failed attempt made every later reader believe a device was
 * linked, and two guards written precisely to prevent machine-paced traffic
 * stopped guarding:
 *
 *  - the reconnect after a close calls `connectWhatsapp()` **unforced**, which is
 *    supposed to refuse when nothing is linked — instead it reopened the socket,
 *    failed, and looped for ever;
 *  - `ensureWhatsappLinkRestored()` opened a socket on **every server boot**,
 *    which is a pairing code nobody is watching, raised on a schedule.
 *
 * Reported from behind Iran's filtering, where the socket is reset before the
 * handshake completes (`read ECONNRESET`) and therefore no pairing code ever
 * arrives: the panel sat on «قطع شده» and did not move, which is the loop.
 *
 * `credsArePaired` is what «linked» means — `registered` **or** `me.id`, since
 * a QR pairing never sets the first (see that function). An unreadable or
 * half-written file answers **false** — the safe direction here, since false
 * only means somebody has to press the button again, while true opens sockets
 * nobody asked for.
 */
export function whatsappIsLinked(): boolean {
  try {
    const raw = fs.readFileSync(path.join(WHATSAPP_SESSION_DIR, "creds.json"), "utf8");
    return credsArePaired(JSON.parse(raw));
  } catch {
    return false;
  }
}

/* -------------------------------- reporting ------------------------------- */

export interface WhatsappReport {
  state: WhatsappState;
  /**
   * The pairing code, as the raw string WhatsApp encodes.
   *
   * Kept as the string rather than as an image because that is what the socket
   * actually said; the route turns it into a data URI for the screen. The
   * division is the usual one — this module holds protocol state and the route
   * shapes it for a reader — and it is what lets the panel draw the code without
   * a QR library in the browser bundle.
   */
  qr: string | null;
  /** The line this is linked to, once WhatsApp says who it is. */
  linkedNumber: string | null;
  /** The last reason the socket closed, kept so the screen can say why. */
  lastError: string | null;
  /** When the state last changed, for «قطع شده از ۱۰ دقیقه پیش». */
  since: string;
}

interface State {
  value: WhatsappState;
  qr: string | null;
  linkedNumber: string | null;
  lastError: string | null;
  since: Date;
}

const state: State = {
  value: whatsappIsLinked() ? WHATSAPP_STATES.DISCONNECTED : WHATSAPP_STATES.UNLINKED,
  qr: null,
  linkedNumber: null,
  lastError: null,
  since: new Date(),
};

function setState(value: WhatsappState, extra: Partial<Omit<State, "value" | "since">> = {}): void {
  // Only a real move restamps the clock, the rule `statusChangeColumns` follows:
  // stamped on every update it would mean «last polled» and «قطع شده از ۱۰ دقیقه
  // پیش» would always read «از چند ثانیه پیش».
  if (state.value !== value) {
    state.value = value;
    state.since = new Date();
  }
  if ("qr" in extra) state.qr = extra.qr ?? null;
  if ("linkedNumber" in extra) state.linkedNumber = extra.linkedNumber ?? null;
  if ("lastError" in extra) state.lastError = extra.lastError ?? null;
}

export function whatsappReport(): WhatsappReport {
  return {
    state: state.value,
    qr: state.qr,
    linkedNumber: state.linkedNumber,
    lastError: state.lastError,
    since: state.since.toISOString(),
  };
}

/* --------------------------------- socket --------------------------------- */

/** A thrown value, as a sentence worth storing. */
const describe = (err: unknown): string =>
  err instanceof Error ? err.message : String(err);

/**
 * A logger shaped like the one baileys asks for, that says nothing.
 *
 * Its own default is a pino instance at `info`, which would write the whole
 * protocol handshake to this server's console on every reconnect. Supplying this
 * rather than adding pino as a dependency keeps the dependency list honest: the
 * interface is seven methods.
 */
const silentLogger = {
  level: "silent",
  child: () => silentLogger,
  trace: () => {},
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
} as const;

/**
 * The baileys namespace, as whichever deployment is running supplies it.
 *
 * **Node resolves a bare specifier from the directory of the importing file**,
 * walking upwards — so `import("@whiskeysockets/baileys")` written *here* looks
 * for a `node_modules` beside `src/`, at the repository root. That is exactly
 * right for the ERP, whose whole dependency tree is installed there, and it is
 * wrong for the relay: `relay/package.json` declares baileys and `tsx` and
 * nothing else, precisely so a rented VPS installs neither Prisma nor sharp,
 * and the install therefore lands in `relay/node_modules` — which this file,
 * two directories above it, cannot see.
 *
 * That shipped, and it failed in the quietest way available: the import
 * rejected, `connectWhatsapp` swallowed the rejection, and the panel sat on
 * «در انتظار اسکن کد» for as long as anybody was willing to watch, promising a
 * pairing code that had no socket to come from. Nothing in the relay's log said
 * so; the session directory was never even created, which is the two lines
 * after the import and is what finally named it.
 *
 * So the **host** says where its copy is. The ERP keeps the default, the relay
 * calls `setBaileysLoader` with an `import()` written in the directory that
 * declares the dependency, and there is still one implementation of the socket
 * — only two resolution roots, which is what a second deployment actually is.
 */
type BaileysModule = Record<string, any>;

let loadBaileys: () => Promise<BaileysModule> =
  () => import("@whiskeysockets/baileys") as unknown as Promise<BaileysModule>;

/**
 * Points the client at this deployment's own copy of baileys.
 *
 * Called once, at startup, by a host whose dependency does not sit at the
 * repository root. Deliberately not an argument on `connectWhatsapp`: the
 * reconnect timer and `ensureWhatsappLinkRestored` open the socket too, and a
 * value threaded through three call sites is a value one of them will be missing.
 */
export function setBaileysLoader(load: () => Promise<unknown>): void {
  loadBaileys = () => load() as unknown as Promise<BaileysModule>;
}

/** The live socket, or null. `unknown` because its type comes from the import. */
let sock: { ev: any; sendMessage: any; onWhatsApp: any; logout: any; end: any; user?: any } | null = null;
/** In-flight connect, so two callers do not open two sockets on one identity. */
let connecting: Promise<void> | null = null;
/** The reconnect timer, so unlinking can cancel a retry already scheduled. */
let retryTimer: NodeJS.Timeout | null = null;
/** How many times in a row the socket has closed without opening. */
let failures = 0;
/**
 * How many times in a row WhatsApp has asked for a restart without opening.
 *
 * `restartRequired` is an *expected* close — WhatsApp sends it once, straight
 * after a successful pairing, and the reconnect is what completes the link — so
 * it is not a failure and must not back off like one. It is still counted,
 * because a 515 that repeated forever would be a prompt reconnect loop, which is
 * precisely the machine-paced traffic this channel exists to avoid; past the cap
 * it falls through to the ordinary backoff.
 */
let restarts = 0;
const MAX_PROMPT_RESTARTS = 3;
/** How long to wait before the restart WhatsApp just asked for. */
const RESTART_DELAY_MS = 1_000;

/** Backoff between reconnects: a minute at the outside, never a tight loop. */
const retryDelayMs = (n: number): number => Math.min(60_000, 2_000 * 2 ** Math.min(n, 5));

function clearRetry(): void {
  if (retryTimer) {
    clearTimeout(retryTimer);
    retryTimer = null;
  }
}

/**
 * Opens the link, or does nothing because it is already open or opening.
 *
 * `force` is what the «اتصال دستگاه» button passes: without a linked device this
 * refuses by default, because creating a socket with no credentials produces a
 * pairing code, and a code nobody is looking at — re-requested every minute by a
 * worker — is exactly the machine-paced traffic that gets a number blocked.
 */
export async function connectWhatsapp(opts: { force?: boolean } = {}): Promise<WhatsappReport> {
  if (sock) return whatsappReport();
  if (connecting) {
    await connecting.catch(() => {});
    return whatsappReport();
  }
  if (!opts.force && !whatsappIsLinked()) {
    setState(WHATSAPP_STATES.UNLINKED);
    return whatsappReport();
  }

  connecting = openSocket().finally(() => { connecting = null; });
  await connecting.catch((err: unknown) => {
    /*
     * **A failed open is reported.** It was swallowed, and that is how a socket
     * that never existed came to be drawn as one waiting to be scanned: the
     * state had already been set to «در انتظار اسکن کد» on the line above the
     * throw, the reason was dropped here, and the panel then promised a pairing
     * code for as long as anybody watched — with nothing in any log to read.
     *
     * The handling is the close handler's, clause for clause, and for the same
     * reasons: an unpaired device answers `UNLINKED` with no retry, because
     * there is no session to restore and only a person scanning a code can get
     * anywhere; a paired one answers `DISCONNECTED` and backs off, which is
     * what that state's own advice promises. Nothing here has reached WhatsApp
     * — everything that throws out of `openSocket` is local (the library, the
     * session directory, the socket's own options) — so a retry costs the
     * number nothing, while a *network* failure never arrives here at all: it
     * arrives as a `close` event a few lines below.
     */
    sock = null;
    const reason = describe(err);
    clearRetry();
    if (!whatsappIsLinked()) {
      failures = 0;
      setState(WHATSAPP_STATES.UNLINKED, { qr: null, linkedNumber: null, lastError: reason });
      return;
    }
    failures += 1;
    setState(WHATSAPP_STATES.DISCONNECTED, { qr: null, lastError: reason });
    retryTimer = setTimeout(() => {
      retryTimer = null;
      void connectWhatsapp();
    }, retryDelayMs(failures));
  });
  return whatsappReport();
}

type WhatsappWebVersion = [number, number, number];

export async function currentWhatsappWebVersion(
  fetchVersion: (options: RequestInit) => Promise<{ version?: unknown; isLatest?: boolean }>,
): Promise<WhatsappWebVersion | undefined> {
  try {
    const { version, isLatest } = await fetchVersion({ signal: AbortSignal.timeout(5_000) });
    if (isLatest && Array.isArray(version) && version.length === 3
      && version.every((part) => Number.isSafeInteger(part) && part >= 0)) {
      return [version[0], version[1], version[2]];
    }
  } catch {
    // The bundled version still allows a connection when the lookup is unavailable.
  }
  return undefined;
}

async function openSocket(): Promise<void> {
  clearRetry();
  setState(whatsappIsLinked() ? WHATSAPP_STATES.CONNECTING : WHATSAPP_STATES.AWAITING_SCAN);

  /*
   * See the note at the top: ESM-only package, CJS bundle — and see
   * `loadBaileys` for why the specifier is resolved by the host rather than
   * written at this call site.
   *
   * The symbols are read straight off the namespace and **not** through a
   * `.default ??` fallback, which was checked rather than assumed: this package
   * puts all five of them on the namespace and `default` carries none, so the
   * fallback would be dead code reading a path that does not exist.
   */
  const baileys = await loadBaileys();
  const {
    makeWASocket, useMultiFileAuthState, fetchLatestWaWebVersion, DisconnectReason, Browsers,
    DEFAULT_CONNECTION_CONFIG,
  } = baileys;

  fs.mkdirSync(WHATSAPP_SESSION_DIR, { recursive: true });
  const { state: auth, saveCreds } = await useMultiFileAuthState(WHATSAPP_SESSION_DIR);

  // Baileys' GitHub defaults can lag behind the Web build WhatsApp accepts.
  // Query WhatsApp Web directly, keeping the package default as a fallback.
  const version = await currentWhatsappWebVersion(fetchLatestWaWebVersion);

  const socket = makeWASocket({
    auth,
    logger: silentLogger,
    ...(version ? { version } : {}),
    // How the device is named in «دستگاه‌های متصل» on the phone. A person
    // looking at that list has to be able to tell what this is.
    browser: Browsers?.ubuntu?.("ATA ERP") ?? ["ATA ERP", "Chrome", "1.0.0"],
    // Nothing here reads messages; marking them online would make the phone
    // stop showing notifications for chats this device has "seen".
    markOnlineOnConnect: false,
    syncFullHistory: false,
  });
  sock = socket;

  socket.ev.on("creds.update", saveCreds);

  /*
   * Whether a device is paired, read from the **live** credentials.
   *
   * `whatsappIsLinked()` reads `creds.json` off the disk, which is right
   * everywhere there is no socket — and wrong here. baileys sets `creds.me`
   * (and, for a pairing code, `creds.registered`) and emits `creds.update`,
   * and `saveCreds` writes the file *asynchronously*; WhatsApp's own `restartRequired` close can arrive first.
   * The handler then read a file still saying `registered: false` about a scan
   * that had just succeeded, reported `UNLINKED`, and cleared the retry.
   *
   * `auth.creds` is the object baileys mutates in place, so it is the answer as
   * of this instant. The disk is kept as the fallback for a shape where the
   * library did not populate it.
   */
  const paired = (): boolean => {
    const live = (auth as { creds?: unknown } | null)?.creds;
    return credsArePaired(live) || (live === undefined && whatsappIsLinked());
  };

  socket.ev.on("connection.update", (update: Record<string, any>) => {
    const { connection, lastDisconnect, qr } = update;

    if (qr) setState(WHATSAPP_STATES.AWAITING_SCAN, { qr, lastError: null });

    if (connection === "open") {
      failures = 0;
      restarts = 0;
      setState(WHATSAPP_STATES.CONNECTED, {
        qr: null,
        lastError: null,
        linkedNumber: String(socket.user?.id ?? "").split(":")[0] || null,
      });
      return;
    }

    if (connection === "close") {
      const code = Number(lastDisconnect?.error?.output?.statusCode ?? 0);
      const loggedOut = code === Number(DisconnectReason?.loggedOut ?? 401);
      sock = null;

      /*
       * Logged out is the one close that must not be retried.
       *
       * It means the device was removed — from the phone, or by WhatsApp — so
       * the stored credentials are dead and every reconnect with them is a
       * refused handshake. Retrying forever would be traffic with no possible
       * outcome, which is the thing this whole channel has to avoid; the
       * credentials are cleared so the next link starts a fresh pairing.
       */
      if (loggedOut) {
        wipeSession();
        setState(WHATSAPP_STATES.UNLINKED, {
          qr: null,
          linkedNumber: null,
          lastError: "دستگاه از حساب واتس‌اپ حذف شده است. برای ارسال، دوباره متصل شوید.",
        });
        return;
      }

      const message = describe(lastDisconnect?.error ?? "اتصال بسته شد.");
      const hasCode = Number.isInteger(code) && code >= 100 && code <= 999;
      const reason = hasCode ? `${message} (WhatsApp ${code})` : message;

      /*
       * «باید دوباره وصل شوی» is not a failure — it is the second half of the
       * scan.
       *
       * WhatsApp closes the socket with `restartRequired` (515) immediately
       * after a successful pairing, and the reconnect is what finishes the
       * link. Falling into the branches below got that wrong in both
       * directions: with the credentials already written it waited out the
       * ordinary backoff and the panel sat on «قطع شده» for seconds after a
       * scan that had worked, and with the write not yet on disk it answered
       * `UNLINKED` and **cleared the retry** — so the link never completed at
       * all and the person was told to scan again, which is the loop.
       *
       * Bounded rather than unconditional: a 515 that repeated would otherwise
       * be a one-second reconnect loop, the machine-paced traffic this channel
       * exists to avoid. Past the cap it is treated as any other close.
       */
      const restartRequired = code === Number(DisconnectReason?.restartRequired ?? 515);
      if (restartRequired && restarts < MAX_PROMPT_RESTARTS) {
        restarts += 1;
        setState(WHATSAPP_STATES.CONNECTING, { qr: null, lastError: null });
        clearRetry();
        retryTimer = setTimeout(() => {
          retryTimer = null;
          void connectWhatsapp({ force: true });
        }, RESTART_DELAY_MS);
        return;
      }

      /*
       * A pairing that never completed is not a dropped connection.
       *
       * With nothing registered there is no session to restore, so retrying is
       * traffic with no possible outcome — which is exactly what happens behind
       * a filter that resets the socket before the handshake: no pairing code
       * ever arrives, and a reconnect loop just keeps knocking. It is also what
       * the panel must say: `DISCONNECTED` promises «اتصال خودش دوباره تلاش
       * می‌کند», and for an unpaired device that promise is false.
       *
       * So the close is reported as `UNLINKED` with the reason beside it, and
       * the next attempt is a person pressing the button — which is the only
       * thing that can succeed anyway, since somebody has to scan the code.
       */
      // Keep the protocol code and version available on the relay without
      // logging WhatsApp's payload, pairing data or account details.
      console.warn("[whatsapp] socket closed", {
        code: hasCode ? code : null,
        version: version ?? DEFAULT_CONNECTION_CONFIG?.version ?? null,
        versionSource: version ? "whatsapp-web" : "bundled",
      });

      if (!paired()) {
        failures = 0;
        clearRetry();
        setState(WHATSAPP_STATES.UNLINKED, { qr: null, linkedNumber: null, lastError: reason });
        return;
      }

      failures += 1;
      setState(WHATSAPP_STATES.DISCONNECTED, { qr: null, lastError: reason });
      clearRetry();
      retryTimer = setTimeout(() => {
        retryTimer = null;
        void connectWhatsapp();
      }, retryDelayMs(failures));
    }
  });
}

function wipeSession(): void {
  try {
    fs.rmSync(WHATSAPP_SESSION_DIR, { recursive: true, force: true });
  } catch {
    // A locked file on Windows is not worth failing the request over: the next
    // pairing overwrites `creds.json`, which is what `whatsappIsLinked` reads.
  }
}

/**
 * Removes the link: tells WhatsApp to drop this device, then forgets it.
 *
 * The logout call is attempted and its failure ignored on purpose — the point of
 * pressing this is to stop being linked, and a socket that is already closed
 * cannot say goodbye. Clearing the credentials is the part that must happen,
 * because a stored session the phone has already revoked is what produces an
 * endless reconnect.
 */
export async function unlinkWhatsapp(): Promise<WhatsappReport> {
  clearRetry();
  failures = 0;
  restarts = 0;
  const open = sock;
  sock = null;
  try {
    await open?.logout?.();
  } catch {
    try { open?.end?.(undefined); } catch { /* already gone */ }
  }
  wipeSession();
  setState(WHATSAPP_STATES.UNLINKED, { qr: null, linkedNumber: null, lastError: null });
  return whatsappReport();
}

/* ------------------------------- the driver ------------------------------- */

/**
 * Sends one message on the line, or says why not.
 *
 * Two refusals before the socket is touched, and both are failures of the
 * *message* rather than of the line, so the queue should stop rather than retry:
 * a number WhatsApp cannot be addressed by, and a number that has no WhatsApp
 * account. The second is a real check (`onWhatsApp`) because the alternative is
 * the worst outcome this channel has — WhatsApp accepts a message to a
 * non-existent account, reports success, and delivers it to nobody. A check that
 * itself fails is **ignored**: it is a diagnostic, and refusing to send because
 * a diagnostic was unavailable would turn a working line into a silent one.
 */
export async function sendWhatsapp(message: OutgoingMessage): Promise<SendResult> {
  const jid = whatsappJid(message.recipient);
  if (!jid) {
    return {
      ok: false,
      error: "شماره گیرنده برای واتس‌اپ معتبر نیست (شماره موبایل با کد کشور لازم است).",
    };
  }

  if (!sock || !whatsappCanSend(state.value)) {
    // One attempt to bring it back, but only if a device is linked: an unlinked
    // line has nothing to reconnect to and must not raise a pairing code here.
    if (whatsappIsLinked()) await connectWhatsapp();
    if (!sock || !whatsappCanSend(state.value)) {
      return { ok: false, error: whatsappSendRefusal(state.value) ?? "اتصال واتس‌اپ برقرار نیست." };
    }
  }

  try {
    const bare = jid.split("@")[0];
    let registered: string | null = null;
    try {
      const found = await sock.onWhatsApp(bare);
      const hit = Array.isArray(found) ? found[0] : null;
      if (hit && hit.exists === false) {
        return { ok: false, error: "این شماره حساب واتس‌اپ ندارد." };
      }
      // WhatsApp answers with the id it actually knows the account by, which on
      // a number ported between accounts is not always the one asked about.
      registered = hit?.jid ? String(hit.jid) : null;
    } catch {
      registered = null;
    }

    const sent = await sock.sendMessage(registered ?? jid, { text: message.body });
    return { ok: true, providerMessageId: sent?.key?.id ? String(sent.key.id) : null };
  } catch (err) {
    return { ok: false, error: describe(err) };
  }
}

/**
 * Brings the link up at startup, if there is one.
 *
 * Started and never awaited, exactly as the rate refresh is: a WhatsApp socket
 * that will not open must not hold up the server coming up, and an installation
 * that has never linked a device must not have a pairing code raised for it by a
 * process nobody is watching.
 */
export function ensureWhatsappLinkRestored(): void {
  if (!whatsappIsLinked()) return;
  void connectWhatsapp().catch(() => {});
}
