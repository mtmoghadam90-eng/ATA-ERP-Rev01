/**
 * Modal state, under a screen that re-renders underneath it.
 *
 * The third layer, after `rulesScenario.ts` (pure rules) and `e2eScenario.ts`
 * (the real API). This one renders real components into a DOM and asks the
 * question neither of the others can: does what the user typed survive the
 * screen behind them re-rendering?
 *
 *   npm run test:ui
 *
 * It exists because of one bug and the class it belongs to. The price
 * calculator seeded its inputs from a `useEffect` that listed `initialValues`
 * among its dependencies — an object literal the parent rebuilds on every
 * render. Anything that re-renders the screen behind the modal (exchange rates
 * arriving, a picker debouncing, a list revalidating) therefore reset every
 * field, and half-entered figures went to zero mid-edit.
 *
 * A type-check cannot see that, the rules tests cannot see it, and the API
 * tests cannot see it: nothing is wrong with any value, only with when state is
 * assigned. It needs a render.
 *
 * English output: Persian in a Windows console comes out as question marks.
 */

import { JSDOM } from "jsdom";

const dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "http://localhost" });
const g = globalThis as unknown as Record<string, unknown>;
g.window = dom.window;
g.document = dom.window.document;
g.IS_REACT_ACT_ENVIRONMENT = true;
// jsdom has no layout, so it implements no scrolling. Screens that keep a
// conversation pinned to the bottom call this on mount.
dom.window.HTMLElement.prototype.scrollIntoView = function scrollIntoView() {};

import React, { useState } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import PriceCalculatorModal from "../src/components/PriceCalculatorModal";
import MessagingView from "../src/components/MessagingView";
import ProductConfiguratorModal from "../src/components/ProductConfiguratorModal";
import RichTextField from "../src/components/RichTextField";
import { RICH_COLOURS, RICH_MARKS, TABLE_SKELETON } from "../src/utils/richText";
import { SPEC_IMAGE_FOLDER, specImageLine } from "../src/utils/specImages";
import PurchaseOrderDocuments from "../src/components/PurchaseOrderDocuments";
import type { PurchaseOrderDocument } from "../src/utils/purchaseOrderDocuments";
import ProjectItemOptionSelect from "../src/components/ProjectItemOptionSelect";
import ProjectIntake from "../src/components/ProjectIntake";
import ProjectIntakeCustomers from "../src/components/ProjectIntakeCustomers";
import ProductAdvisorModal from "../src/components/ProductAdvisorModal";
import AssistantPanel from "../src/components/AssistantPanel";
import NumberField from "../src/components/NumberField";
import InquiryPriceHistoryTab from "../src/components/InquiryPriceHistoryTab";
import MessageReactions from "../src/components/MessageReactions";
import WorkBoard from "../src/components/WorkBoard";
import FollowUpCompletionModal from "../src/components/FollowUpCompletionModal";
import ActivityComposer from "../src/components/ActivityComposer";
import ProformaDeviationFields from "../src/components/ProformaDeviationFields";
import StuckThresholdsPanel from "../src/components/StuckThresholdsPanel";
import ColumnResizeHandle from "../src/components/ColumnResizeHandle";
import NextActionModal from "../src/components/NextActionModal";
import SaveWithNextActionButton from "../src/components/SaveWithNextActionButton";
import LoginView from "../src/components/LoginView";
import WebRfqPanel from "../src/components/WebRfqPanel";
import Avatar from "../src/components/Avatar";
import TaskCompletionModal from "../src/components/TaskCompletionModal";
import BulkCallTasksModal from "../src/components/BulkCallTasksModal";
import CustomerImportModal from "../src/components/CustomerImportModal";
import CustomerInfoButton from "../src/components/CustomerInfoButton";
import CompanyCleanupModal from "../src/components/CompanyCleanupModal";
import ModuleNotesSection from "../src/components/ModuleNotesSection";
import AfterSalesServicesView from "../src/components/AfterSalesServicesView";
import ReferralsView from "../src/components/ReferralsView";
import NoteFollowUpBar from "../src/components/NoteFollowUpBar";
import ProjectFollowUpTab from "../src/components/ProjectFollowUpTab";
import AdEffectivenessView from "../src/components/AdEffectivenessView";
import MeetingsView, { MeetingItemTrailModal, AttachmentField } from "../src/components/MeetingsView";
import HolidayCalendarTab from "../src/components/HolidayCalendarTab";
import { invalidateUserDirectory } from "../src/api/useUserDirectory";
import { LANE_LABELS } from "../src/utils/workBoard";
import { DEFAULT_SETTINGS } from "../src/seedData";
import { defaultPermissions } from "../src/utils/permissions";
import { RelationPicker } from "../src/components/RelationPicker";
import { ConditionValueField } from "../src/components/ConditionValueField";
import TaskCalendarModal from "../src/components/TaskCalendarModal";
import type { NextActionDraft } from "../src/utils/nextAction";
import type { NextActionReferralSubmit } from "../src/utils/useNextAction";
import { rememberCategoryContext } from "../src/utils/categoryContext";
import { resizeColumns } from "../src/utils/columnWidths";
import type { Product } from "../src/types";
import type { ExchangeRate } from "../src/types";
import { useCategoryCompletion } from "../src/api/useCategoryCompletion";

let pass = 0;
const fails: string[] = [];
const ok = (what: string, cond: boolean, got?: unknown) => {
  if (cond) { pass++; console.log(`   ok   ${what}`); }
  else { fails.push(what); console.log(`   FAIL ${what}${got === undefined ? "" : `  (got ${JSON.stringify(got)})`}`); }
};
const head = (s: string) => console.log(`\n── ${s}`);

/** The React props object React attaches to a DOM node. */
function handlers(el: Element): {
  onChange?: (e: unknown) => void;
  onPaste?: (e: unknown) => void;
} {
  const entry = Object.entries(el).find(([key]) => key.startsWith("__reactProps"));
  return (entry?.[1] ?? {}) as {
    onChange?: (e: unknown) => void;
    onPaste?: (e: unknown) => void;
  };
}

const RATES = [
  { id: "r-eur", currency: "EUR", name: "یورو", rateToRIYAL: 900_000, lastUpdated: "" },
] as unknown as ExchangeRate[];

head("Price calculator: typing survives the screen behind it");

/*
 * A parent that behaves like the real screens: it re-renders on its own, and
 * it builds `initialValues` inline each time, exactly as ProformasView does.
 */
let rerenderParent: () => void = () => {};

function Screen() {
  const [, setTick] = useState(0);
  rerenderParent = () => setTick((t) => t + 1);

  return React.createElement(PriceCalculatorModal, {
    open: true,
    onClose: () => {},
    subtitle: "آزمون",
    initialPriceForeign: 0,
    currency: "یورو",
    // A fresh object every render — the shape that caused the bug.
    initialValues: { calcPriceForeign: undefined, calcProfitPct: undefined },
    seedKey: 0,
    exchangeRates: RATES,
    onApply: () => {},
  });
}

const host = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
const root = createRoot(host);
act(() => { root.render(React.createElement(Screen)); });

const inputs = [...dom.window.document.querySelectorAll("input")] as HTMLInputElement[];
const priceInput = inputs.find((i) => i.value === "0");
ok("the calculator rendered with an empty price", !!priceInput, inputs.length);

if (priceInput) {
  act(() => { handlers(priceInput).onChange?.({ target: { value: "1234" } }); });
  ok("the calculator groups the typed figure", priceInput.value === "1,234", priceInput.value);

  // The screen behind carries on living: rates arrive, a picker debounces, the
  // list revalidates. None of it is the user's doing and none of it may touch
  // what they are in the middle of typing.
  for (let i = 0; i < 5; i++) act(() => { rerenderParent(); });

  ok("and survives the screen behind it re-rendering",
    priceInput.value === "1,234", priceInput.value);
}

act(() => { root.unmount(); });

/*
 * The header's scratch calculator saves nothing: in standalone mode there is
 * no apply button at all, and the freight gets its own currency and rate box.
 */
{
  const hostS = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
  const rootS = createRoot(hostS);
  act(() => {
    rootS.render(React.createElement(PriceCalculatorModal, {
      open: true, standalone: true, onClose: () => {},
      initialPriceForeign: 0, currency: "یورو",
      exchangeRates: [...RATES, { id: "r-aed", currency: "AED", name: "درهم", rateToRIYAL: 245_000, lastUpdated: "" }] as never,
    }));
  });
  const labels = [...hostS.querySelectorAll("button")].map((b) => b.textContent ?? "");
  ok("standalone calculator: no «اعمال» button, so nothing can be saved",
    !labels.some((t) => t.includes("اعمال")) && labels.some((t) => t.includes("بستن")), labels.join(" | "));
  const freightSelect = hostS.querySelector("#calc-shipping-currency") as HTMLSelectElement | null;
  ok("standalone calculator: the freight currency is its own choice", !!freightSelect);
  ok("...with no rate box while it follows the goods", !hostS.querySelector("#calc-shipping-rate"));
  if (freightSelect) {
    act(() => { freightSelect.value = "درهم"; handlers(freightSelect).onChange?.({ target: freightSelect }); });
  }
  ok("...and a rate box once another currency is chosen", !!hostS.querySelector("#calc-shipping-rate"));
  ok("...filled in from today's stored rate for that currency, still editable",
    (hostS.querySelector("#calc-shipping-rate") as HTMLInputElement | null)?.value === "245,000"
      && !(hostS.querySelector("#calc-shipping-rate") as HTMLInputElement | null)?.disabled,
    (hostS.querySelector("#calc-shipping-rate") as HTMLInputElement | null)?.value);
  act(() => { rootS.unmount(); });
}

/*
 * A calculation done in yuan for a dollar line comes back in yuan.
 *
 * The calculator runs in whichever currency it is opened in, and the user may
 * switch it — a Chinese supplier's price behind a dollar quotation. Its
 * currency was saved nowhere, so reopening showed dollar labels over yuan
 * figures, and a free-text line saved none of its inputs at all. The applied
 * details now carry `calcCurrency`, and seeding reads it back.
 */
{
  head("Price calculator: a yuan working behind a dollar line is reopened in yuan");
  const RATES_CNY = [...RATES, { id: "r-cny", currency: "CNY", name: "یوان", rateToRIYAL: 14_000, lastUpdated: "" }] as never;
  let applied: { details: Record<string, unknown>; currency: string } | null = null;
  const hostY = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
  const rootY = createRoot(hostY);
  act(() => {
    rootY.render(React.createElement(PriceCalculatorModal, {
      open: true, onClose: () => {}, initialPriceForeign: 0, currency: "دلار",
      seedKey: 0, exchangeRates: RATES_CNY,
      onApply: (_f: number, _r: number, details: Record<string, unknown>, currency: string) => { applied = { details, currency }; },
    }));
  });
  const currencySelect = [...hostY.querySelectorAll("select")]
    .find((sel) => [...sel.options].some((o) => o.value === "یوان")) as HTMLSelectElement | undefined;
  ok("the calculator offers its own currency", !!currencySelect);
  if (currencySelect) {
    act(() => { currencySelect.value = "یوان"; handlers(currencySelect).onChange?.({ target: currencySelect }); });
  }
  const priceBox = ([...hostY.querySelectorAll("input")] as HTMLInputElement[]).find((i) => i.value === "0");
  if (priceBox) act(() => { handlers(priceBox).onChange?.({ target: { value: "۱٬۷۰۰٫۲۵" } }); });
  const applyButton = [...hostY.querySelectorAll("button")].find((b) => (b.textContent ?? "").includes("اعمال"));
  act(() => { applyButton?.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
  const got = applied as { details: Record<string, unknown>; currency: string } | null;
  ok("applying reports the yuan working, currency included",
    got?.currency === "یوان" && got.details.calcCurrency === "یوان" && got.details.calcPriceForeign === 1700.25,
    JSON.stringify(got));
  act(() => { rootY.unmount(); });

  // Reopened on the same dollar line, seeded from what was applied.
  const hostR = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
  const rootR = createRoot(hostR);
  act(() => {
    rootR.render(React.createElement(PriceCalculatorModal, {
      open: true, onClose: () => {}, initialPriceForeign: 0, currency: "دلار",
      initialValues: got?.details as never, seedKey: 1, exchangeRates: RATES_CNY, onApply: () => {},
    }));
  });
  const reopenedSelect = [...hostR.querySelectorAll("select")]
    .find((sel) => [...sel.options].some((o) => o.value === "یوان")) as HTMLSelectElement | undefined;
  ok("reopened, the calculator is in yuan rather than the line's dollar", reopenedSelect?.value === "یوان", reopenedSelect?.value);
  ok("and the yuan purchase price is back in its box",
    ([...hostR.querySelectorAll("input")] as HTMLInputElement[]).some((i) => i.value === "1,700.25"));
  act(() => { rootR.unmount(); });
}

/*
 * A screen that loads its own data, under a parent that re-renders.
 *
 * The second bug of the same family, and the more expensive one. The messaging
 * tabs list their `onError` prop among the dependencies of the `useCallback`
 * that fetches — right, in itself. But the parent built that callback inline,
 * so every render of the parent produced a new one, so `load` was new, so the
 * effect watching it fired again.
 *
 * The parent here is `App`, which re-renders whenever the sidebar badge poll
 * comes back (a minute) and on every live-data change event (any write, from
 * anywhere). So the screen refetched over and over, scrolling back to the top
 * each time — which is exactly how it was reported.
 *
 * Nothing about this is visible to the type-checker or the rules tests: every
 * value is correct and every hook is called in order. It needs a render, and a
 * parent with a life of its own.
 */
head("Messaging: a parent re-render does not refetch the screen");

{
  let calls = 0;
  const g2 = globalThis as unknown as Record<string, unknown>;
  const realFetch = g2.fetch;

  g2.fetch = async () => {
    calls++;
    return {
      ok: true,
      status: 200,
      json: async () => ({ success: true, rows: [], total: 0, page: 1, pageSize: 50, totalPages: 1, summary: {}, templates: [], providers: [] }),
      text: async () => "{}",
    } as unknown as Response;
  };

  let bumpParent = () => {};

  /** Behaves like App: it re-renders on its own, for reasons of its own. */
  function Host() {
    const [, setTick] = useState(0);
    bumpParent = () => setTick((n) => n + 1);
    return React.createElement(MessagingView, {
      settings: { customFields: [] } as never,
      currentUser: { id: "u1", permissions: { settings: true } } as never,
    });
  }

  const host2 = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
  const root2 = createRoot(host2);

  const settle = async () => {
    for (let i = 0; i < 8; i++) await act(async () => { await Promise.resolve(); });
  };

  await act(async () => { root2.render(React.createElement(Host)); });
  await settle();
  const afterMount = calls;
  ok("the screen loaded once on mount", afterMount > 0, afterMount);

  // The sidebar badges come back; somebody saves a record somewhere; a list
  // revalidates. None of it is about this screen, and none of it may make it
  // fetch again and jump back to the top.
  for (let i = 0; i < 5; i++) {
    await act(async () => { bumpParent(); });
    await settle();
  }

  ok("and did not reload when the parent re-rendered",
    calls === afterMount, { afterMount, afterFiveRenders: calls });

  act(() => { root2.unmount(); });
  g2.fetch = realFetch;
}

head("WhatsApp: the link button is unreachable while a code is on the screen");

/*
 * Pressing «اتصال دستگاه» repeatedly is not a harmless retry: each press opens a
 * socket and raises a fresh pairing code, and machine-paced handshakes are part
 * of what gets a number blocked. The control that stops it is
 * `disabled={busy || waiting}` — one word, which type-checks whether it is there
 * or not and reads perfectly either way, so nothing but a render can say whether
 * the button is really dead while a code is up.
 *
 * The second half is the code itself disappearing once the phone has scanned it:
 * a square left on the screen after the link is made is an invitation to scan a
 * code that no longer means anything.
 */
{
  const g3 = globalThis as unknown as Record<string, unknown>;
  const realFetch = g3.fetch;

  /** What the status endpoint is currently answering. */
  let waState = "AWAITING_SCAN";
  let linkCalls = 0;

  g3.fetch = async (url: unknown, init?: { method?: string }) => {
    const path = String(url);
    const body = (() => {
      if (path.includes("/whatsapp/status")) {
        return {
          success: true,
          linked: waState !== "UNLINKED",
          state: waState,
          qr: waState === "AWAITING_SCAN" ? "2@abc" : null,
          qrImage: waState === "AWAITING_SCAN" ? "data:image/png;base64,AAA" : null,
          linkedNumber: waState === "CONNECTED" ? "989121234567" : null,
          lastError: null,
          since: new Date().toISOString(),
        };
      }
      if (path.includes("/whatsapp/link")) {
        linkCalls++;
        return { success: true, state: waState, linked: true, qr: null, qrImage: null, linkedNumber: null, lastError: null, since: new Date().toISOString() };
      }
      if (path.includes("/messaging/providers")) {
        return {
          success: true,
          providers: [
            { channel: "WHATSAPP", active: true, config: {}, secrets: {}, lastTestAt: null, lastTestOk: null, lastTestError: null },
          ],
        };
      }
      return {
        success: true, rows: [], total: 0, page: 1, pageSize: 50, totalPages: 1,
        summary: {}, templates: [], providers: [],
      };
    })();
    void init;
    return {
      ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body),
    } as unknown as Response;
  };

  const host3 = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
  const root3 = createRoot(host3);
  const settle = async () => {
    for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); });
  };
  const buttonSaying = (text: string) =>
    [...dom.window.document.querySelectorAll("button")]
      .find((b) => (b.textContent ?? "").includes(text)) as HTMLButtonElement | undefined;

  await act(async () => {
    root3.render(React.createElement(MessagingView, {
      settings: { customFields: [] } as never,
      currentUser: { id: "u1", permissions: { settings: true, messaging: true } } as never,
    }));
  });
  await settle();

  // Onto the providers tab, which is where a line is linked.
  const providersTab = buttonSaying("تنظیمات درگاه‌ها");
  ok("the providers tab is offered", !!providersTab);
  await act(async () => { providersTab?.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
  await settle();

  ok("the WhatsApp card is drawn",
    (host3.textContent ?? "").includes("واتس‌اپ"));
  ok("the pairing code is on the screen",
    !!host3.querySelector('img[alt="کد اتصال واتس‌اپ"]'));

  const linkButton = buttonSaying("اتصال مجدد") ?? buttonSaying("اتصال دستگاه");
  ok("the link button is drawn", !!linkButton);
  ok("...and is dead while the code is waiting to be scanned",
    linkButton?.disabled === true);
  /*
   * Pressing it anyway must reach nothing. A disabled button in jsdom still
   * dispatches a click if one is dispatched at it by hand, so this asserts the
   * request rather than the attribute — which is the thing that matters.
   */
  await act(async () => { linkButton?.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
  await settle();
  ok("...so pressing it opens no socket", linkCalls === 0, linkCalls);

  // The phone scans it. The code goes, the button comes back.
  waState = "CONNECTED";
  const refreshButton = buttonSaying("بازخوانی وضعیت");
  await act(async () => { refreshButton?.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
  await settle();

  ok("once connected the code is gone",
    !host3.querySelector('img[alt="کد اتصال واتس‌اپ"]'));
  ok("...the line says which number it is",
    (host3.textContent ?? "").includes("989121234567"));
  ok("...and «قطع اتصال» is offered", !!buttonSaying("قطع اتصال"));
  const reconnect = buttonSaying("اتصال مجدد");
  ok("...with the link button live again", reconnect?.disabled === false);

  /* ---------- the staff notification channel: a control that writes -------- */

  /*
   * Which medium tells a colleague they have been handed work is a `<select>`
   * that the rule tests cannot see the other half of: a chip group that draws
   * perfectly and calls nothing back is the exact «switch that does nothing»
   * this codebase keeps repairing, and it type-checks. So this presses it and
   * asserts what was written.
   *
   * The fallback switch is asserted by its *absence* under SMS. That is not the
   * `stuckStateOwner` case — there a disowned row is still counted next door
   * and hiding it strands the reader — because a fallback from SMS to SMS is
   * not a question anybody can mean.
   */
  const host4 = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
  const root4 = createRoot(host4);
  let staffSettings: Record<string, unknown> = { customFields: [], messaging: {} };
  let lastSaved: Record<string, unknown> | null = null;

  const renderStaff = async () => {
    await act(async () => {
      root4.render(React.createElement(MessagingView, {
        settings: staffSettings as never,
        currentUser: { id: "u1", permissions: { settings: true, messaging: true } } as never,
        onUpdateSettings: ((next: Record<string, unknown>) => {
          lastSaved = next;
          staffSettings = next;
        }) as never,
      }));
    });
    await settle();
    const tab = [...host4.querySelectorAll("button")]
      .find((b) => (b.textContent ?? "").includes("تنظیمات درگاه‌ها")) as HTMLButtonElement | undefined;
    await act(async () => { tab?.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
    await settle();
  };
  const chip = (option: string) =>
    host4.querySelector(`[data-staff-channel="${option}"]`) as HTMLButtonElement | null;

  await renderStaff();
  ok("both channels are offered for a staff notification",
    !!chip("SMS") && !!chip("WHATSAPP"));
  /*
   * And the third, which is the half of «هم برای مشتری هم برای ارجاع همکاران»
   * that lives on this screen. Held here rather than only in the rule checks
   * because `STAFF_CHANNELS` gaining an entry and the chip group drawing it are
   * two different things: the group is a `.map`, so a channel the *type* offers
   * and the screen filters out would type-check perfectly.
   */
  ok("...including Telegram", !!chip("TELEGRAM"));
  ok("...with SMS chosen on a settings document that has never said",
    chip("SMS")?.getAttribute("aria-pressed") === "true");
  ok("...and no fallback switch, because SMS has nothing to fall back to",
    !host4.querySelector("#staff-notify-fallback"));

  await act(async () => {
    chip("WHATSAPP")?.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
  });
  await settle();
  const savedChannel = ((lastSaved as never as {
    messaging?: { staffSms?: { channel?: string } };
  } | null)?.messaging?.staffSms?.channel) ?? null;
  ok("pressing واتس‌اپ really writes the choice", savedChannel === "WHATSAPP", savedChannel);

  await renderStaff();
  const fallbackBox = host4.querySelector("#staff-notify-fallback") as HTMLInputElement | null;
  ok("...and the fallback switch appears once WhatsApp is the channel", !!fallbackBox);
  ok("...on by default, so a down line still reaches the colleague",
    fallbackBox?.checked === true);

  /*
   * Telegram writes its own choice, not WhatsApp's.
   *
   * The chip group is one `.map` over `STAFF_CHANNELS` and each button closes
   * over its own `option`, so this looks impossible — which is exactly why it is
   * worth one check: a group that wrote the *first* channel whatever was pressed
   * would draw perfectly, pass every rule check, and silently send every
   * handover notice on the wrong medium.
   */
  await act(async () => {
    chip("TELEGRAM")?.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
  });
  await settle();
  const tgChannel = ((lastSaved as never as {
    messaging?: { staffSms?: { channel?: string } };
  } | null)?.messaging?.staffSms?.channel) ?? null;
  ok("pressing تلگرام writes Telegram, not the first chip", tgChannel === "TELEGRAM", tgChannel);

  /* Colleagues' own quiet hours: a switch, then two boxes that really write. */
  staffSettings = { customFields: [], messaging: { quietHours: { from: "21:00", to: "08:00" } } };
  await renderStaff();
  const quietSwitch = host4.querySelector("#staff-quiet-enabled") as HTMLInputElement | null;
  ok("staff quiet hours: off by default, so colleagues follow the company window",
    !!quietSwitch && quietSwitch.checked === false && !host4.querySelector('[data-staff-quiet="from"]'));
  await act(async () => { quietSwitch?.click(); });
  await settle();
  const seeded = (lastSaved as never as { messaging?: { staffQuietHours?: { from?: string; to?: string } } } | null)
    ?.messaging?.staffQuietHours;
  ok("staff quiet hours: switching on starts from the company window",
    seeded?.from === "21:00" && seeded?.to === "08:00", JSON.stringify(seeded));
  await renderStaff();
  const toBox = host4.querySelector('[data-staff-quiet="to"]') as HTMLInputElement | null;
  ok("staff quiet hours: the boxes appear once it is on", !!toBox);
  if (toBox) {
    await act(async () => {
      toBox.value = "07:00";
      handlers(toBox).onChange?.({ target: toBox, currentTarget: toBox });
    });
    await settle();
  }
  const edited = (lastSaved as never as { messaging?: { staffQuietHours?: { from?: string; to?: string }; quietHours?: { to?: string } } } | null)?.messaging;
  ok("staff quiet hours: editing writes the colleagues' window and leaves the company's alone",
    edited?.staffQuietHours?.to === "07:00" && edited?.quietHours?.to === "08:00", JSON.stringify(edited));
  await renderStaff();
  await act(async () => { (host4.querySelector("#staff-quiet-enabled") as HTMLInputElement | null)?.click(); });
  await settle();
  ok("staff quiet hours: switching off removes the key, back to the company window",
    !("staffQuietHours" in ((lastSaved as never as { messaging?: object } | null)?.messaging ?? {})));

  act(() => { root4.unmount(); });

  act(() => { root3.unmount(); });
  g3.fetch = realFetch;
}


head("Messenger panels: one component, and each asks about its own channel");

/*
 * `MessengerLinkPanel` draws WhatsApp's link card and Telegram's, from one spec
 * each. A second near-copy was the alternative and is how the two come to
 * disagree about what «قطع شده» looks like — but sharing one component has a
 * failure of its own that no type-check can see: a spec whose `status` closure
 * points at the *other* channel's endpoint. The panel would render perfectly,
 * poll happily, and report the WhatsApp line's state under the Telegram card.
 *
 * So this renders the Telegram card over a stubbed fetch and asserts which URL
 * it actually asked for.
 */
{
  const g5 = globalThis as unknown as Record<string, unknown>;
  const realFetch5 = g5.fetch;

  const asked: string[] = [];
  const posted: { path: string; body: string }[] = [];
  g5.fetch = (async (url: string, init?: { method?: string; body?: unknown }) => {
    const path = String(url);
    asked.push(path);
    if ((init?.method ?? "GET") !== "GET") {
      posted.push({ path, body: String(init?.body ?? "") });
    }
    const body = /\/(whatsapp|telegram)\/(status|link)/.test(path)
      ? {
        success: true,
        /*
         * Nothing linked and no code up, which is the state the link button is
         * live in — `disabled={busy || waiting}` makes it dead while a code is
         * waiting, which is its own render test above.
         */
        state: "UNLINKED",
        linked: false,
        qr: null,
        qrImage: null,
        linkedAccount: null,
        linkedNumber: null,
        lastError: null,
        since: new Date().toISOString(),
      }
      : path.includes("/messaging/providers")
        ? {
          success: true,
          providers: [
            { channel: "WHATSAPP", active: true, config: {}, secrets: {}, lastTestAt: null, lastTestOk: null, lastTestError: null },
            { channel: "TELEGRAM", active: true, config: {}, secrets: {}, lastTestAt: null, lastTestOk: null, lastTestError: null },
          ],
        }
        : {
          success: true, rows: [], total: 0, page: 1, pageSize: 50, totalPages: 1,
          summary: {}, templates: [], providers: [],
        };
    return {
      ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body),
    };
  }) as never;

  const host5 = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
  const root5 = createRoot(host5);
  const settle5 = async () => {
    for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); });
  };

  await act(async () => {
    root5.render(React.createElement(MessagingView, {
      settings: { customFields: [], messaging: {} } as never,
      currentUser: { id: "u1", permissions: { settings: true, messaging: true } } as never,
    }));
  });
  await settle5();
  const providersTab5 = [...host5.querySelectorAll("button")]
    .find((b) => (b.textContent ?? "").includes("تنظیمات درگاه‌ها")) as HTMLButtonElement | undefined;
  await act(async () => {
    providersTab5?.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
  });
  await settle5();

  const panels = [...host5.querySelectorAll("[data-messenger-panel]")]
    .map((el) => el.getAttribute("data-messenger-panel"));
  ok("both messenger panels are drawn, by one component",
    panels.includes("whatsapp") && panels.includes("telegram"), panels);

  /*
   * The half that matters: each one polled **its own** endpoint. Written with
   * the wrong closure the Telegram card would show the WhatsApp line's state and
   * nothing anywhere would say so.
   */
  ok("the WhatsApp panel asks the WhatsApp endpoint",
    asked.some((u) => u.includes("/api/messaging/whatsapp/status")));
  ok("...and the Telegram panel asks the Telegram one",
    asked.some((u) => u.includes("/api/messaging/telegram/status")));

  /*
   * **The two-step password is typed, not stored**, and this is where that claim
   * is either true or a comment. The box belongs to the channel that needs one:
   * WhatsApp has no such secret, and a field drawn on both cards teaches the
   * reader to skip the row it is in.
   */
  const secretBoxIn = (id: string) => (host5.querySelector(
    `[data-messenger-panel="${id}"] [data-messenger-link-secret]`) as HTMLInputElement | null);
  ok("the Telegram card asks for the two-step password", secretBoxIn("telegram") !== null);
  ok("...and the WhatsApp card does not", secretBoxIn("whatsapp") === null);

  /*
   * And what is typed **reaches the request**. `onClick={() => act(spec.link, …)}`
   * — the shape this replaced — type-checks perfectly, renders perfectly, and
   * drops the password on the floor: the sign-in then fails for an account with
   * two-step verification on, saying nothing about the box that was filled in.
   */
  const box5 = secretBoxIn("telegram")!;
  await act(async () => {
    handlers(box5).onChange?.({ target: { value: "hunter2" } });
  });
  const linkButton5 = [...host5.querySelectorAll('[data-messenger-panel="telegram"] button')]
    .find((b) => (b.textContent ?? "").includes("اتصال حساب")) as HTMLButtonElement | undefined;
  ok("the Telegram card has a link button", !!linkButton5);
  await act(async () => {
    linkButton5?.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
  });
  await settle5();

  const link5 = posted.find((r) => r.path.includes("/api/messaging/telegram/link"));
  ok("pressing اتصال حساب posts to the Telegram link endpoint", !!link5);
  ok("...carrying exactly what was typed", (link5?.body ?? "").includes("hunter2"), link5?.body);
  /*
   * Cleared as the request goes, which is what makes «typed once» a fact rather
   * than a description: a box still holding the password is a password sitting
   * on a screen in an open office.
   */
  ok("...and the box is cleared afterwards",
    (secretBoxIn("telegram")?.value ?? "") === "", secretBoxIn("telegram")?.value);

  act(() => { root5.unmount(); });
  g5.fetch = realFetch5;
}


head("Product configurator: the catalogue's rules are enforced as you tick");

/*
 * The configurator moved out of the proforma form so the supplier-inquiry form
 * could use the same one. What a type-check cannot see is whether the config
 * rules still fire: they are a loop over the product's own `configRules`, run
 * on every change, and getting them wrong offers combinations the catalogue
 * forbids — quietly, and only on some products.
 */
{
  const product = {
    id: "p1",
    displayName: "فلومتر",
    code: "FM",
    features: [
      { id: "f1", name: "جنس بدنه", options: [
        { id: "o1", value: "استیل 316" }, { id: "o2", value: "استیل 304" }] },
      { id: "f2", name: "سایز", options: [
        { id: "o3", value: "1 اینچ" }, { id: "o4", value: "8 اینچ" }] },
    ],
    // 316 rules out the 8 inch body.
    configRules: [{
      id: "r1",
      active: true,
      conditions: [{ featureName: "جنس بدنه", values: ["استیل 316"] }],
      actions: [{ featureName: "سایز", values: ["8 اینچ"] }],
    }],
  } as unknown as Product;

  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);

  let selections: Record<string, string[]> = {};
  let confirmed = 0;

  const Screen = () => {
    const [current, setCurrent] = useState<Record<string, string[]>>({});
    selections = current;
    return React.createElement(ProductConfiguratorModal, {
      product,
      selections: current,
      onSelectionsChange: setCurrent,
      onCancel: () => undefined,
      onConfirm: () => { confirmed++; },
      confirmLabel: "تایید",
      intro: "",
    });
  };

  act(() => { root.render(React.createElement(Screen)); });

  const boxes = () => [...document.querySelectorAll("input[type=checkbox]")];
  ok("every option is drawn", boxes().length === 4, boxes().length);

  // Tick the 8 inch size, then the 316 body that forbids it.
  act(() => { handlers(boxes()[3]).onChange?.({ target: { checked: true } }); });
  ok("the size is selected", (selections.f2 ?? []).includes("8 اینچ"), selections);

  act(() => { handlers(boxes()[0]).onChange?.({ target: { checked: true } }); });
  ok("choosing 316 drops the size the rule forbids",
    (selections.f2 ?? []).length === 0, selections);
  ok("and leaves the body it was chosen with",
    (selections.f1 ?? []).includes("استیل 316"), selections);

  const forbidden = boxes()[3] as HTMLInputElement;
  ok("the forbidden option is disabled rather than merely unticked",
    forbidden.disabled === true);

  const buttons = [...document.querySelectorAll("button")];
  const confirm = buttons.find((b) => b.textContent?.includes("تایید")) as HTMLElement;
  act(() => { confirm.click(); });
  ok("confirming reaches the caller", confirmed === 1, confirmed);

  act(() => { root.unmount(); });
  host.remove();
}

head("Rich text field: the toolbar formats what is selected");

/*
 * The arithmetic is covered by `test:rules`; what needs a render is the wiring
 * — a toolbar button that reads the textarea's own selection, and does not
 * steal the focus before it can. `onMouseDown` preventing default is the part
 * that is easy to drop and impossible to notice in a type-check.
 */
{
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);

  let text = "size 2 inch";
  const Screen = () => {
    const [value, setValue] = useState("size 2 inch");
    text = value;
    return React.createElement(RichTextField, { value, onChange: setValue });
  };

  act(() => { root.render(React.createElement(Screen)); });

  const area = document.querySelector("textarea") as HTMLTextAreaElement;
  ok("the field renders a plain textarea", !!area);
  /*
   * Four symmetric marks, plus the colour opener and the table — the colour
   * swatches are behind the opener and are not counted until it is pressed.
   */
  ok("a button per mark, and one each for the colour and the table",
    document.querySelectorAll("button").length === RICH_MARKS.length + 2,
    document.querySelectorAll("button").length);

  // Select "size" the way a user would, then press the first button (bold).
  area.selectionStart = 0;
  area.selectionEnd = 4;
  const bold = document.querySelectorAll("button")[0] as HTMLElement;
  act(() => { bold.click(); });
  ok("the selected words are wrapped", text === "**size** 2 inch", text);

  // The preview only appears once something is actually formatted.
  const preview = host.querySelector("strong");
  ok("and the preview shows it in bold", preview?.textContent === "size", preview?.textContent);

  act(() => { root.unmount(); });
  host.remove();
}

head("Project item options: add manually or confirm a suggestion without submitting the form");
{
  const realFetch = g.fetch;
  const posts: { url: string; kind: string; value: string }[] = [];
  let submits = 0;
  let kind: 'category' | 'equipmentType' = 'category';
  g.fetch = async (url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body));
    posts.push({ url, ...body });
    return { ok: true, status: 201, json: async () => ({ success: true, value: body.value }) };
  };
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  function Form() {
    const [value, setValue] = useState('');
    const [options, setOptions] = useState<string[]>([]);
    return React.createElement('form', { onSubmit: event => { event.preventDefault(); submits++; } },
      React.createElement(ProjectItemOptionSelect, {
        kind, value, options,
        suggestion: kind === 'equipmentType' ? 'سوئیچ موقعیت' : undefined,
        onChange: setValue, onAdded: added => { setOptions(old => [...old, added]); setValue(added); },
      }));
  }
  const button = (text: string) => [...host.querySelectorAll('button')].find(el => el.textContent?.trim() === text);
  try {
    await act(async () => root.render(React.createElement(Form, { key: kind })));
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="افزودن دسته کالا"]')?.click());
    const input = host.querySelector('input')!;
    act(() => handlers(input).onChange?.({ target: { value: 'موقعیت' } }));
    await act(async () => button('تأیید و افزودن')?.click());
    ok('manual quick-add selects the category and does not submit the project', host.querySelector('select')?.value === 'موقعیت' && submits === 0);
    kind = 'equipmentType';
    await act(async () => root.render(React.createElement(Form, { key: kind })));
    ok('the suggestion is visible with no write and no selected value', host.textContent!.includes('سوئیچ موقعیت') && posts.length === 1 && !host.querySelector('select')!.value);
    await act(async () => button('بررسی و افزودن')?.click());
    ok('review opens the suggested name without saving', host.querySelector('input')?.value === 'سوئیچ موقعیت' && posts.length === 1);
    await act(async () => button('تأیید و افزودن')?.click());
    ok('only confirmation saves and selects the suggested type', posts.length === 2 && posts[1].url === '/api/projects/item-options' &&
      posts[1].kind === 'equipmentType' && host.querySelector('select')?.value === 'سوئیچ موقعیت' && submits === 0);
  } finally { act(() => root.unmount()); host.remove(); g.fetch = realFetch; }
}

head("Project intake: review in the form, no automatic save");
{
  const realFetch = g.fetch;
  const posts: (FormData | string)[] = [];
  const applied: unknown[][] = [];
  const draft = { name: 'تأمین گیج', customerName: 'فولاد', customerInquiryNumber: 'R-23', description: 'شرح تجهیز',
    items: [{ category: 'فشار', equipmentType: 'گیج فشار', tagNumber: 'PT-11', size: 'DN25', quantity: null }] };
  g.fetch = async (path: string, init?: RequestInit) => {
    if (init?.method === 'POST') {
      if (path === '/api/upload') {
        ok('only approved transfer attaches the original file', posts.length === 2 && ((init.body as FormData).get('file') as File).name === 'request.txt');
        return { ok: true, status: 200, json: async () => ({ success: true, url: '/uploads/projects/test.txt' }) };
      }
      if (path !== '/api/assistant/project-intake') throw new Error('unexpected write ' + path);
      posts.push(init.body as FormData | string);
    }
    return { ok: true, status: 200, json: async () => ({ success: true, ok: true, reply: 'تعداد را بررسی کنید',
      rows: [{id:'c1',companyName:'فولاد'}], documentMemory:{id:'project-doc',files:['request.txt']}, draft: posts.length > 1 ? {...draft, items:[{...draft.items[0],quantity:3}]} : draft }) };
  };
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const button = (name:string) => [...host.querySelectorAll('button')].find(b => b.textContent?.trim() === name)!;
  try {
    await act(async () => root.render(React.createElement(ProjectIntake, {
      current: {name:'عنوان دستی',customerId:'',customerInquiryNumber:'',description:'',itemCount:0},
      categories:['فشار'], equipment:['گیج فشار'], onApply: (...args) => applied.push(args),
    })));
    const picker = host.querySelector('input[type=file]')!;
    act(() => handlers(picker).onChange?.({target:{files:[new File(['tag-1'], 'request.txt')],value:''}}));
    await act(async () => button('ارسال').click());
    ok('the file is sent directly with the project request', ((posts[0] as FormData)?.get('attachments') as File)?.name === 'request.txt');
    ok('a missing quantity is never defaulted to one', button('انتقال به فرم پروژه').disabled);
    ok('a draft and a customer suggestion do not change the form', !applied.length && host.textContent!.includes('فولاد'));
    act(() => handlers(host.querySelector('textarea')!).onChange?.({target:{value:'سه عدد'}}));
    await act(async () => button('ارسال').click());
    const context = JSON.parse(JSON.parse(String(posts[1])).context);
    ok('follow-up sends the document reference without another file upload', context.documentId === 'project-doc' && typeof posts[1] === 'string');
    ok('follow-up sends the previous draft and the clarification', context.previous.items[0].tagNumber === 'PT-11' && context.question === 'سه عدد' && context.recent.length === 1);
    await act(async () => button('انتقال به فرم پروژه').click());
    ok('manual title preserved, no automatic customer, reviewed items transferred once', applied.length === 1 &&
      !('name' in (applied[0][0] as object)) && !applied[0][2] && (applied[0][1] as {quantity:number}[])[0].quantity === 3);
    ok('intake transfer carries files and history', applied[0]?.[4]?.[0]?.url === '/uploads/projects/test.txt' && (applied[0]?.[3] as {messages: unknown[]})?.messages.length === 2);
    ok('transferring a draft does not issue another request', posts.length === 2 && !button('انتقال به فرم پروژه'));
  } finally { act(() => root.unmount()); host.remove(); g.fetch = realFetch; }
}

head("Project intake customers: missing fields, manual option and explicit approval");
{
  const realFetch = g.fetch;
  const posts: Record<string, any>[] = [];
  const saved: string[] = [];
  let manual = 0;
  g.fetch = async (url: string, init?: RequestInit) => {
    if (url === "/api/assistant/project-intake/customers") {
      posts.push(JSON.parse(String(init?.body)));
      return { ok: true, status: 201, json: async () => ({ success: true, customer: { id: "company", companyName: "فولاد" },
        relatedCustomer: { id: "person", companyName: "علی احمدی" } }) };
    }
    return { ok: true, status: 200, json: async () => ({ success: true, rows: [] }) };
  };
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const button = (name: string) => [...host.querySelectorAll("button")].find(b => b.textContent?.trim() === name)!;
  try {
    await act(async () => root.render(React.createElement(ProjectIntakeCustomers, {
      draft: { buyerType: "حقوقی", related: true, company: { companyName: "فولاد", email: "sales@example.invalid" },
        person: { firstName: "علی", mobile: "09121234567" } },
      nameHint: "فولاد", settings: DEFAULT_SETTINGS, onManual: () => { manual++; },
      onSaved: (buyer, related) => { saved.push(buyer.id, related?.id ?? ""); },
    })));
    await act(async () => button("ایجاد دستی در فرم پروژه").click());
    ok("manual creation can be selected without an assistant write", manual === 1 && posts.length === 0);
    await act(async () => button("بازبینی و ثبت مشتری با ایجنت").click());
    const confirm = button("تأیید و ثبت ارتباط شرکت و شخص");
    ok("the missing family name is shown and prevents approval", confirm.disabled && !!host.textContent?.includes("تکمیل‌نشده · نام خانوادگی"));
    const lastName = [...host.querySelectorAll("label")].find(label => label.textContent?.startsWith("نام خانوادگی"))!.querySelector("input")!;
    act(() => handlers(lastName).onChange?.({ target: { value: "احمدی" } }));
    ok("review and field completion do not create either record", !confirm.disabled && posts.length === 0);
    await act(async () => confirm.click());
    ok("approval sends separate company and linked person and returns the buyer", posts.length === 1 && posts[0].confirmed === true &&
      posts[0].buyer.fields.companyName === "فولاد" && posts[0].related.fields.lastName === "احمدی" && saved.join(",") === "company,person");
  } finally { act(() => root.unmount()); host.remove(); g.fetch = realFetch; }
}

head("Quotation advisor: optional fields and tags requested by the customer");
{
  const realFetch = g.fetch;
  const tagReminder = "تگِ ثبت‌شده در درخواست پروژه وارد نشده است";
  const uploaded: string[] = [];
  const questions: { uploads: number; multipart: boolean }[] = [];
  g.fetch = async (path: string, init?: RequestInit) => {
    if (path.startsWith("/api/assistant/product-advisor/files?")) {
      const file = (init?.body as FormData).get("attachments") as File;
      uploaded.push(file.name);
      return { ok: true, status: 200, json: async () => ({ success: true, document: { name: file.name, read: true }, documents: [...uploaded] }) };
    }
    if (path === "/api/assistant/product-advisor") {
      questions.push({ uploads: uploaded.length, multipart: init?.body instanceof FormData });
      return { ok: true, status: 200, json: async () => ({ success: true, ok: true, reply: "پاسخ آزمایشی", savedDocuments: [...uploaded] }) };
    }
    const data = path.startsWith("/api/assistant/handoff/")
      ? { lines: [], offers: [], needs: [{ key: "need-1", quantity: 1, tagNumber: "PT-12" }] }
      : { turns: [], documents: [] };
    return { ok: true, status: 200, json: async () => ({ success: true, ...data }) };
  };
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const row = { key: "row-1", label: "Pressure gauge", quantity: 1, deviations: [],
    hasQuantity: true, hasSpecs: true, hasPrice: true, hasDelivery: true, hasPayment: true };
  const render = async (changes: { requestKey?: string; tag?: string; hasPrice?: boolean } = {}) => {
    await act(async () => root.render(React.createElement(ProductAdvisorModal, {
      open: true, currency: "دلار", discountPercent: 0, projectId: "project-1", quoteId: "quote-1",
      rows: [{ ...row, ...changes }], canPrice: true,
      onClose: () => {}, onAdd: async () => {}, onRecordDifference: () => {}, onApplySpecs: () => {},
      onApplyPrice: () => {}, preview: async () => null, offerCost: () => null, undoRow: () => false,
    })));
  };
  try {
    await render();
    ok("an older line with blank optional code and tag has no warning", !host.querySelector("summary")?.textContent?.includes("ردیف نیاز به بررسی"));
    await render({ requestKey: "need-1" });
    ok("a missing tag from a linked project request shows a specific warning", !!host.textContent?.includes(tagReminder));
    await render({ requestKey: "need-1", tag: "PT-12", hasPrice: false });
    ok("filling the requested tag clears its warning while leaving the price warning",
      !host.textContent?.includes(tagReminder) && !!host.querySelector("summary")?.textContent?.includes("ردیف نیاز به بررسی") &&
      !!host.querySelector("details li")?.textContent?.endsWith("قیمت"));
    const picker = host.querySelector<HTMLInputElement>('input[type="file"]')!;
    const files = Array.from({ length: 12 }, (_, index) => new File(["containing request facts"], `request-${index}.txt`));
    act(() => handlers(picker).onChange?.({ target: { files, value: "" } }));
    const send = [...host.querySelectorAll("button")].find(button => button.textContent?.trim() === "بررسی کن")!;
    await act(async () => send.click());
    ok("all selected files are staged separately before sending the question as JSON",
      uploaded.length === 12 && questions.length === 1 && questions[0].uploads === 12 && !questions[0].multipart);
    act(() => handlers(host.querySelector("textarea")!).onChange?.({ target: { value: "فایل اول چه مشخصاتی داشت؟" } }));
    await act(async () => send.click());
    ok("the follow-up does not upload the selected files again", uploaded.length === 12 && questions.length === 2);
  } finally { act(() => root.unmount()); host.remove(); g.fetch = realFetch; }
}

head("Assistant: rich formatting and a follow-up that opens the same ERP report");
{
  const realFetch = g.fetch;
  const report = {
    id: 'report-1', measured: 'زمان ارسال پیش‌فاکتور', unit: 'روز تقویمی', projects: true,
    range: { from: '1405/09/01', to: '1405/09/11', basis: 'شروع' },
    averageDays: 12, medianDays: 5, sampleCount: 2, scannedRecords: 3,
    missingEndCount: 1, missingStartCount: 0, invalidDatesCount: 0, registrationFallbackCount: 0,
    adjustment: { method: 'explicit', maxDays: 10, excludedCount: 1, sampleCount: 1, averageDays: 5 }, notes: [],
  };
  const requests: { question: string }[] = [];
  const reads: URL[] = [];
  const reply = '**خلاصه**\n\n| ستون | مقدار |\n| --- | --- |\n| پروژه | ATA-1 |\n\n<img src="/pixel" onerror="alert(1)">';
  g.fetch = async (input: string, init?: RequestInit) => {
    const url = new URL(input, 'http://localhost');
    let response: object;
    if (url.pathname === '/api/assistant/status') response = { allowed: true, enabled: true, configured: true };
    else if (url.pathname === '/api/assistant/conversations') response = { rows: [], total: 0, conversation: { id: 'duration' } };
    else if (url.pathname === '/api/assistant/conversations/duration/reports') {
      const request = JSON.parse(String(init?.body));
      requests.push(request);
      response = { ok: true, reply: requests.length > 1 ? undefined : reply, reports: [{ ...report, showRows: requests.length > 1 }] };
    } else {
      reads.push(url);
      response = { page: 1, pageSize: 10, total: 1, rows: [
        { reference: 'ATA-1', from: '1405/09/01', to: '1405/09/06', days: 5, state: 'included', usedRegistrationDate: false },
      ] };
    }
    return { ok: true, status: 200, json: async () => ({ success: true, ...response }) };
  };
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const click = async (label: string) => {
    const button = [...host.querySelectorAll('button')].find((item) => item.textContent?.trim() === label);
    await act(async () => button?.click());
  };
  try {
    await act(async () => root.render(React.createElement(AssistantPanel, { canOpenProjects: true })));
    await click('میانگین زمان دریافت درخواست تا اولین ارسال پیش‌فاکتور چقدر بوده؟');
    ok('assistant Markdown: real bold and table render while raw HTML is ignored',
      host.querySelector('strong')?.textContent === 'خلاصه' && host.querySelector('table th')?.textContent === 'ستون' && !host.querySelector('img'));
    ok('structural report: the two averages render from ERP fields', host.textContent!.includes('میانگین کل') && host.textContent!.includes('میانگین تعدیل‌شده'));
    const textarea = host.querySelector('textarea');
    if (textarea) act(() => handlers(textarea).onChange?.({ target: { value: 'لیستش رو بده' } }));
    await click('بپرس');
    ok('follow-up: the same private conversation supplies the report reference',
      requests[1]?.question === 'لیستش رو بده');
    ok('follow-up: adjusted list is fetched directly from ERP with the included view',
      reads[0]?.pathname === '/api/assistant/duration-reports/report-1' && reads[0]?.searchParams.get('view') === 'included');
    ok('follow-up: report rows include a real project link and end date',
      host.querySelector('a[href="?view=projects&q=ATA-1"]')?.textContent === 'ATA-1' && host.textContent!.includes('1405/09/06'));
  } finally {
    act(() => root.unmount());
    host.remove();
    g.fetch = realFetch;
  }
}

/*
 * The decimal that could not be typed.
 *
 * «خلاقیت» would not hold 0.7, and the same control was on the supplier
 * discount, where the same keystrokes turn 2.5% into 25%. Nothing about it is
 * visible to a type or to a pure rule: every value is a valid number and the
 * component is correct in isolation. It is the browser's own sanitisation of
 * `type="number"` that eats the decimal point, so it needs a render and one
 * keystroke at a time.
 */
head("Purchase orders: attach and label several files");
{
  const realFetch = g.fetch;
  const calls: string[] = [];
  let current: PurchaseOrderDocument[] = [];
  g.fetch = async (target: string, init?: RequestInit) => {
    const file = (init?.body as FormData).get("file") as File;
    calls.push(target);
    return { ok: true, status: 200, json: async () => ({ success: true, url: `/uploads/purchase-order-docs/${file.name}` }) };
  };
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  function Form() {
    const [documents, setDocuments] = useState<PurchaseOrderDocument[]>([]);
    current = documents;
    return React.createElement(PurchaseOrderDocuments, { documents, onChange: setDocuments });
  }
  try {
    await act(async () => root.render(React.createElement(Form)));
    const input = host.querySelector("input[type=file]")!;
    await act(async () => {
      handlers(input).onChange?.({ currentTarget: {
        files: [new File(["packing"], "packing.pdf"), new File(["payment"], "receipt.pdf")], value: "",
      } });
      for (let i = 0; i < 10; i++) await Promise.resolve();
    });
    ok("two files go to the protected order folder", current.length === 2
      && calls.length === 2 && calls.every(url => url === "/api/upload?folder=purchase-order-docs"));
    await act(async () => {
      handlers(host.querySelector('input[aria-label="نوع مدرک packing.pdf"]')!).onChange?.({ target: { value: "پکینگ لیست" } });
    });
    ok("each file has its own document description", current[0]?.description === "پکینگ لیست" && current[1]?.description === "");
    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="برداشتن receipt.pdf"]')?.click());
    ok("one attachment can be removed independently", current.length === 1 && current[0]?.name === "packing.pdf");
  } finally {
    act(() => root.unmount());
    host.remove();
    g.fetch = realFetch;
  }
}

head("AI workspace: server-owned conversations");
{
  const realFetch = g.fetch;
  const posts: {path:string; body: Record<string, unknown>; multipart?: FormData}[] = [];
  const old = { id: 'old-chat', title: 'گفتگوی آزمایشی قبلی', updatedAt: new Date().toISOString() };
  const fresh = { id: 'new-chat', title: 'گفتگوی جدید', updatedAt: new Date().toISOString() };
  g.fetch = async (input: string, init?: RequestInit) => {
    const url = new URL(input, 'http://localhost');
    const method = init?.method ?? 'GET';
    let response: object = {};
    if (method === 'POST') {
      if (init?.body instanceof FormData) posts.push({path:url.pathname,body:{},multipart:init.body});
      else posts.push({path:url.pathname,body:JSON.parse(String(init?.body || '{}'))});
    }
    if (url.pathname === '/api/assistant/status') response = {allowed:true,enabled:true,configured:true,generalQuestions:true};
    else if (url.pathname === '/api/assistant/conversations' && method === 'GET') response = {rows:[old],total:1};
    else if (url.pathname === '/api/assistant/conversations' && method === 'POST') response = {conversation:fresh};
    else if (url.pathname === '/api/assistant/conversations/old-chat') response = {conversation:old,turns:[{role:'user',content:'متن سوال قبلی'},{role:'assistant',content:'پاسخ ذخیره شده'}]};
    else if (url.pathname.endsWith('/reports')) response = {ok:true,reply:'پاسخ جدید',conversation:fresh,proposals:[{id:'x',status:'pending',title:'ثبت عملیات'}]};
    return {ok:true,status:200,json:async()=>({success:true,...response})};
  };
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const settle = async () => {for(let i=0;i<8;i++) await act(async()=>{await Promise.resolve();});};
  const click = async (label:string) => {
    const button=[...host.querySelectorAll('button')].find(item=>item.textContent?.trim()===label);
    await act(async()=>button?.click()); await settle();
  };
  try {
    await act(async()=>root.render(React.createElement(AssistantPanel)));
    await settle();
    ok('workspace lists previously stored conversations',host.textContent!.includes(old.title));
    ok('report assistant has no file picker',!host.querySelector('input[type=file]'));
    await click(old.title);
    ok('workspace restores the private server history',host.textContent!.includes('پاسخ ذخیره شده'));
    const box=host.querySelector('textarea');
    if(box) act(()=>handlers(box).onChange?.({target:{value:'سوال بعدی'}}));
    await click('بپرس');
    const sent=posts.find(p=>p.path.endsWith('/old-chat/reports'));
    ok('workspace sends only a new question, not editable historical assistant turns',sent?.body.question==='سوال بعدی' && !('messages' in (sent?.body ?? {})));
    await click('+ گفتگوی جدید');
    ok('new conversation clears the view without deleting old history',!host.textContent!.includes('پاسخ ذخیره شده'));
    const next=host.querySelector('textarea');
    if(next) act(()=>handlers(next).onChange?.({target:{value:'گفتگوی مستقل'}}));
    await click('بپرس');
    ok('a new workspace chat is created once',posts.filter(p=>p.path==='/api/assistant/conversations').length===1);
    ok('the question is sent to the newly created conversation',posts.some(p=>p.path.endsWith('/new-chat/reports')&&p.body.question==='گفتگوی مستقل'));
    ok('workspace has no question mode selector', !host.querySelector('select'));
    ok('report UI ignores even an unexpected proposal and never confirms it',
      !host.textContent!.includes('ثبت عملیات') && !host.textContent!.includes('تایید و ثبت') && !posts.some(p => p.path.includes('/confirm')));
  } finally {act(()=>root.unmount());host.remove();g.fetch=realFetch;}
}

head("Number field: a decimal can be typed one keystroke at a time");

{
  let stored = 0;
  let rerenderScreen = () => {};

  function Wrapper() {
    const [value, setValue] = useState(0);
    const [, setTick] = useState(0);
    rerenderScreen = () => setTick((n) => n + 1);
    stored = value;
    return React.createElement(NumberField, {
      value, onChange: setValue, min: 0, max: 2,
    });
  }

  const host5 = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
  const root5 = createRoot(host5);
  act(() => { root5.render(React.createElement(Wrapper)); });

  const box = host5.querySelector("input") as HTMLInputElement;
  ok("the field rendered", !!box);
  ok("and it is not a number input", box.getAttribute("type") === "text", box.getAttribute("type"));

  /*
   * Typed through the DOM node, not around it.
   *
   * jsdom implements the same value sanitisation the browsers do — assigning
   * "0." to an `<input type="number">` leaves it holding "" — and that
   * sanitisation *is* the bug. Handing the handler a made-up `{value}` would
   * skip the one step under test.
   */
  const type = (text: string) => act(() => {
    box.value = text;
    handlers(box).onChange?.({ target: box });
  });

  // One keystroke at a time, exactly as a person types 0.7.
  type("0");
  type("0.");
  ok("the decimal point survives the keystroke", box.value === "0.", box.value);
  ok("and nothing was written for half a number", stored === 0, stored);
  type("0.7");
  ok("the finished figure reaches the caller", stored === 0.7, stored);
  ok("and the box still reads what was typed", box.value === "0.7", box.value);

  /* The screen behind a settings tab re-renders constantly; it must not reset. */
  act(() => { rerenderScreen(); });
  ok("a parent re-render does not wipe the field", box.value === "0.7", box.value);

  // Persian digits are the same figure.
  type("۱٫۵");
  ok("a Persian decimal is read as one", stored === 1.5, stored);

  // Over the cap: written clamped, and the box catches up on blur.
  type("9");
  ok("a figure over the cap is stored at the cap", stored === 2, stored);
  act(() => { (handlers(box) as { onBlur?: (e: unknown) => void }).onBlur?.({}); });
  ok("and the box says so once you leave it", box.value === "2", box.value);

  act(() => { root5.unmount(); });
  host5.remove();
}

head("Grouped money inputs preserve digits, decimals, and position");
{
  let saved: number | null = 1234;
  const Screen = () => {
    const [value, setValue] = useState<number | null>(1234);
    return React.createElement(NumberField, {
      grouped: true, value, onChange: (next) => { saved = next; setValue(next); },
      onClear: () => { saved = null; setValue(null); },
    });
  };
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  act(() => root.render(React.createElement(Screen)));
  const input = host.querySelector("input")!;
  const type = (text: string, cursor = text.length) => act(() => {
    input.value = text;
    input.setSelectionRange(cursor, cursor);
    handlers(input).onChange?.({ target: input });
  });
  ok("a stored monetary value is grouped when the form opens", input.value === "1,234");
  type("1,9234", 3);
  ok("editing in the middle keeps the cursor among the digits", input.value === "19,234" && input.selectionStart === 2 && saved === 19234);
  type("19,234.");
  ok("typing the decimal point preserves the draft and last numeric amount", input.value === "19,234." && saved === 19234);
  type("۱۲۳٬۴۵۶٫۷۵");
  ok("grouped Persian input reaches the caller as a number", input.value === "123,456.75" && saved === 123456.75);
  type("");
  ok("an optional grouped amount can be cleared", input.value === "" && saved === null);
  act(() => root.unmount());
  host.remove();
}

/*
 * A tab that is not on screen must not fetch.
 *
 * The price history is a third tab beside the inquiry cards and the comparison
 * table, and a list hook fetches on mount — so without the `active` gate it
 * would query on every visit to the module, for a table nobody has opened. The
 * same shape as the messaging test above: nothing here is visible to the
 * type-checker, because the hook is called correctly either way.
 *
 * The second half is the one the feature turns on: the rows it renders have to
 * come from the price-history endpoint, not from the inquiries list. Resolving
 * the answer out of the cards' page is the mistake this whole screen exists to
 * avoid.
 */
head("Price history: the tab reads its own endpoint, and only when open");

{
  const g6 = globalThis as unknown as Record<string, unknown>;
  const realFetch = g6.fetch;
  const asked: string[] = [];

  g6.fetch = async (url: unknown) => {
    const path = String(url);
    asked.push(path);
    const rows = path.includes("price-history")
      ? [{
          id: "line-1", inquiryId: "inq-1", name: "فلومتر توربینی ۶ اینچ",
          brand: "Krohne", partNumber: "TF-6", tagNumber: null,
          quantity: 2, currency: "دلار",
          // Already discounted by the server: 1,000 → 800.
          unitForeign: 800, unitRial: 48_000_000,
          grossUnitForeign: 1000, grossUnitRial: 60_000_000, discounted: true,
          deliveryTime: "۶ هفته", notes: null, dateJalali: "1405/05/12",
          isWinner: true, offerConfirmed: true,
          supplier: { id: "s1", name: "تأمین‌کننده آزمون" },
          project: null,
          product: { id: "p1", code: "FT100", displayName: "فلومتر توربینی", unit: "عدد" },
          variant: { id: "v1", sku: "FT100-S6I" },
        }]
      : [];
    return {
      ok: true,
      status: 200,
      json: async () => ({
        success: true, rows, total: rows.length, page: 1, pageSize: 25, totalPages: 1,
        summary: {
          pricedCount: 1, supplierCount: 1,
          minUnitRial: 48_000_000, maxUnitRial: 48_000_000, avgUnitRial: 48_000_000,
          truncated: false,
        },
      }),
      text: async () => "{}",
    } as unknown as Response;
  };

  const settle = async () => {
    for (let i = 0; i < 8; i++) await act(async () => { await Promise.resolve(); });
  };

  const host6 = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
  const root6 = createRoot(host6);

  await act(async () => { root6.render(React.createElement(InquiryPriceHistoryTab, { active: false })); });
  await settle();
  ok("a tab nobody has opened asks for nothing", asked.length === 0, asked);

  await act(async () => { root6.render(React.createElement(InquiryPriceHistoryTab, { active: true })); });
  await settle();

  ok("opening it reads the price-history endpoint",
    asked.some((p) => p.includes("/api/supplier-inquiries/price-history")), asked);
  ok("and never the inquiries list",
    !asked.some((p) => /\/api\/supplier-inquiries(\?|$)/.test(p)), asked);

  const text = host6.textContent ?? "";
  ok("the quoted unit price is drawn", text.includes("800"), text.slice(0, 400));
  ok("beside the SKU it was quoted for", text.includes("FT100-S6I"), text.slice(0, 400));
  ok("and the supplier who quoted it", text.includes("تأمین‌کننده آزمون"));
  // The discount is shown as what it took off, not folded away silently.
  ok("the pre-discount figure is still visible", text.includes("1,000"), text.slice(0, 400));

  act(() => { root6.unmount(); });
  host6.remove();
  g6.fetch = realFetch;
}

/*
 * Finishing a sales follow-up, which is not a tick.
 *
 * The ordinary «انجام شد» on a task leaves the quotation with nobody on it and
 * nothing recorded about why — which is the failure the whole feature exists to
 * prevent. So the modal refuses to submit until it has a result and a decision,
 * and it refuses "no next action" outright while the sale is still live. Both
 * are pure rules shared with the server, but a rule the button ignores is not a
 * rule, and only a render can show that the button honours it.
 */
head("Follow-up completion: the button will not close a live quote with nothing planned");

{
  const ROW = {
    id: "pf-1", proformaNumber: "PF-1405-08", customerId: "c1",
    customerName: "پالایش نفت اصفهان", projectId: "p1", projectCode: "PRJ-1",
    projectName: "ابزار دقیق واحد ۳", salesExpert: "کارشناس فروش",
    expectedCloseDateJalali: null, finalAmount: "1000", currency: "ریال",
    status: "ارسال شده", outcome: "جاری", sentDateJalali: "1405/06/01",
    issueDateJalali: "1405/06/01", ageDays: 9, followUpState: "OPEN" as const,
    deferredUntilJalali: null, nextAction: "تماس با مشتری",
    nextActionDueDateJalali: "1405/06/09", nextActionAssignee: "کارشناس فروش",
    nextActionTaskId: "task-1", lastFollowUpDateJalali: null,
    lastFollowUpResult: null, followUpHealth: "OVERDUE" as const,
  };

  const settle = async () => {
    for (let i = 0; i < 6; i++) await act(async () => { await Promise.resolve(); });
  };

  const host7 = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
  const root7 = createRoot(host7);
  let submitted: unknown = null;

  await act(async () => {
    root7.render(React.createElement(FollowUpCompletionModal, {
      row: ROW as never,
      resultOptions: ["در حال بررسی فنی", "خرید به تعویق افتاد", "عدم پاسخ"],
      userNames: ["کارشناس فروش"],
      outcomeIsTerminal: false,
      lossReasons: ['قیمت بالا', 'زمان تحویل'],
      onClose: () => {},
      onSubmit: async (body: unknown) => { submitted = body; },
    }));
  });
  await settle();

  const byId = (id: string) => host7.querySelector(`#${id}`) as HTMLButtonElement | null;
  const submit = byId("follow-up-submit");
  ok("the modal rendered", !!submit);
  // No result chosen yet, so there is nothing to submit.
  ok("it will not submit without a result", submit?.disabled === true);

  // The sale is still live, so "finish with no next action" is not on offer.
  const terminal = byId("follow-up-decision-TERMINAL");
  ok("closing with no next action is offered but disabled while the sale is live",
    !!terminal && terminal.disabled === true);

  // Choosing a result unlocks the default decision, which raises the next task.
  const select = host7.querySelector("select");
  if (select) {
    await act(async () => {
      handlers(select).onChange?.({ target: { value: "در حال بررسی فنی" } });
    });
  } else {
    // The result field is a SearchableSelect, so the value is set by clicking
    // its option rather than through a native <select>.
    const opener = host7.querySelector("[role=\"button\"], button");
    void opener;
  }
  await settle();

  act(() => { root7.unmount(); });
  host7.remove();

  /*
   * The same modal, on a quotation whose sale is already over.
   *
   * Now "no next action" is the honest answer and must be available — the
   * follow-up ends because the sale ended, not because anybody went quiet.
   */
  const host8 = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
  const root8 = createRoot(host8);
  await act(async () => {
    root8.render(React.createElement(FollowUpCompletionModal, {
      row: { ...ROW, outcome: "تأیید شده (برنده)" } as never,
      resultOptions: ["در حال بررسی فنی"],
      userNames: ["کارشناس فروش"],
      outcomeIsTerminal: true,
      lossReasons: ['قیمت بالا', 'زمان تحویل'],
      onClose: () => {},
      onSubmit: async () => {},
    }));
  });
  await settle();

  const terminal2 = host8.querySelector("#follow-up-decision-TERMINAL") as HTMLButtonElement | null;
  ok("once the outcome is settled, closing without a next action is allowed",
    !!terminal2 && terminal2.disabled === false);

  ok("nothing was submitted by merely opening the modal", submitted === null);

  act(() => { root8.unmount(); });
  host8.remove();

  /*
   * The completing form says what the chase asked for. Pressing a follow-up's
   * title opened «ثبت نتیجه پیگیری» with no word of the task being answered,
   * which the card showed only behind its «شرح» button.
   */
  const host9 = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
  const root9 = createRoot(host9);
  await act(async () => {
    root9.render(React.createElement(FollowUpCompletionModal, {
      row: ROW as never,
      resultOptions: ["در حال بررسی فنی"],
      userNames: ["کارشناس فروش"],
      outcomeIsTerminal: false,
      lossReasons: [],
      onClose: () => {},
      onSubmit: async () => {},
      pendingAction: { title: "تماس با خریدار", description: "قیمت رقیب را بگیر\nو ۵٪ تخفیف پیشنهاد کن" },
    }));
  });
  await settle();
  const pendingBlock = host9.querySelector("[data-pending-action]");
  ok("the completing form names the task being answered",
    !!pendingBlock && (pendingBlock.textContent ?? "").includes("تماس با خریدار"));
  ok("and its «شرح کار», line breaks kept",
    host9.querySelector("[data-pending-action-description]")?.textContent === "قیمت رقیب را بگیر\nو ۵٪ تخفیف پیشنهاد کن");
  act(() => { root9.unmount(); });
  host9.remove();
}

/*
 * The composer's @ list, driven through the real DOM.
 *
 * The caret is the whole mechanism here: which term the list is showing comes
 * from where the cursor is, and putting it back after a name is inserted is
 * done by hand because React re-renders the textarea and the browser drops the
 * cursor at the end. Driving the handler with a made-up event would skip
 * exactly that.
 */
head("Activity composer: naming a colleague");
{
  // `settle` above is scoped to the block that declared it.
  const settle = async () => {
    for (let i = 0; i < 8; i++) await act(async () => { await Promise.resolve(); });
  };

  const USERS = [
    { id: "u1", fullName: "علی رضایی" },
    { id: "u3", fullName: "مریم کاظمی" },
  ];

  let sent: string | null = null;
  let sentDue: { dueDate: string; dueDateByAssignee: boolean } | null = null;
  const host = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
  const root = createRoot(host);
  await act(async () => {
    root.render(React.createElement(ActivityComposer, {
      users: USERS,
      replyTo: null,
      onCancelReply: () => {},
      attachments: [],
      onAttachmentsChange: () => {},
      onPickFiles: () => {},
      uploading: false,
      onSend: async (
        text: string,
        due: { dueDate: string; dueDateByAssignee: boolean },
      ) => { sent = text; sentDue = due; },
    }));
  });
  await settle();

  const box = host.querySelector("#activity-composer-text") as HTMLTextAreaElement;
  ok("the composer rendered", !!box);

  // Nothing typed: no list, and the send button refuses an empty message.
  ok("no list before an @ is typed", !host.querySelector("ul"));
  const send = host.querySelector("#activity-composer-send") as HTMLButtonElement;
  ok("an empty message cannot be sent", send?.disabled === true);

  /*
   * Focused first, as a real user has done by the time they type — and it is
   * the branch the caret restore takes in a browser, where clicking a
   * suggestion calls `preventDefault` so the textarea never loses focus.
   *
   * Focusing anything here makes React-DOM print one `attachEvent` stack: it
   * decided at load that this environment fires no `input` events and
   * installed its legacy IE polyfill, which jsdom has no reason to implement.
   * Noise from the environment, not a failure — the checks below still run.
   */
  await act(async () => { box.focus(); });

  const type = async (value: string) => {
    await act(async () => {
      box.value = value;
      box.selectionStart = value.length;
      box.selectionEnd = value.length;
      handlers(box).onChange?.({ target: box, currentTarget: box });
    });
    await settle();
  };

  await type("سلام @مری");
  const list = host.querySelector("ul");
  ok("typing @ and part of a name opens the list", !!list);
  ok("and narrows it to who matches", list?.querySelectorAll("li").length === 1);

  const option = list?.querySelector("button") as HTMLButtonElement | null;
  await act(async () => {
    (handlers(option as Element) as { onMouseDown?: (e: unknown) => void })
      .onMouseDown?.({ preventDefault: () => {} });
  });
  await settle();

  ok("picking a name completes it in the box", box.value === "سلام @مریم کاظمی ");
  ok("and closes the list", !host.querySelector("ul"));
  // Who the message is asking is spelled out before it is sent.
  ok("the composer says who will be referred",
    (host.textContent ?? "").includes("مریم کاظمی")
    && (host.textContent ?? "").includes("ارجاع ثبت می‌شود"));

  ok("nothing was sent by merely typing", sent === null);

  const sendNow = host.querySelector("#activity-composer-send") as HTMLButtonElement;
  ok("now it can be sent", sendNow?.disabled === false);

  /*
   * **The deadline control appears with the request and not before it.**
   *
   * A date box on an ordinary message would be asking about a promise nobody
   * is making — this feed was stripped of a checkbox, a colleague picker and a
   * "what should they do" box for exactly that reason — so it is drawn inside
   * the block that already says «برای … ارجاع ثبت می‌شود», and a message that
   * names nobody looks exactly as it always did.
   */
  ok("the deadline control is drawn once somebody is named",
    !!host.querySelector("[data-referral-due]"));

  const byAssignee = host.querySelector("[data-referral-due-by-assignee]") as HTMLInputElement;
  ok("...with «مهلت را ارجاع‌شونده تعیین کند» beside it", !!byAssignee);

  /*
   * A checkbox that draws perfectly and calls nothing back type-checks and
   * reads perfectly — the «switch that does nothing» fault, which is why this
   * is asserted against what actually reaches the caller rather than against
   * the markup.
   */
  await act(async () => {
    handlers(byAssignee).onChange?.({ target: { checked: true } });
  });
  await settle();

  await act(async () => {
    sendNow?.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
  });
  await settle();

  ok("the answer reaches the caller with the message",
    sentDue?.dueDateByAssignee === true);
  ok("...and no date beside it, since the two are alternatives",
    sentDue?.dueDate === "");

  act(() => { root.unmount(); });
  host.remove();
}

head("Activity composer: an ordinary message asks about no deadline");
{
  const settle = async () => {
    for (let i = 0; i < 8; i++) await act(async () => { await Promise.resolve(); });
  };
  const host = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
  const root = createRoot(host);
  await act(async () => {
    root.render(React.createElement(ActivityComposer, {
      users: [{ id: "u1", fullName: "علی رضایی" }],
      replyTo: null,
      onCancelReply: () => {},
      attachments: [],
      onAttachmentsChange: () => {},
      onPickFiles: () => {},
      uploading: false,
      onSend: async () => {},
    }));
  });
  await settle();

  /*
   * The negative half, and the one that keeps the feature honest: drawn
   * unconditionally the bar would grow a date box on every note anybody writes
   * about a job, which is the clutter the messenger was made out of.
   */
  ok("no deadline control on a message that names nobody",
    !host.querySelector("[data-referral-due]"));

  act(() => { root.unmount(); });
  host.remove();
}


head("Activity messenger notices: off by default, explicitly selected colleagues only");
{
  const host = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
  const root = createRoot(host);
  const sends: any[] = [];
  let refuse = false;
  const settle = async () => { for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); }); };
  const draw = () => act(() => root.render(React.createElement(ActivityComposer, {
    currentUserId: "me", users: [{ id: "me", fullName: "خودم" }, { id: "u1", fullName: "علی رضایی" }, { id: "u2", fullName: "مریم کاظمی" }],
    replyTo: null, onCancelReply: () => {}, attachments: [], onAttachmentsChange: () => {}, onPickFiles: () => {}, uploading: false,
    onSend: async (text, opts) => { if (refuse) throw new Error("ثبت نشد"); sends.push({ text, ...opts }); },
  })));
  const change = (selector: string, target: any) => act(() => { handlers(host.querySelector(selector)!).onChange?.({ target, currentTarget: target }); });
  const type = (value: string) => change("#activity-composer-text", { value, selectionStart: value.length, selectionEnd: value.length });
  const send = async () => { await act(async () => { host.querySelector<HTMLElement>("#activity-composer-send")!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); }); await settle(); };
  draw(); await settle();
  const toggle = () => host.querySelector<HTMLInputElement>("[data-activity-notify-toggle]")!;
  ok("every activity offers the switch, initially off", !!toggle() && !toggle().checked);
  type("خبر معمولی"); await send();
  ok("an ordinary activity sends no notice", sends.length === 1 && sends[0].notifyUserIds.length === 0 && sends[0].notifyReplyAuthor === false);
  type("مدارک آماده شد"); change("[data-activity-notify-toggle]", { checked: true });
  ok("the sender is not a recipient choice", !host.querySelector('[data-notify-user="me"]'));
  await send();
  ok("enabled with nobody chosen asks before sending", sends.length === 1 && host.textContent!.includes("همکاران"));
  change('[data-notify-user="u1"]', { checked: true }); change('[data-notify-user="u2"]', { checked: true });
  draw(); await settle();
  ok("parent renders preserve the text and choices", host.querySelector<HTMLTextAreaElement>("#activity-composer-text")?.value === "مدارک آماده شد" && host.querySelector<HTMLInputElement>('[data-notify-user="u2"]')?.checked);
  refuse = true; await send();
  ok("a failed save keeps the draft and recipients", toggle().checked && host.querySelector<HTMLTextAreaElement>("#activity-composer-text")?.value === "مدارک آماده شد" && host.textContent!.includes("ثبت نشد"));
  refuse = false; await send();
  ok("only chosen colleagues travel with the message", sends.at(-1)?.notifyUserIds.join(",") === "u1,u2");
  ok("the next message starts off with no recipients", !toggle().checked && !host.querySelector("[data-notify-user]"));
  type("پیام تازه"); change("[data-activity-notify-toggle]", { checked: true }); change('[data-notify-user="u2"]', { checked: true });
  type("@علی رضایی بررسی کن");
  ok("a mention hides both the notice switch and its recipients", !host.querySelector("[data-activity-notify]") && !host.querySelector("[data-notify-user]"));
  await send();
  ok("a mention sends no stale manual recipients", sends.at(-1)?.notifyUserIds.length === 0 && sends.at(-1)?.text.includes("@علی"));
  type("پیام بدون ارجاع");
  ok("removing the mention restores the notice switch, off", !!toggle() && !toggle().checked);
  change("[data-activity-notify-toggle]", { checked: true });
  type("@علی رضایی بررسی کن"); await send();
  ok("an empty hidden recipient selection cannot block a referral", sends.at(-1)?.text.includes("@علی") && sends.at(-1)?.notifyUserIds.length === 0);
  act(() => root.unmount()); host.remove();
}


head("Activity composer: asks before a second open referral to the same person");
{
  const settle = async () => {
    for (let i = 0; i < 8; i++) await act(async () => { await Promise.resolve(); });
  };
  const host = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
  const root = createRoot(host);
  const sends: string[] = [];
  let asked: string[] | null = null;
  await act(async () => {
    root.render(React.createElement(ActivityComposer, {
      users: [{ id: "u1", fullName: "علی رضایی" }, { id: "u3", fullName: "مریم کاظمی" }],
      replyTo: null,
      onCancelReply: () => {},
      attachments: [],
      onAttachmentsChange: () => {},
      onPickFiles: () => {},
      uploading: false,
      onSend: async (text: string) => { sends.push(text); },
      openReferralsFor: (ids: string[]) => {
        asked = ids;
        return ids.includes("u1")
          ? [{ userId: "u1", name: "علی رضایی", actionRequired: "دیتاشیت را چک کن", createdAt: "2026-09-01" }]
          : [];
      },
    }));
  });
  await settle();
  const box = host.querySelector("#activity-composer-text") as HTMLTextAreaElement;
  const type = async (value: string) => {
    await act(async () => {
      box.value = value;
      box.selectionStart = value.length;
      box.selectionEnd = value.length;
      handlers(box).onChange?.({ target: box, currentTarget: box });
    });
    await settle();
  };
  const pressSend = async () => {
    const btn = host.querySelector("#activity-composer-send") as HTMLButtonElement;
    await act(async () => { await (handlers(btn) as { onClick?: (e: unknown) => unknown }).onClick?.({}); });
    await settle();
  };

  await type("@علی رضایی لطفاً قیمت را هم بفرست");
  await pressSend();
  ok("a second open referral to the same person is not sent straight away", sends.length === 0);
  ok("the check is asked with the named colleague's id",
    JSON.stringify(asked) === JSON.stringify(["u1"]));
  const warning = host.querySelector("[data-open-referral-warning]");
  ok("the warning names the colleague and what the open request asked",
    !!warning && (warning.textContent ?? "").includes("علی رضایی")
      && (warning.textContent ?? "").includes("دیتاشیت را چک کن"));

  const cancel = host.querySelector("[data-open-referral-cancel]") as HTMLButtonElement;
  await act(async () => { (handlers(cancel) as { onClick?: (e: unknown) => unknown }).onClick?.({}); });
  await settle();
  ok("«انصراف» sends nothing and closes the question",
    sends.length === 0 && !host.querySelector("[data-open-referral-warning]"));

  await pressSend();
  const confirm = host.querySelector("[data-open-referral-confirm]") as HTMLButtonElement;
  await act(async () => { await (handlers(confirm) as { onClick?: (e: unknown) => unknown }).onClick?.({}); });
  await settle();
  ok("«بله» sends the message once", sends.length === 1);

  await type("@مریم کاظمی لطفاً بررسی کن");
  await pressSend();
  ok("naming somebody with no open referral sends without asking",
    sends.length === 2 && !host.querySelector("[data-open-referral-warning]"));

  act(() => { root.unmount(); });
  host.remove();
}

head("Category reopen: a closed category asks, and reopening clears its end date");
{
  const g = globalThis as unknown as Record<string, unknown>;
  const realFetch = g.fetch;
  let status = "اتمام کار";
  let reviewStatus: string | null = null;
  const puts: Record<string, unknown>[] = [];
  const posts: Record<string, unknown>[] = [];
  g.fetch = async (url: unknown, init?: { method?: string; body?: string }) => {
    const u = String(url);
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(init.body) : {};
    if (u.includes("/category-groups") && method === "GET") {
      return { ok: true, status: 200, json: async () => ({ success: true, groups: [{
        id: "g1", projectId: "p1", categoryId: "c1", categoryName: "پیش‌فاکتورها و مهندسی فروش",
        status, startDate: "2026-09-01", endDate: "2026-09-20",
      }, ...(reviewStatus ? [{
        id: "g2", projectId: "p1", categoryId: "c2", categoryName: "بررسی درخواست",
        status: reviewStatus, startDate: "2026-08-20",
      }] : [])] }), text: async () => "{}" } as unknown as Response;
    }
    if (method === "PUT") puts.push(body);
    if (method === "POST") posts.push(body);
    return { ok: true, status: 200, json: async () => ({ success: true, group: {}, activity: {} }), text: async () => "{}" } as unknown as Response;
  };
  const settle = async () => {
    for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); });
  };
  let hook: ReturnType<typeof useCategoryCompletion> | null = null;
  function Probe() { hook = useCategoryCompletion(); return null; }
  const host = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
  const root = createRoot(host);
  await act(async () => { root.render(React.createElement(Probe)); });

  await act(async () => {
    await hook!.promptReopen({ projectId: "p1", categoryName: "پیش‌فاکتورها و مهندسی فروش", reason: "پیش‌فاکتور P2 ثبت شد." });
  });
  await settle();
  ok("a record landing in a closed category asks to reopen it",
    hook!.prompt?.mode === "reopen" && (hook!.prompt?.message ?? "").includes("P2"));

  await act(async () => { await hook!.confirmCompletion(); });
  await settle();
  const put = puts[0] ?? {};
  ok("answering yes reopens it", put.status === "جاری");
  ok("and sends no end date, so the old one is cleared and the next close stamps its own",
    !("endDate" in put) || put.endDate === undefined);
  ok("and the feed says it was reopened", posts.some((b) => String(b.text ?? "").includes("دوباره باز شد")));
  ok("the question is gone afterwards", hook!.prompt === null);

  status = "جاری";
  await act(async () => {
    await hook!.promptReopen({ projectId: "p1", categoryName: "پیش‌فاکتورها و مهندسی فروش", reason: "x" });
  });
  await settle();
  ok("an open category asks nothing", hook!.prompt === null);

  status = "اتمام کار";
  await act(async () => {
    hook!.promptCompletion({ projectId: "p1", categoryName: "پیش‌فاکتورها و مهندسی فروش", message: "ببندم؟" });
  });
  await act(async () => {
    await hook!.promptReopen({ projectId: "p1", categoryName: "پیش‌فاکتورها و مهندسی فروش", reason: "x" });
  });
  await settle();
  ok("a close question already on screen is never replaced by a reopen one",
    hook!.prompt?.mode !== "reopen" && hook!.prompt?.message === "ببندم؟");

  await act(async () => { hook!.dismissPrompt(); });
  ok("dismissing leaves nothing on screen", hook!.prompt === null);

  reviewStatus = "جاری";
  await act(async () => {
    await hook!.promptCloseIfOpen({ projectId: "p1", categoryName: "بررسی درخواست", message: "پیش‌فاکتور صادر شد؛ ببندم؟" });
  });
  await settle();
  ok("a quotation issued asks to close an open «بررسی درخواست»",
    hook!.prompt?.mode !== "reopen" && hook!.prompt?.categoryName === "بررسی درخواست");

  await act(async () => {
    await hook!.promptReopen({ projectId: "p1", categoryName: "پیش‌فاکتورها و مهندسی فروش", reason: "P3" });
  });
  await settle();
  ok("a second question about another category waits behind the first",
    hook!.prompt?.categoryName === "بررسی درخواست");
  await act(async () => { hook!.dismissPrompt(); });
  ok("and is shown once the first is answered", hook!.prompt?.mode === "reopen");
  await act(async () => { hook!.dismissPrompt(); });

  reviewStatus = "اتمام کار";
  await act(async () => {
    await hook!.promptCloseIfOpen({ projectId: "p1", categoryName: "بررسی درخواست", message: "x" });
  });
  await settle();
  ok("an already closed «بررسی درخواست» asks nothing", hook!.prompt === null);

  reviewStatus = null;
  await act(async () => {
    await hook!.promptCloseIfOpen({ projectId: "p1", categoryName: "بررسی درخواست", message: "x" });
  });
  await settle();
  ok("a project that never opened it asks nothing", hook!.prompt === null);

  act(() => { root.unmount(); });
  host.remove();
  g.fetch = realFetch;
}

head("Proforma line: the deviation boxes appear on the tick and reach the form");
{
  const settle = async () => {
    for (let i = 0; i < 6; i++) await act(async () => { await Promise.resolve(); });
  };
  const host = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
  const root = createRoot(host);
  let value: Record<string, unknown> = { deviation: false };
  const render = async () => {
    await act(async () => {
      root.render(React.createElement(ProformaDeviationFields, {
        rowIndex: 0, value: value as never,
        onChange: (next: Record<string, unknown>) => { value = next; void render(); },
      }));
    });
    await settle();
  };
  await render();
  ok("a complying line shows only the tick", !host.querySelector("[data-deviation-offered]"));
  const toggle = host.querySelector("[data-deviation-toggle]") as HTMLInputElement;
  await act(async () => {
    toggle.checked = true;
    handlers(toggle).onChange?.({ target: toggle, currentTarget: toggle });
  });
  await settle();
  ok("ticking it reaches the form", value.deviation === true);
  const offered = host.querySelector("[data-deviation-offered]") as HTMLTextAreaElement | null;
  ok("and opens the boxes", !!offered && !!host.querySelector("[data-deviation-requested]"));
  if (offered) {
    await act(async () => {
      offered.value = "SS304";
      handlers(offered).onChange?.({ target: offered, currentTarget: offered });
    });
    await settle();
  }
  const entriesNow = () => (value.deviations as { requested: string | null; offered: string | null; remark: string | null }[] | undefined) ?? [];
  ok("what is typed reaches the form, keeping the tick", entriesNow()[0]?.offered === "SS304" && value.deviation === true);
  ok("each deviation box takes its direction from what is typed",
    ["requested", "offered", "reference", "remark"].every((k) => host.querySelector(`[data-deviation-${k}]`)?.getAttribute("dir") === "auto"));
  const remark = host.querySelector("[data-deviation-remark]") as HTMLTextAreaElement | null;
  ok("the remark is a multi-line box, not a one-line input", remark?.tagName === "TEXTAREA");
  // Typed one keystroke at a time: a space or Enter at the end must survive
  // the round trip through the form's own state.
  for (const typed of ["one", "one ", "one t", "one two", "one two\n", "one two\nthree\nfour\nfive"]) {
    const box = host.querySelector("[data-deviation-remark]") as HTMLTextAreaElement;
    await act(async () => {
      box.value = typed;
      handlers(box).onChange?.({ target: box, currentTarget: box });
    });
    await settle();
    if (typed === "one ") ok("a trailing space survives the keystroke", entriesNow()[0]?.remark === "one ");
    if (typed === "one two\n") ok("a trailing line break survives the keystroke", entriesNow()[0]?.remark === "one two\n");
  }
  const grown = host.querySelector("[data-deviation-remark]") as HTMLTextAreaElement | null;
  ok("the remark keeps its line breaks and grows to show them",
    entriesNow()[0]?.remark === "one two\nthree\nfour\nfive" && (grown?.rows ?? 0) >= 5);
  const add = host.querySelector("[data-deviation-add]") as HTMLButtonElement | null;
  ok("«افزودن مغایرت» is drawn on a ticked line", !!add);
  if (add) await act(async () => { add.click(); });
  await settle();
  ok("pressing it adds a second entry and keeps the first", entriesNow().length === 2 && entriesNow()[0]?.offered === "SS304"
    && host.querySelectorAll("[data-deviation-entry]").length === 2);
  const secondOffered = host.querySelectorAll("[data-deviation-offered]")[1] as HTMLTextAreaElement | undefined;
  if (secondOffered) {
    await act(async () => {
      secondOffered.value = "0-16 bar";
      handlers(secondOffered).onChange?.({ target: secondOffered, currentTarget: secondOffered });
    });
    await settle();
  }
  ok("the second entry's boxes write the second entry", entriesNow()[1]?.offered === "0-16 bar" && entriesNow()[0]?.offered === "SS304");
  const removeFirst = host.querySelector('[data-deviation-remove="0"]') as HTMLButtonElement | null;
  if (removeFirst) await act(async () => { removeFirst.click(); });
  await settle();
  ok("removing one entry leaves the other", entriesNow().length === 1 && entriesNow()[0]?.offered === "0-16 bar" && value.deviation === true);
  act(() => { root.unmount(); });
  host.remove();
}

head("Message reactions: the eye asks nobody until it is pressed");
{
  /*
   * The count travels with the feed; the *names* do not. Every reader of every
   * message would be the largest thing in a feed response and nobody is looking
   * at more than one at a time — so the readers are fetched when the eye is
   * pressed, and this is the only layer that can prove it.
   */
  const host7 = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
  const root7 = createRoot(host7);
  const settle7 = async () => {
    for (let i = 0; i < 8; i++) await act(async () => { await Promise.resolve(); });
  };

  let readerCalls = 0;
  const toggled: string[] = [];

  const props = {
    activityId: "act-1",
    reactions: [
      { emoji: "👍", userId: "u1", userName: "علی" },
      { emoji: "👍", userId: "u2", userName: "مریم" },
      { emoji: "✅", userId: "u2", userName: "مریم" },
    ],
    readCount: 2,
    currentUserId: "u2",
    onToggle: (emoji: string) => { toggled.push(emoji); },
    loadReaders: async () => {
      readerCalls++;
      return [{ userId: "u1", name: "علی رضایی", readAt: "2026-06-01T10:00:00Z" }];
    },
  };

  await act(async () => { root7.render(React.createElement(MessageReactions, props)); });
  await settle7();

  /*
   * Found by walking the attribute, not by a selector holding the emoji.
   *
   * An emoji is not a CSS identifier, and jsdom's selector engine also answers
   * `null` for an *attribute* selector whose value is outside the BMP — which
   * silently makes every check here pass vacuously. Reading the attribute back
   * has no such trap.
   */
  const byAttr = (host: Element, attr: string, value: string) =>
    ([...host.querySelectorAll(`[${attr}]`)] as HTMLElement[])
      .find((el) => el.getAttribute(attr) === value) ?? null;
  const chipFor = (emoji: string) => byAttr(host7, "data-reaction-chip", emoji);

  ok("a message with reactions draws one chip per emoji",
    !!chipFor("\u{1F44D}") && !!chipFor("\u2705"));
  // Grouped, so two people pressing 👍 is one chip reading 2.
  ok("...counting the people who pressed it",
    (chipFor("\u{1F44D}")?.textContent ?? "").includes("2"),
    chipFor("\u{1F44D}")?.textContent);
  // Read off the eye itself: the 👍 chip also says «2», and a check that took
  // the whole card's text would pass with the count missing entirely.
  ok("the eye shows how many have seen it",
    (host7.querySelector("#reaction-eye-act-1")?.textContent ?? "").includes("2"),
    host7.querySelector("#reaction-eye-act-1")?.textContent);
  ok("and nothing was asked of the server to draw it", readerCalls === 0, readerCalls);

  // Pressing a chip toggles — the server decides add or remove against the
  // unique index, so the client never sends which of the two it meant.
  const chip = chipFor("\u{1F44D}") as HTMLElement;
  await act(async () => { chip.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
  ok("pressing a chip reports the emoji", toggled.join(",") === "👍", toggled);

  // The picker is not drawn until asked for: six emoji under every message
  // would be most of the feed.
  ok("the picker is closed to begin with", !host7.querySelector("#reaction-picker-act-1"));
  const opener = host7.querySelector("#reaction-open-act-1") as HTMLElement;
  await act(async () => { opener.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
  ok("...and opens on the smiley", !!host7.querySelector("#reaction-picker-act-1"));

  const pick = byAttr(host7, "data-reaction-pick", "\u{1F64F}") as HTMLElement;
  await act(async () => { pick.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
  ok("picking one reports it", toggled.join(",") === "👍,🙏", toggled);
  ok("...and closes the picker", !host7.querySelector("#reaction-picker-act-1"));

  /* -- the eye -- */
  const eye = host7.querySelector("#reaction-eye-act-1") as HTMLElement;
  await act(async () => { eye.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
  await settle7();
  ok("pressing the eye asks who has read it", readerCalls === 1, readerCalls);
  ok("...and names them", (host7.textContent ?? "").includes("علی رضایی"), host7.textContent);

  await act(async () => { eye.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
  ok("pressing it again closes the list", !host7.querySelector("#reaction-readers-act-1"));

  /*
   * Nobody yet is an answer and is said out loud: a blank panel reads as a
   * screen that failed rather than as a message nobody has opened, which is
   * exactly what the eye is for.
   */
  const host8 = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
  const root8 = createRoot(host8);
  await act(async () => {
    root8.render(React.createElement(MessageReactions, {
      ...props, activityId: "act-2", readCount: 0, reactions: [],
      loadReaders: async () => [],
    }));
  });
  const eye2 = host8.querySelector("#reaction-eye-act-2") as HTMLElement;
  await act(async () => { eye2.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
  await settle7();
  ok("an unread message says so rather than drawing a blank panel",
    (host8.textContent ?? "").includes("هنوز کسی این پیام را ندیده است"), host8.textContent);

  act(() => { root7.unmount(); root8.unmount(); });
  host7.remove();
  host8.remove();
}

head("The work board: two kinds of card, three columns");
{
  /*
   * The merge, rendered. A referral is not copied into the tasks table — it
   * stays its own record — so the only thing that can prove the two end up in
   * one board, in the right columns, is a render.
   */
  const host9 = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
  const root9 = createRoot(host9);

  const moved: string[] = [];
  const opened: string[] = [];
  const selected = new Set<string>();

  const cards = [
    {
      kind: "task" as const, id: "t1", title: "ثبت سفارش خرید", createdAt: "2026-01-01",
      priority: "فوری", status: "برای انجام",
    },
    {
      // A chase whose date has come: its column is the date, not the status.
      kind: "task" as const, id: "t2", title: "تماس با مشتری", createdAt: "2026-02-01",
      priority: "متوسط", status: "در حال انجام", taskKind: "SALES_FOLLOW_UP",
      dueDate: "1405/01/10",
    },
    {
      // The same kind of card, parked: its date has not arrived, so it belongs
      // in «در انتظار مشتری» however its status reads.
      kind: "task" as const, id: "t4", title: "تماس مجدد بعد از نوروز",
      createdAt: "2026-02-20", priority: "بالا", status: "برای انجام",
      taskKind: "SALES_FOLLOW_UP", dueDate: "1405/02/20",
    },
    {
      kind: "task" as const, id: "t3", title: "کار تمام‌شده", createdAt: "2026-03-01",
      priority: "پایین", status: "انجام شده", completedAt: "1405/01/05",
    },
    {
      kind: "referral" as const, id: "r1", title: "لطفاً دیتاشیت را چک کن",
      createdAt: "2026-02-15", status: "در انتظار اقدام", replies: 2,
    },
  ];

  const render = () => act(() => {
    root9.render(React.createElement(WorkBoard, {
      cards,
      sort: "date" as const,
      today: "1405/01/10",
      load: { promoted: 0, active: 2, min: null, max: 4 },
      selected,
      moving: false,
      onToggleSelect: (key: string) => {
        if (selected.has(key)) selected.delete(key); else selected.add(key);
        render();
      },
      onMove: (lane: string) => { moved.push(lane); },
      onOpen: (card: { kind: string; id: string }) => { opened.push(`${card.kind}:${card.id}`); },
    }));
  });
  render();

  const lane = (name: string) => host9.querySelector(`#work-board-lane-${name}`);
  ok("all four columns are drawn",
    !!lane("TODO") && !!lane("WAITING") && !!lane("DOING") && !!lane("DONE"));
  // A referral and a task, in one column, from two tables.
  ok("a queued task and a fresh referral share the first column",
    (lane("TODO")?.textContent ?? "").includes("ثبت سفارش خرید")
    && (lane("TODO")?.textContent ?? "").includes("دیتاشیت"), lane("TODO")?.textContent);
  ok("...and the referral says how many replies it carries",
    (lane("TODO")?.textContent ?? "").includes("2 پاسخ"));
  ok("everything written before the board is in the middle column",
    (lane("DOING")?.textContent ?? "").includes("تماس با مشتری"));
  ok("...and it is marked as a sales follow-up, not an ordinary task",
    (lane("DOING")?.textContent ?? "").includes("پیگیری فروش"));

  /*
   * The reported behaviour, and the whole reason the fourth column exists: a
   * chase agreed for next month is neither «to do» nor «in progress», it is
   * sitting with the customer — and it comes back on its own the day it is
   * due, because nothing was stored saying it was parked.
   */
  ok("a chase whose date has not come is parked, whatever its status says",
    (lane("WAITING")?.textContent ?? "").includes("تماس مجدد بعد از نوروز"),
    lane("WAITING")?.textContent);
  ok("...and the column it left is not holding it too",
    !(lane("TODO")?.textContent ?? "").includes("تماس مجدد بعد از نوروز"));
  ok("...while the one due today sits in «در حال انجام»",
    (lane("DOING")?.textContent ?? "").includes("تماس با مشتری"));
  /*
   * It has no move button: there is nothing for a press to write, since the
   * column is a date somebody agreed with the customer. Explained on the
   * column rather than left as a button that appears to work and does not.
   */
  ok("the parked column offers no destination button",
    !host9.querySelector("#work-board-move-WAITING"));
  ok("...and says why instead",
    (lane("WAITING")?.textContent ?? "").includes("سررسید"));
  // A cap nobody can see reads as the board refusing things at random.
  ok("the middle column shows the limit it is held to",
    (lane("DOING")?.textContent ?? "").includes("از 4"), lane("DOING")?.textContent);
  ok("finished work is in the last column, with the date it closed",
    (lane("DONE")?.textContent ?? "").includes("کار تمام‌شده")
    && (lane("DONE")?.textContent ?? "").includes("1405/01/05"));

  /*
   * Moving is a toolbar press, not a drag: dragging needs a library to work at
   * all and is unusable on the phone this is read on. Nothing may move until
   * something is ticked.
   */
  const moveButton = host9.querySelector("#work-board-move-DOING") as HTMLButtonElement;
  ok("with nothing ticked, nothing can be moved", moveButton.disabled);

  const tick = host9.querySelector("#work-board-select-task:t1") as HTMLElement | null;
  // The id carries a colon, which is not a CSS identifier — found by attribute.
  const box = ([...host9.querySelectorAll("input[type=checkbox]")] as HTMLInputElement[])
    .find((el) => el.id === "work-board-select-task:t1")!;
  ok("the card has a tick box", !!box && !tick);
  act(() => { box.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });

  const armed = host9.querySelector("#work-board-move-DOING") as HTMLButtonElement;
  ok("...and ticking one arms every column's button", !armed.disabled);
  act(() => { armed.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
  ok("pressing a column moves the selection there", moved.join(",") === "DOING", moved);

  // Pressing the card is what opens the thread, the follow-up form or the edit
  // box — the whole reason the two screens were merged.
  const title = ([...host9.querySelectorAll("button")] as HTMLElement[])
    .find((el) => el.textContent === "لطفاً دیتاشیت را چک کن")!;
  act(() => { title.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
  ok("pressing a referral opens it", opened.join(",") === "referral:r1", opened);

  act(() => { root9.unmount(); });
  host9.remove();
}

/*
 * The card summarises, and one press shows the rest — in place.
 *
 * A rule test reads the props; only a render can show that the description is
 * genuinely absent until the button is pressed, that pressing it does not open
 * the record (which is what the title does), and that a card with nothing to
 * add offers no button at all.
 */
head("The work board: a card keeps its description behind one press");
{
  const host10 = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
  const root10 = createRoot(host10);

  const opened: string[] = [];
  const longMessage = "سلام\nلطفاً دیتاشیت این فلومتر را با پیشنهاد سازنده مقایسه کن "
    + "و اگر اختلاف قیمت بیش از ده درصد بود به من خبر بده تا با مشتری صحبت کنم.";

  const cards = [
    {
      // A chase: its «شرح اقدام بعدی» is the one thing the person picking it up
      // needs, and the board used to print the quotation's name and nothing else.
      kind: "task" as const, id: "t1", title: "پیگیری پیش‌فاکتور ۱۴۰۴-۱۲",
      createdAt: "2026-01-01", priority: "فوری", status: "در حال انجام",
      taskKind: "SALES_FOLLOW_UP", dueDate: "1405/01/10",
      description: "قیمت رقیب را بگیر و ۵٪ تخفیف پیشنهاد کن",
    },
    {
      // Nothing behind the headline: no button, or the reader learns it says
      // nothing and stops pressing it where it says something.
      kind: "task" as const, id: "t2", title: "ثبت سفارش خرید",
      createdAt: "2026-01-02", priority: "متوسط", status: "برای انجام",
    },
    {
      // A referral's headline *is* the message, so the summary is what the
      // column shows and the press restores the writer's own text.
      kind: "referral" as const, id: "r1", title: longMessage,
      createdAt: "2026-01-03", status: "در انتظار اقدام", replies: 0,
    },
  ];

  act(() => {
    root10.render(React.createElement(WorkBoard, {
      cards,
      sort: "date" as const,
      today: "1405/01/10",
      load: null,
      selected: new Set<string>(),
      moving: false,
      onToggleSelect: () => {},
      onMove: () => {},
      onOpen: (card: { kind: string; id: string }) => { opened.push(`${card.kind}:${card.id}`); },
    }));
  });

  const button = (key: string) => ([...host10.querySelectorAll("button")] as HTMLButtonElement[])
    .find((el) => el.id === `work-board-detail-${key}`);
  const text = () => host10.textContent ?? "";

  ok("the description is not on the collapsed card",
    !text().includes("قیمت رقیب را بگیر"), text().slice(0, 120));
  ok("...but the card says there is something to see", !!button("task:t1"));
  ok("a card with nothing behind its title offers no button", !button("task:t2"));

  // The message is folded to one line and cut, so a column of referrals reads
  // as a column rather than as three paragraphs.
  ok("a long message is shown as a summary",
    text().includes("…") && !text().includes("خبر بده تا با مشتری صحبت کنم"));

  act(() => {
    button("task:t1")!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
  });
  ok("pressing it reveals the description", text().includes("قیمت رقیب را بگیر و ۵٪ تخفیف پیشنهاد کن"));
  ok("...under the name that column has on a chase", text().includes("شرح کار"));
  // In place: the record's own form is what the *title* opens, and a press
  // here must not be mistaken for that.
  ok("...and opens no record", opened.length === 0, opened);

  act(() => {
    button("referral:r1")!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
  });
  ok("a referral discloses its whole message", text().includes("خبر بده تا با مشتری صحبت کنم"));

  act(() => {
    button("task:t1")!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
  });
  ok("pressing again folds it back", !text().includes("قیمت رقیب را بگیر"));
  ok("...and leaves the other card open", text().includes("خبر بده تا با مشتری صحبت کنم"));

  act(() => { root10.unmount(); });
  host10.remove();
}

/*
 * «ویرایش» on a follow-up opens the form it was filled in on, carrying what is
 * already recorded.
 *
 * It used to open the ordinary task box — a title, a due date and a status,
 * none of which is what a chase records. Then it opened the completion form
 * with every box blank, which is right for *recording a call* and is not what
 * editing means. There are three shapes here and only a render can show that
 * each one arrives populated: a rule test sees the props, not the boxes.
 */
head("Follow-up editing: the form opens carrying the follow-up");

{
  const ROW = {
    id: "pf-1", proformaNumber: "PF-1405-08", customerId: "c1",
    customerName: "پالایش نفت اصفهان", projectId: "p1", projectCode: "PRJ-1",
    projectName: "ابزار دقیق", salesExpert: "کارشناس فروش",
    expectedCloseDateJalali: null, finalAmount: "1000", currency: "ریال",
    status: "ارسال شده", outcome: "جاری", sentDateJalali: "1405/06/01",
    issueDateJalali: "1405/06/01", ageDays: 9, followUpState: "OPEN" as const,
    deferredUntilJalali: null, nextAction: "تماس با مشتری",
    nextActionDueDateJalali: "1405/06/09", nextActionAssignee: "کارشناس فروش",
    nextActionTaskId: "task-NEXT", lastFollowUpDateJalali: null,
    lastFollowUpResult: null, followUpHealth: "OVERDUE" as const,
  };
  const settle = async () => {
    for (let i = 0; i < 6; i++) await act(async () => { await Promise.resolve(); });
  };

  const open = async (editing: unknown, rowOverrides: Record<string, unknown> = {}) => {
    const host = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
    const root = createRoot(host);
    await act(async () => {
      root.render(React.createElement(FollowUpCompletionModal, {
        row: { ...ROW, ...rowOverrides } as never,
        resultOptions: ["در حال بررسی فنی", "خرید به تعویق افتاد"],
        userNames: ["کارشناس فروش", "مریم کاظمی"],
        outcomeIsTerminal: false,
        lossReasons: [],
        onClose: () => {},
        onSubmit: async () => {},
        onSaveResult: async () => {},
        onSaveAction: async () => {},
        editing,
      } as never));
    });
    await settle();
    return {
      host,
      close: () => { act(() => { root.unmount(); }); host.remove(); },
      value: (sel: string) => (host.querySelector(sel) as HTMLInputElement | null)?.value,
      text: (sel: string) => (host.querySelector(sel)?.textContent ?? "").trim(),
    };
  };

  /* -- an open chase: its own fields, and nothing about a call that has not
        happened -- */
  {
    const m = await open({
      taskId: "t-open", closed: false, followUpResult: "", completionNote: "",
      title: "قیمت رقیب را بگیر", description: "با واحد فنی هماهنگ کن",
      dueDate: "1405/06/20", assignee: "مریم کاظمی", priority: "بالا",
    });
    ok("an open chase opens as an edit of the action", m.text("h3") === "ویرایش اقدام پیگیری");
    ok("...with its own title", m.value("#follow-up-action-title") === "قیمت رقیب را بگیر",
      m.value("#follow-up-action-title"));
    ok("...and its own description",
      m.value("#follow-up-action-description") === "با واحد فنی هماهنگ کن",
      m.value("#follow-up-action-description"));
    ok("...and the priority it carries",
      m.value("#follow-up-action-priority") === "بالا", m.value("#follow-up-action-priority"));
    /*
      And nothing about a call that has not happened. It briefly showed the
      whole completion form, which is the wrong answer twice over: it is not
      what «ویرایش» means, and picking a result while correcting a date would
      close the follow-up.
    */
    ok("...and no result box", m.value("#follow-up-note") === undefined);
    ok("...and no decision block", m.host.querySelector("#follow-up-decision-TERMINAL") === null);
    /*
      No next action either: the row's open task *is* this one, and offering it
      under a second heading would show the same fields twice.
    */
    ok("...and no next-action block", m.value("#next-action-title") === undefined);
    ok("...and the button is ready", !(m.host.querySelector("#follow-up-submit") as HTMLButtonElement).disabled);
    m.close();
  }

  /* -- a closed chase: the recorded answer, and nothing that may be re-run -- */
  {
    const m = await open({
      taskId: "t-done", closed: true, followUpResult: "در حال بررسی فنی",
      completionNote: "مشتری گفت تا هفته بعد",
      title: "تماس اول", description: "قیمت را اعلام کن",
      dueDate: "1405/06/09", assignee: "کارشناس فروش", priority: "متوسط",
      next: {
        taskId: "t-next", title: "تماس دوم", description: "تخفیف پیشنهاد بده",
        dueDate: "1405/06/20", assignee: "مریم کاظمی", priority: "فوری",
      },
    });
    ok("a closed chase opens as a correction", m.text("h3") === "ویرایش نتیجه پیگیری");
    ok("...carrying the note that was recorded",
      m.value("#follow-up-note") === "مشتری گفت تا هفته بعد", m.value("#follow-up-note"));
    /*
      The whole record, in one form: a person filled the action, the result and
      the next action in through this form and expects to correct them here.
    */
    ok("...and the chase's own words",
      m.value("#follow-up-action-title") === "تماس اول"
      && m.value("#follow-up-action-description") === "قیمت را اعلام کن",
      [m.value("#follow-up-action-title"), m.value("#follow-up-action-description")]);
    ok("...and the next action it raised",
      m.value("#next-action-title") === "تماس دوم"
      && m.value("#next-action-description") === "تخفیف پیشنهاد بده"
      && m.value("#next-action-priority") === "فوری",
      [m.value("#next-action-title"), m.value("#next-action-priority")]);
    // The value is real; the box renders the matching option, so a result the
    // dropdown no longer has would show the placeholder instead.
    ok("...and the result that was chosen",
      m.host.textContent?.includes("در حال بررسی فنی") === true);
    /*
     * The next action is its own task with its own card. Re-offering it here
     * would raise a second one, and re-offering the settlement would re-date a
     * sale the customer-value ranking counts from.
     */
    /*
      The decision, the deferral and the settlement already happened — the task
      is closed, the state moved, the replacement exists and the sale may be
      settled. Answering any again would raise a second next action or re-date
      a sale the ranking counts from.
    */
    /*
      The decision **is** re-asked, and that is the fix: nothing stores it, the
      task cannot be completed twice, and a chase recorded as «موکول به تاریخ
      دیگر» with the wrong date had no correction anywhere in the application.
      This row is a NEXT_ACTION — an open replacement on a quotation that is
      still OPEN — so the buttons open on that.
    */
    ok("...and asks the decision again, seeded from what was recorded",
      !!m.host.querySelector("#follow-up-decision-NEXT_ACTION")
      && (m.host.querySelector("#follow-up-decision-NEXT_ACTION") as HTMLElement)
        .className.includes("border-sky-400"));
    /*
      The settlement is the one question a correction never re-asks: it is what
      would re-date a sale the customer-value ranking counts from.
    */
    ok("...and never the settlement", !m.host.textContent?.includes("وضعیت تجاری پیش‌فاکتور را"));
    m.close();
  }

  /* -- a deferral: the stored date is what opens, and it is one field -- */
  /* -- «تأیید پیشنهاد فنی» says what it will do to the project, and that it is
        not a win; any other result says nothing of the kind -- */
  {
    const note = "[data-technical-approval-note]";
    const approved = await open({
      taskId: "t-tech", closed: true, followUpResult: "تأیید پیشنهاد فنی",
      completionNote: "", title: "تماس", description: "", dueDate: "1405/06/09",
      assignee: "کارشناس فروش", priority: "متوسط",
    }, { proformaType: "TECHNICAL" });
    const said = approved.text(note);
    ok("the approval explains itself before it is saved", !!approved.host.querySelector(note));
    ok("...naming the project status and the stage it moves to",
      said.includes("تأیید پیشنهاد فنی") && said.includes("تهیه پیش‌فاکتور"), said);
    ok("...and that it is not a win", said.includes("برنده شدن پروژه نیست"), said);
    approved.close();

    const other = await open({
      taskId: "t-other", closed: true, followUpResult: "در حال بررسی فنی",
      completionNote: "", title: "تماس", description: "", dueDate: "1405/06/09",
      assignee: "کارشناس فروش", priority: "متوسط",
    });
    ok("any other result draws no such note", !other.host.querySelector(note));
    other.close();

    /*
      The same result on a financial quotation: its destination is the win, so
      the form says so and the button is dead — the server refuses it too, and
      a button that submits into a refusal reads as the form being broken.
    */
    const financial = await open({
      taskId: "t-fin", closed: true, followUpResult: "تأیید پیشنهاد فنی",
      completionNote: "", title: "تماس", description: "", dueDate: "1405/06/09",
      assignee: "کارشناس فروش", priority: "متوسط",
    }, { proformaType: "FINANCIAL" });
    const submitFin = financial.host.querySelector("#follow-up-submit") as HTMLButtonElement | null;
    ok("on a financial quotation the approval draws no promise",
      !financial.host.querySelector(note));
    ok("...but the reason it is refused",
      (financial.host.textContent ?? "").includes("فقط برای پیش‌فاکتور فنی"));
    ok("...and the button is dead", submitFin?.disabled === true, submitFin?.disabled);
    financial.close();
  }

  {
    const m = await open({
      taskId: "t-deferred", closed: true, followUpResult: "خرید به تعویق افتاد",
      completionNote: "بعد از نوروز تماس بگیرید",
      title: "تماس اول", description: "", dueDate: "1405/06/09",
      assignee: "کارشناس فروش", priority: "متوسط",
      next: {
        taskId: "t-next", title: "پیگیری مجدد", description: "",
        dueDate: "1405/08/01", assignee: "کارشناس فروش", priority: "متوسط",
      },
    }, { followUpState: "DEFERRED", deferredUntilJalali: "1405/08/01" });
    /*
      The reported case, end to end: «خرید به تعویق افتاد تا فلان تاریخ» with
      the wrong date. The form has to open *on the deferral*, with the stored
      date in the box, or there is nothing to correct.
    */
    ok("a deferred chase opens on the deferral",
      (m.host.querySelector("#follow-up-decision-DEFER") as HTMLElement)
        ?.className.includes("border-sky-400") === true);
    const dates = [...m.host.querySelectorAll("#shamsi-datepicker-input")]
      .map((el) => (el as HTMLInputElement).value);
    ok("...carrying the date that is stored", dates.includes("1405/08/01"), dates);
    /*
      One date, not two. The deferral is stored both on the proforma and as the
      replacement's due date, and two boxes for one day is how those came to
      disagree — so the correcting form draws the chase's own date and the
      deferral, and no third box labelled «تاریخ اقدام بعدی».
    */
    ok("...and draws one date box for it, not two",
      !m.host.textContent?.includes("تاریخ اقدام بعدی"), dates);
    m.close();
  }

  /* -- no editing: the completion form, unchanged -- */
  {
    const m = await open(null);
    ok("completing still opens the completion form", m.text("h3") === "ثبت نتیجه پیگیری");
    ok("...with the decision block", !!m.host.querySelector("#follow-up-decision-TERMINAL"));
    ok("...and nothing to submit until a result is chosen",
      (m.host.querySelector("#follow-up-submit") as HTMLButtonElement).disabled === true);
    m.close();
  }
}

/*
 * A leg is threshold-able on one side only.
 *
 * Seven project stages are the same fact as a purchase-order status, and the
 * form used to offer a box on both sides of each — so a document naming «حمل و
 * ترانزیت» twice reported one container as two stalls. `thresholdFor` refuses
 * the copy whatever is stored, which the rule tests hold; this asks the other
 * half, which only a render can: that the box really is unreachable and the row
 * really is still drawn, saying where the leg is counted instead.
 */
head("Stuck thresholds: a leg is asked about once");

{
  const host = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
  const root = createRoot(host);
  await act(async () => {
    root.render(React.createElement(StuckThresholdsPanel, {
      // A document that already carries the double entry, which is the shape
      // that was reported.
      settings: {
        stuckThresholds: {
          purchaseOrder: { "حمل و ترانزیت": 45 },
          projectStage: { "حمل و ترانزیت": 20 },
        },
      },
      updateSettings: () => {},
    } as never));
  });
  const box = (section: string, state: string) =>
    host.querySelector(
      `[data-stuck-section="${section}"][data-stuck-state="${state}"]`,
    ) as HTMLInputElement | null;

  ok("the order's own leg can be typed into", box("purchaseOrder", "حمل و ترانزیت")?.disabled === false);
  ok("...and the project's copy of it cannot",
    box("projectStage", "حمل و ترانزیت")?.disabled === true);
  /*
   * Drawn, not hidden: somebody hunting for «ترخیص گمرک» under «پروژه‌ها» has
   * to find the answer where they are looking for it, and a row that is simply
   * absent answers nothing.
   */
  ok("...but the row is still there, naming where it is counted",
    !!box("projectStage", "ترخیص گمرک")
    && host.textContent?.includes("روی «سفارش‌های خرید» شمرده می‌شود") === true);
  // Both ends of the chain go the other way, so this is not «the order wins».
  ok("a draft order is the project's leg, not the order's",
    box("purchaseOrder", "پیش‌نویس")?.disabled === true
    && box("projectStage", "برنده — در انتظار تأمین")?.disabled === false);
  // The inert figure is not shown as if it were in force.
  ok("...and the refused value is not printed as a setting",
    box("projectStage", "حمل و ترانزیت")?.value === "");
  act(() => { root.unmount(); });
  host.remove();
}

/*
 * Dragging a column divider, in a right-to-left table.
 *
 * The pure arithmetic is held by `test:rules`; what only a render can show is
 * the **direction**, which is the whole of the risk here. This application is
 * RTL, so a column's start edge is its right one and the grip is on its left:
 * pulling that grip leftwards has to make the column *wider*. A sign written
 * the wrong way round type-checks, passes every pure rule, and resizes the
 * wrong column the wrong way.
 */
head("Column widths: the grip is on the left and pulling it left widens");

{
  const widths = [102, 250, 141, 102, 179, 115, 154, 166];
  const host = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
  const root = createRoot(host);
  let seen: number[] | null = null;
  let done = 0;

  await act(async () => {
    root.render(React.createElement(
      "table",
      null,
      React.createElement(
        "thead",
        null,
        React.createElement(
          "tr",
          null,
          React.createElement(
            "th",
            null,
            React.createElement(ColumnResizeHandle, {
              onResize: (widthPx: number) => {
                seen = resizeColumns(widths, 1, widthPx);
              },
              onDone: () => { done += 1; },
            }),
          ),
        ),
      ),
    ));
  });

  const grip = host.querySelector("[data-column-resizer]") as HTMLElement;
  ok("the grip is drawn", !!grip);
  /*
   * jsdom has no layout, so the two rectangles the component measures are
   * stubbed: a 1000px table whose second column runs from x=700 to x=950, i.e.
   * 250px — a quarter, which is what the list says.
   */
  const th = grip.closest("th") as HTMLElement;
  const table = grip.closest("table") as HTMLElement;
  th.getBoundingClientRect = () => ({ right: 950, left: 700, width: 250 }) as never;
  table.getBoundingClientRect = () => ({ right: 1000, left: 0, width: 1000 }) as never;
  grip.setPointerCapture = () => {};
  grip.releasePointerCapture = () => {};

  const send = (type: string, clientX: number, target: EventTarget) => {
    const ev = new dom.window.Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(ev, "clientX", { value: clientX });
    Object.defineProperty(ev, "pointerId", { value: 1 });
    act(() => { target.dispatchEvent(ev); });
  };

  send("pointerdown", 700, grip);
  /*
   * Pulled 50px to the **left** of where this column's left edge was: 250px
   * becomes 300px, a quarter becomes 30% of a 1000px table, and the neighbour
   * — which has 11 to give — comes down to 6.
   */
  send("pointermove", 650, dom.window);
  ok("pulling the grip leftwards widens this column",
    !!seen && (seen as never as number[])[1] > widths[1], seen);
  ok("...by exactly what the pointer says",
    Math.round((seen as never as number[])[1]) === 300, seen);
  ok("...without moving its neighbour",
    Math.round((seen as never as number[])[2]) === widths[2], seen);
  ok("...so widening increases the table width",
    (seen as never as number[]).reduce((a, b) => a + b, 0) > widths.reduce((a, b) => a + b, 0));
  /*
   * Pulled further than the neighbour can afford, it stops against the
   * neighbour's minimum rather than pushing it to nothing — which would leave a
   * column whose own grip could never be grabbed again.
   */
  send("pointermove", 500, dom.window);
  ok("a wide drag follows the pointer",
    Math.round((seen as never as number[])[1]) === 450, seen);
  ok("...and still leaves the neighbour alone",
    Math.round((seen as never as number[])[2]) === widths[2], seen);
  /*
   * And every move is measured from where the drag *started*, never from the
   * value it last wrote — so coming back lands on the figure it began with
   * rather than accumulating whatever the previous move clamped away.
   */
  send("pointermove", 700, dom.window);
  ok("coming back lands where it began",
    JSON.stringify(seen) === JSON.stringify(widths), seen);

  // And the other way: pushed right of where it started, the column narrows.
  send("pointermove", 800, dom.window);
  ok("pushing it rightwards narrows it",
    !!seen && (seen as never as number[])[1] < widths[1], seen);

  send("pointerup", 800, dom.window);
  ok("the drag reports once when it ends", done === 1, done);
  // And stops reporting: a move after the release must not keep resizing.
  const before = JSON.stringify(seen);
  send("pointermove", 500, dom.window);
  ok("...and nothing moves after that", JSON.stringify(seen) === before, seen);

  act(() => { root.unmount(); });
  host.remove();
}

head("Next action: the second save button arms, then submits");

/*
 * The one mechanic here a rules test cannot see.
 *
 * «ذخیره و اقدام بعدی» is a `type="submit"` with an `onClick` that only marks
 * the press. Everything depends on those two happening in that order: if the
 * form's submit handler ran before the click handler, `takeArmed()` would read
 * false on every press and the button would be an ordinary save — silently, in
 * every one of the ten forms. It type-checks either way and no pure rule can
 * tell. It needs a real DOM.
 */
{
  const order: string[] = [];
  let armedAtSubmit: boolean | null = null;
  let armed = false;

  function Form() {
    return React.createElement(
      'form',
      {
        onSubmit: (e: { preventDefault: () => void }) => {
          e.preventDefault();
          order.push('submit');
          // What the host's handler reads at the top of its own submit.
          armedAtSubmit = armed;
          armed = false;
        },
      },
      React.createElement(SaveWithNextActionButton, {
        onArm: () => { order.push('arm'); armed = true; },
      }),
      React.createElement('button', { type: 'submit', 'data-plain': true }, 'ذخیره'),
    );
  }

  const fHost = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
  const fRoot = createRoot(fHost);
  act(() => { fRoot.render(React.createElement(Form)); });

  const second = fHost.querySelector("[data-save-with-next-action]") as HTMLButtonElement | null;
  const plain = fHost.querySelector("[data-plain]") as HTMLButtonElement | null;
  ok("both save buttons are drawn", !!second && !!plain);

  act(() => { second?.click(); });
  ok("pressing it arms and then submits, in that order",
    order.join(">") === "arm>submit", order.join(">"));
  ok("...so the handler sees the press it was made for", armedAtSubmit === true, armedAtSubmit);

  /*
   * And the plain button is untouched: the great majority of saves are somebody
   * fixing a typo, and being asked for a next action then is the prompt people
   * learn to dismiss.
   */
  order.length = 0;
  act(() => { plain?.click(); });
  ok("the plain save asks nothing", order.join(">") === "submit" && armedAtSubmit === false,
    { order: order.join(">"), armedAtSubmit });

  act(() => { fRoot.unmount(); });
  fHost.remove();
}

head("Next action: the form survives the screen carrying on underneath it");

/*
 * The same family as the price calculator above, and the reason this modal
 * seeds on the record rather than on its `source` prop. All ten screens build
 * that object inline and re-render on their own — the sidebar badge poll comes
 * back every minute, and any write anywhere fires a live-data event.
 */
{
  const source = {
    relatedToType: 'مشتری', relatedToId: 'c-1', relatedToName: 'فولاد مبارکه',
    assignedTo: 'علی رضایی',
  };
  const saved: NextActionDraft[] = [];
  let rerender: () => void = () => {};

  function Host() {
    const [, setTick] = useState(0);
    rerender = () => setTick((t) => t + 1);
    return React.createElement(NextActionModal, {
      // A fresh object every render — the shape that caused the bug.
      source: { ...source },
      kinds: ["تماس تلفنی", "جلسه یا بازدید"],
      people: ["علی رضایی", "مریم احمدی"],
      onSubmit: (draft: NextActionDraft) => { saved.push(draft); },
      onClose: () => {},
    });
  }

  const nHost = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
  const nRoot = createRoot(nHost);
  act(() => { nRoot.render(React.createElement(Host)); });

  const kind = nHost.querySelector("[data-next-action-kind]") as HTMLSelectElement | null;
  const desc = nHost.querySelector("[data-next-action-description]") as HTMLTextAreaElement | null;
  const who = nHost.querySelector("[data-next-action-assignee]") as HTMLSelectElement | null;
  const save = nHost.querySelector("[data-next-action-save]") as HTMLButtonElement | null;
  ok("the form drew its fields", !!kind && !!desc && !!who && !!save);

  ok("the person who pressed save is carried over", who?.value === "علی رضایی", who?.value);
  /*
   * One answer for «me»: the toggle no longer says «برای خودم» over a box that
   * offers every colleague, and the box no longer offers «شخصی (بدون ارجاع)»
   * beside the person's own name — both meant the same account.
   */
  const whoOptions = [...(who?.options ?? [])].map((o) => `${o.value}|${o.textContent}`);
  ok("...offered once, as «خودم», with no second spelling of the same person",
    whoOptions[0] === "علی رضایی|خودم (علی رضایی)"
    && whoOptions.filter((o) => o.startsWith("علی رضایی|")).length === 1
    && !whoOptions.some((o) => o.includes("شخصی")), whoOptions);
  ok("...and the toggle names the next action, not who does it",
    !(nHost.textContent ?? "").includes("اقدام بعدی برای خودم"));
  ok("...while the kind starts empty", kind?.value === "", kind?.value);
  ok("...and the record is named rather than asked for again",
    nHost.textContent?.includes("فولاد مبارکه") === true);

  // An undated or unkinded next action is exactly the card that goes missing,
  // so the refusal is enforced where the person is standing.
  act(() => { save?.click(); });
  ok("saving with no kind is refused", saved.length === 0, saved.length);
  ok("...and says why", nHost.textContent?.includes("نوع اقدام") === true);

  act(() => { handlers(kind!).onChange?.({ target: { value: "تماس تلفنی" } }); });
  act(() => { handlers(desc!).onChange?.({ target: { value: "قیمت رقیب را بگیر" } }); });

  for (let i = 0; i < 5; i++) act(() => { rerender(); });
  ok("what was typed survives the screen behind it re-rendering",
    kind?.value === "تماس تلفنی" && desc?.value === "قیمت رقیب را بگیر",
    { kind: kind?.value, desc: desc?.value });

  act(() => { save?.click(); });
  ok("...and saves exactly once, carrying it", saved.length === 1, saved.length);
  ok("...with the kind, the description and the inherited assignee",
    saved[0]?.kind === "تماس تلفنی"
    && saved[0]?.description === "قیمت رقیب را بگیر"
    && saved[0]?.assignedTo === "علی رضایی"
    && !!saved[0]?.dueDate,
    saved[0]);

  act(() => { nRoot.unmount(); });
  nHost.remove();
}

head("Next action: a referral to a colleague under the project's own category");

/*
 * The second half of the form. Three things a rule test cannot see: that the
 * section is absent for a record with no project (a referral has no feed to
 * live in), that the starting category is the one the form was opened from,
 * and that the two halves are handed over independently — a referral alone
 * reaches the caller with no next action beside it.
 */
{
  const noProject = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
  const npRoot = createRoot(noProject);
  act(() => {
    npRoot.render(React.createElement(NextActionModal, {
      source: { relatedToType: 'مشتری', relatedToId: 'c-1', relatedToName: 'فولاد', assignedTo: 'علی رضایی' },
      kinds: ["تماس تلفنی"], people: ["علی رضایی"],
      onSubmit: () => {}, onClose: () => {},
    }));
  });
  ok("a record with no project offers no referral",
    !noProject.querySelector("[data-next-action-with-referral]"));
  act(() => { npRoot.unmount(); });
  noProject.remove();

  const loaded: string[] = [];
  const submitted: { draft: NextActionDraft | null; referral: NextActionReferralSubmit | null }[] = [];
  rememberCategoryContext({ module: 'purchaseOrders', projectId: 'p-1', categoryId: 'act-call' });

  const rHost = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
  const rRoot = createRoot(rHost);
  act(() => {
    rRoot.render(React.createElement(NextActionModal, {
      source: {
        relatedToType: 'سفارش خرید', relatedToId: 'po-1', relatedToName: 'PO-12',
        assignedTo: 'علی رضایی', projectId: 'p-1', module: 'purchaseOrders',
      },
      kinds: ["تماس تلفنی"], people: ["علی رضایی", "مریم احمدی"],
      colleagues: [{ id: 'u-ali', fullName: 'علی رضایی' }, { id: 'u-maryam', fullName: 'مریم احمدی' }],
      categories: [{ id: 'act-buy', name: 'خرید خارجی' }, { id: 'act-call', name: 'پیگیری تماس' }],
      loadGroups: async (projectId: string) => {
        loaded.push(projectId);
        return [{ id: 'g-buy', categoryId: 'act-buy', categoryName: 'خرید خارجی' }];
      },
      onSubmit: (draft: NextActionDraft | null, referral: NextActionReferralSubmit | null) => {
        submitted.push({ draft, referral });
      },
      onClose: () => {},
    }));
  });

  ok("the project's categories are not read until a referral is asked for", loaded.length === 0, loaded);
  const toggle = rHost.querySelector("[data-next-action-with-referral]") as HTMLInputElement | null;
  ok("a record on a project offers the referral", !!toggle);
  await act(async () => { handlers(toggle!).onChange?.({ target: { checked: true } }); });
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  ok("...and reads that project's categories once it is", loaded.join() === "p-1", loaded);

  const category = rHost.querySelector("[data-referral-category]") as HTMLSelectElement | null;
  ok("the category the form was opened from is the starting one",
    category?.value === "act-call", category?.value);
  ok("...a category not yet opened says it will be",
    rHost.textContent?.includes("روی پروژه باز می‌شود") === true);
  ok("whoever pressed save is not offered as a colleague",
    !rHost.querySelector('[data-referral-colleague="u-ali"]')
    && !!rHost.querySelector('[data-referral-colleague="u-maryam"]'));

  const withTask = rHost.querySelector("[data-next-action-with-task]") as HTMLInputElement | null;
  act(() => { handlers(withTask!).onChange?.({ target: { checked: false } }); });
  const save = rHost.querySelector("[data-next-action-save]") as HTMLButtonElement | null;
  act(() => { save?.click(); });
  ok("a referral with nobody named is refused", submitted.length === 0, submitted.length);

  act(() => { (rHost.querySelector('[data-referral-colleague="u-maryam"]') as HTMLButtonElement).click(); });
  const text = rHost.querySelector("[data-referral-text]") as HTMLTextAreaElement | null;
  act(() => { handlers(text!).onChange?.({ target: { value: "دیتاشیت را تأیید کنید" } }); });
  act(() => { save?.click(); });
  ok("a referral alone is handed over with no next action beside it",
    submitted.length === 1 && submitted[0].draft === null, submitted.length);
  const r = submitted[0]?.referral;
  ok("...naming the colleague, the category and whether it must be opened",
    r?.names.join() === "مریم احمدی" && r?.choice.categoryId === "act-call"
    && r?.choice.groupId === null && r?.draft.text === "دیتاشیت را تأیید کنید",
    r);

  act(() => { rRoot.unmount(); });
  rHost.remove();
}

/*
 * The login screen's mark.
 *
 * It cannot read `store.settings` — nobody has signed in — so it asks a
 * public endpoint for the one field it needs. Three things a rule test cannot
 * see, because all three are about *when* the value arrives:
 *
 *  - the screen draws before the request resolves, and must draw the fallback
 *    rather than an empty tile or a broken image;
 *  - the logo replaces it once it lands, without the form moving;
 *  - a server that cannot answer leaves the fallback standing, because a
 *    login screen that will not render is worse than one without a logo.
 */
head("Login screen: the company logo, with a mark to fall back to");

async function renderLogin(reply: () => Promise<unknown>) {
  const gl = globalThis as unknown as Record<string, unknown>;
  const realFetch = gl.fetch;
  const asked: string[] = [];
  gl.fetch = async (url: unknown) => {
    asked.push(String(url));
    return reply();
  };

  const lHost = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
  const lRoot = createRoot(lHost);
  act(() => {
    lRoot.render(React.createElement(LoginView, {
      onLogin: async () => ({ success: false }),
    }));
  });

  const beforeMark = lHost.querySelector("[data-brand-mark]")?.getAttribute("data-brand-mark");

  // Let the fetch and its `.then` settle, then let React commit the state.
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });

  return {
    asked, lHost,
    beforeMark,
    done: () => { act(() => { lRoot.unmount(); }); lHost.remove(); gl.fetch = realFetch; },
  };
}

{
  const okJson = (body: unknown) => Promise.resolve({
    ok: true, status: 200, json: async () => body,
  });

  // 1. A configured logo.
  const withLogo = await renderLogin(() => okJson({ success: true, logoUrl: "/uploads/logo.png" }));
  ok("it asks the public brand endpoint, not the settings document",
    withLogo.asked.some((u) => u.includes("/api/brand"))
    && !withLogo.asked.some((u) => u.includes("/api/settings")),
    withLogo.asked);
  ok("...drawing its own mark until the answer lands",
    withLogo.beforeMark === "fallback", withLogo.beforeMark);
  const img = withLogo.lHost.querySelector("[data-brand-mark=\"logo\"]");
  ok("...then the logo itself", img?.getAttribute("src") === "/uploads/logo.png",
    img?.getAttribute("src"));
  ok("...on a white ground, since a mark drawn for paper can be dark",
    !!withLogo.lHost.querySelector("div.bg-white"));
  ok("...and no clock is left on the screen",
    !withLogo.lHost.querySelector(".animate-spin-slow"));
  withLogo.done();

  // 2. A fresh installation: no logo uploaded yet. This is most databases on
  //    their first day, so it is the state that has to look deliberate.
  const noLogo = await renderLogin(() => okJson({ success: true, logoUrl: null }));
  ok("no logo configured leaves the mark standing",
    !!noLogo.lHost.querySelector("[data-brand-mark=\"fallback\"]")
    && !noLogo.lHost.querySelector("[data-brand-mark=\"logo\"]"));
  noLogo.done();

  // 3. The endpoint is unreachable. Signing in must not depend on it.
  const broken = await renderLogin(() => Promise.reject(new Error("down")));
  ok("an unreachable endpoint leaves the mark standing too",
    !!broken.lHost.querySelector("[data-brand-mark=\"fallback\"]")
    && !broken.lHost.querySelector("[data-brand-mark=\"logo\"]"));
  ok("...and the form is still there to sign in with",
    broken.lHost.querySelectorAll("input").length >= 2,
    broken.lHost.querySelectorAll("input").length);
  broken.done();
}

/*
 * The avatar, at the size the feed draws it.
 *
 * The ask carried a constraint as firm as the feature — a screen already full
 * of messages must not get busier — and a rule test cannot see a rendered box.
 * What it can see: that the disc is exactly the size the table says, that it is
 * one element rather than a wrapper full of them, and that an account with no
 * photograph still gets something that separates it from the next person.
 */
head("Avatar: one element, at the size the table says");

{
  const aHost = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
  const aRoot = createRoot(aHost);

  // 1. A photograph, at the feed's size.
  act(() => {
    aRoot.render(React.createElement(Avatar, {
      size: "xs", name: "محمد رضایی", url: "/uploads/user-avatars/m.png",
    }));
  });
  const photo = aHost.querySelector('[data-avatar="photo"]') as HTMLElement | null;
  ok("a photograph draws the image", !!photo, aHost.innerHTML.slice(0, 120));
  ok("...at exactly 16px, the size the table names",
    photo?.style.width === "16px" && photo?.style.height === "16px",
    photo?.style.width);
  ok("...and is one element, not a wrapper of them",
    aHost.children.length === 1 && (photo?.children.length ?? 0) === 0);
  ok("...carrying the name for anybody who cannot see it",
    photo?.getAttribute("alt") === "محمد رضایی");

  // 2. No photograph — most accounts, on the day this ships.
  act(() => {
    aRoot.render(React.createElement(Avatar, { size: "xs", name: "محمد رضایی" }));
  });
  const disc = aHost.querySelector('[data-avatar="initials"]') as HTMLElement | null;
  ok("no photograph still draws a disc", !!disc);
  ok("...with one letter at the feed's size, not two",
    disc?.textContent === "م", disc?.textContent);
  ok("...still 16px, so the row cannot move when a photo arrives later",
    disc?.style.width === "16px", disc?.style.width);
  const firstInk = disc?.style.color ?? "";
  ok("...on a colour of its own", !!firstInk);

  // 3. A different colleague must look different — that is the whole feature.
  act(() => {
    aRoot.render(React.createElement(Avatar, { size: "xs", name: "سارا کریمی" }));
  });
  const other = aHost.querySelector('[data-avatar="initials"]') as HTMLElement | null;
  ok("a different person gets a different colour",
    (other?.style.color ?? "") !== firstInk, [firstInk, other?.style.color]);

  // 4. The larger sizes take two letters, and the size really changes.
  act(() => {
    aRoot.render(React.createElement(Avatar, { size: "md", name: "محمد رضایی" }));
  });
  const big = aHost.querySelector('[data-avatar="initials"]') as HTMLElement | null;
  ok("the sidebar's size draws both initials", big?.textContent === "مر", big?.textContent);
  ok("...and is bigger than the feed's", big?.style.width === "40px", big?.style.width);

  // 5. Nobody at all — an activity row whose author was removed.
  act(() => {
    aRoot.render(React.createElement(Avatar, { size: "xs", name: null }));
  });
  const nameless = aHost.querySelector('[data-avatar="initials"]') as HTMLElement | null;
  ok("a nameless author still draws a disc rather than collapsing", !!nameless);
  ok("...with no letter in it, and hidden from a screen reader",
    nameless?.textContent === "" && nameless?.getAttribute("aria-hidden") === "true");

  act(() => { aRoot.unmount(); });
  aHost.remove();
}

/*
 * The calendar's close control, and where it sits.
 *
 * It was inside the *day-details* panel — a `md:hidden` X and a `hidden
 * md:block` button, exact complements, so there was only ever one and at both
 * widths it was at the bottom. jsdom has no media queries and no layout, so
 * neither the breakpoint nor the pixels can be asserted here; what it can see
 * is the thing that actually decides the reading order on a phone, where the
 * panels stack — **document order**. The close button coming before the month
 * grid is what «at the top» means once the two panels are stacked.
 */
head("Calendar: the close control is above the month, not below it");

{
  const gc = globalThis as unknown as Record<string, unknown>;
  const realFetch = gc.fetch;
  gc.fetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({ success: true, rows: [], page: 1, pageSize: 50, total: 0, totalPages: 0 }),
  });

  const cHost = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
  const cRoot = createRoot(cHost);
  await act(async () => {
    cRoot.render(React.createElement(TaskCalendarModal, {
      isOpen: true,
      onClose: () => {},
      currentUser: { id: "u1", fullName: "محمد رضایی" } as never,
    }));
    await Promise.resolve();
  });

  const closers = [...cHost.querySelectorAll("button")]
    .filter((b) => (b.getAttribute("title") ?? "") === "بستن");
  ok("there is exactly one close control, not one per breakpoint",
    closers.length === 1, closers.length);

  const closeBtn = closers[0];
  /*
   * The *deepest* element carrying the weekday, not the first.
   *
   * `querySelectorAll("*").find(textContent includes …)` answers the outermost
   * ancestor — the modal itself — and `compareDocumentPosition` then reports
   * CONTAINS rather than FOLLOWING, so the check failed while the markup was
   * perfectly correct. It was written that way first and this is what it cost.
   */
  const grid = [...cHost.querySelectorAll("*")]
    .filter((el) => (el.textContent ?? "").trim() === "شنبه")
    .pop();
  ok("the month grid rendered", !!grid);

  if (closeBtn && grid) {
    /*
     * DOCUMENT_POSITION_FOLLOWING on the button's comparison means the grid
     * comes after it — which is «the X is above the calendar», the whole ask.
     */
    const rel = closeBtn.compareDocumentPosition(grid);
    ok("...and the close control comes before it in the document",
      (rel & dom.window.Node.DOCUMENT_POSITION_FOLLOWING) !== 0, rel);
  }

  ok("the close control is not hidden at any width",
    !(closeBtn?.className ?? "").includes("md:hidden")
    && !(closeBtn?.className ?? "").includes("hidden"),
    closeBtn?.className);

  act(() => { cRoot.unmount(); });
  cHost.remove();
  gc.fetch = realFetch;
}

/*
 * «شرح اقدام» as the task is ticked off.
 *
 * Two things a rule check cannot see and that both type-check perfectly while
 * doing nothing: a box whose `onChange` is never wired, so the note is always
 * blank whatever was typed; and a confirm button that draws and calls back with
 * something other than what is in the box. The whole feature is one string
 * reaching one write.
 */
/*
 * The print preview folds, and starts folded where it was asked to.
 *
 * A disclosure is two things that both type-check while doing nothing: a
 * heading that is not a button, and a button whose state never reaches the
 * block it is meant to hide. Both read perfectly in the source.
 */
/*
 * A colour, a table, and a table pasted out of a spreadsheet.
 *
 * The pure rules are held by `test:rules`; what only a rendered field can say
 * is whether the controls reach them — a swatch that draws the right colour and
 * writes nothing, and a paste handler that never sees the clipboard, both
 * type-check and read perfectly.
 */
head("Rich text: colour, table, and a table pasted in");
{
  const tHost = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
  const tRoot = createRoot(tHost);
  let text = "جنس بدنه: استیل";
  const Screen = () => {
    const [value, setValue] = React.useState(text);
    text = value;
    return React.createElement(RichTextField, { value, onChange: setValue });
  };
  act(() => { tRoot.render(React.createElement(Screen)); });
  const area = tHost.querySelector("textarea") as HTMLTextAreaElement;

  /* -- the colour is behind one opener, and the swatches are the allowlist -- */
  ok("the swatches are not drawn until the opener is pressed",
    tHost.querySelectorAll("[data-rich-colour]").length === 0);
  const opener = tHost.querySelector("#rich-colour-open") as HTMLElement | null;
  ok("the opener is drawn", !!opener);
  act(() => { opener!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
  const swatches = Array.from(tHost.querySelectorAll("[data-rich-colour]"));
  ok("one swatch per allowed colour, and no more",
    swatches.length === Object.keys(RICH_COLOURS).length, swatches.length);
  /*
   * A swatch offering a colour `renderRichText` does not know would write
   * brackets that print as brackets — a control that draws text nobody meant.
   */
  ok("...and every one of them is a colour the renderer answers",
    swatches.every((b) => !!RICH_COLOURS[b.getAttribute("data-rich-colour") ?? ""]));

  // Selected text is wrapped, which is what the four marks beside it do.
  const word = "استیل";
  const at = text.indexOf(word);
  act(() => { area.setSelectionRange(at, at + word.length); });
  const red = tHost.querySelector('[data-rich-colour="قرمز"]') as HTMLElement | null;
  act(() => { red!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
  ok("a swatch wraps the selection in its own colour",
    text === "جنس بدنه: {{قرمز:استیل}}", text);
  ok("...and the palette closes behind it",
    tHost.querySelectorAll("[data-rich-colour]").length === 0);

  /* -- the table skeleton lands on lines of its own -- */
  act(() => { area.setSelectionRange(text.length, text.length); });
  const tableBtn = tHost.querySelector("#rich-table") as HTMLElement | null;
  act(() => { tableBtn!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
  ok("the table button writes a skeleton", text.includes(TABLE_SKELETON), text);
  ok("...starting a line, or the renderer cannot see it as a table",
    text.includes(`\n${TABLE_SKELETON.split("\n")[0]}`), text);

  /*
   * And the paste. The clipboard's `text/plain` from a spreadsheet is
   * tab-separated and would land as one run-on line.
   */
  act(() => { tRoot.render(React.createElement(Screen)); });
  const fresh = tHost.querySelector("textarea") as HTMLTextAreaElement;
  text = "";
  act(() => { tRoot.render(React.createElement(Screen)); });
  let defaultPrevented = 0;
  const paste = (clip: string) => act(() => {
    handlers(fresh).onPaste?.({
      clipboardData: { getData: () => clip },
      preventDefault: () => { defaultPrevented += 1; },
    });
  });

  paste("شرح\tتعداد\nفلومتر\t۲");
  ok("a tab-separated paste becomes pipe rows",
    text.includes("شرح | تعداد") && text.includes("فلومتر | ۲"), text);
  ok("...and the browser's own paste is stopped exactly once",
    defaultPrevented === 1, defaultPrevented);

  // Anything that is not a table is left to the browser, untouched.
  const before = text;
  paste("یک خط ساده");
  ok("ordinary text is not intercepted", defaultPrevented === 1, defaultPrevented);
  ok("...and nothing was written over it", text === before, text);

  act(() => { tRoot.unmount(); });
  tHost.remove();
}

head("Rich text: the print preview folds where it is asked to");
{
  const rHost = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
  const rRoot = createRoot(rHost);
  // Formatted, or the preview is not drawn at all — which is its own rule.
  const body = "شرایط: **۱۰ روز** اعتبار";

  const draw = (collapsible: boolean) => act(() => {
    rRoot.render(React.createElement(RichTextField, {
      value: body, onChange: () => {}, dir: "rtl" as const,
      ...(collapsible ? { collapsiblePreview: true } : {}),
    }));
  });

  // 1. The line specification: unchanged, open, no control.
  draw(false);
  ok("an ordinary field still draws the preview",
    !!rHost.querySelector("[data-rich-preview]"));
  ok("...with nothing to press", !rHost.querySelector("#rich-preview-toggle"));

  // 2. The proforma's notes: folded, and the heading is the control.
  draw(true);
  const toggle = rHost.querySelector("#rich-preview-toggle") as HTMLElement | null;
  ok("a collapsible field draws the control", !!toggle);
  ok("...and starts folded, so twelve rows are not repeated under twelve rows",
    !rHost.querySelector("[data-rich-preview]"));
  ok("...saying so to a reader who cannot see it",
    toggle?.getAttribute("aria-expanded") === "false");

  act(() => { toggle!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
  ok("pressing it shows the preview", !!rHost.querySelector("[data-rich-preview]"));
  ok("...and the rendered markers are really in it",
    /<strong>/.test(rHost.querySelector("[data-rich-preview]")?.innerHTML ?? ""));
  const reopened = rHost.querySelector("#rich-preview-toggle") as HTMLElement | null;
  act(() => { reopened!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
  ok("...and pressing it again folds it back",
    !rHost.querySelector("[data-rich-preview]"));

  /*
   * It sits inside the proforma form, so a bare <button> would submit it —
   * which is a save nobody asked for, from a control that looks like a
   * heading.
   */
  ok("the control never submits the form it sits in",
    (rHost.querySelector("#rich-preview-toggle") as HTMLButtonElement | null)?.type === "button");

  act(() => { rRoot.unmount(); });
  rHost.remove();
}

head("Completing a task: the note reaches the caller");
{
  const nHost = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
  const nRoot = createRoot(nHost);
  const task = {
    id: "t-1", title: "تماس با پتروشیمی", status: "برای انجام",
    taskKind: "GENERAL", priority: "متوسط",
  };
  let confirmed: string | null = null;
  let confirmedHandoff: unknown = "unset";
  let cancelled = 0;

  const draw = (t: unknown) => act(() => {
    nRoot.render(React.createElement(TaskCompletionModal, {
      task: t as never,
      onCancel: () => { cancelled += 1; },
      onConfirm: (note: string, _result: unknown, extras?: { handoff: unknown }) => {
        confirmed = note;
        confirmedHandoff = extras?.handoff;
      },
    }));
  });

  // Nothing is drawn until a task is being ticked.
  draw(null);
  ok("no task, no dialog", nHost.innerHTML === "", nHost.innerHTML.slice(0, 80));

  draw(task);
  const box = nHost.querySelector("#task-completion-note") as HTMLTextAreaElement | null;
  ok("the box is drawn", !!box);
  ok("...empty for a task nobody has answered yet", box?.value === "", box?.value);
  ok("...and the task being ticked is named on it",
    nHost.textContent?.includes("تماس با پتروشیمی") === true);

  // Through the control's own handler, which is the wiring under test.
  act(() => {
    box!.value = "قیمت رقیب گرفته شد و ۵٪ تخفیف پیشنهاد شد";
    handlers(box!).onChange?.({ target: box });
  });
  ok("typing reaches the control", box?.value === "قیمت رقیب گرفته شد و ۵٪ تخفیف پیشنهاد شد",
    box?.value);

  const confirm = nHost.querySelector("#task-completion-confirm") as HTMLElement | null;
  ok("the confirm button is drawn", !!confirm);
  ok("...and drawing it has written nothing", confirmed === null);
  act(() => { confirm!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
  ok("...pressing it hands over exactly what was typed",
    confirmed === "قیمت رقیب گرفته شد و ۵٪ تخفیف پیشنهاد شد", confirmed);
  ok("...and hands on nothing while «کار بعدی» is off", confirmedHandoff === null, String(confirmedHandoff));

  /*
   * One door for «what next». The second button («ثبت و اقدام بعدی») is gone:
   * it raised a next action that did not continue this task, so «کار بعدی» —
   * off by default — is the only way the tick asks it.
   */
  ok("there is no second confirm button", !nHost.querySelector("#task-completion-confirm-next"));

  /*
   * A note already on the task seeds the box: re-completing a card that was
   * reopened should let somebody add to what they wrote rather than retype it.
   */
  draw({ ...task, id: "t-2", completionNote: "نصب انجام شد" });
  const seeded = nHost.querySelector("#task-completion-note") as HTMLTextAreaElement | null;
  ok("an existing note is seeded, not lost", seeded?.value === "نصب انجام شد", seeded?.value);

  // And the way out writes nothing at all.
  const cancel = nHost.querySelector("#task-completion-cancel") as HTMLElement | null;
  act(() => { cancel!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
  ok("cancelling asks the caller to close and writes nothing",
    cancelled === 1 && confirmed === "قیمت رقیب گرفته شد و ۵٪ تخفیف پیشنهاد شد", cancelled);

  act(() => { nRoot.unmount(); });
  nHost.remove();
}

head("Completing a call to a customer: the result reaches the caller");
{
  const cHost = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
  const cRoot = createRoot(cHost);
  let got: { note: string; result: string | null | undefined } | null = null;
  const draw = (t: unknown) => act(() => {
    cRoot.render(React.createElement(TaskCompletionModal, {
      task: t as never,
      contactResults: ["فعلاً نیازی ندارد", "پاسخ نداد"],
      onCancel: () => {},
      onConfirm: (note: string, result?: string | null) => { got = { note, result }; },
    }));
  });
  const base = { id: "c-1", title: "تماس تلفنی", taskKind: "NEXT_ACTION", status: "برای انجام" };

  draw({ ...base, relatedToType: "پروژه" });
  ok("a task not about a customer draws no result box", !cHost.querySelector("#task-completion-result"));
  act(() => { (cHost.querySelector("#task-completion-confirm") as HTMLElement).dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
  ok("...and sends no result, so the column is left alone", got !== null && (got as any).result === undefined, JSON.stringify(got));

  draw({ ...base, id: "c-2", relatedToType: "مشتری" });
  const sel = cHost.querySelector("#task-completion-result") as HTMLSelectElement | null;
  ok("a customer task offers the company's list", !!sel && sel.options.length === 3, sel?.options.length);
  act(() => { sel!.value = "پاسخ نداد"; handlers(sel!).onChange?.({ target: sel }); });
  act(() => { (cHost.querySelector("#task-completion-confirm") as HTMLElement).dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
  ok("...the chosen result reaches the caller",
    (got as any)?.result === "پاسخ نداد", JSON.stringify(got));

  draw({ ...base, id: "c-3", relatedToType: "customer", contactResult: "نام قدیمی" });
  const stale = cHost.querySelector("#task-completion-result") as HTMLSelectElement | null;
  ok("a stored result the list no longer holds is kept, not replaced by the placeholder",
    stale?.value === "نام قدیمی", stale?.value);
  act(() => { (cHost.querySelector("#task-completion-confirm") as HTMLElement).dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
  ok("...and re-sent as it was", (got as any)?.result === "نام قدیمی", JSON.stringify(got));

  act(() => { cRoot.unmount(); });
  cHost.remove();
}

head("Bulk call tasks: the form posts the ticked customers to one assignee, spread");
{
  const gb = globalThis as unknown as Record<string, unknown>;
  const realFetchB = gb.fetch;
  const postedB: { path: string; body: string }[] = [];
  gb.fetch = (async (url: string, init?: { method?: string; body?: unknown }) => {
    const path = String(url);
    if ((init?.method ?? "GET") !== "GET") postedB.push({ path, body: String(init?.body ?? "") });
    const body = path.includes("/api/tasks/bulk-customer-calls")
      ? { success: true, created: 3, firstDate: "1405/08/02", lastDate: "1405/08/03", assignedToName: "رضا", skippedOpen: [], skippedMissing: 0 }
      : { success: true, rows: [{ id: "u1", fullName: "محمد", isActive: true }, { id: "u2", fullName: "رضا", isActive: true }], total: 2, page: 1, pageSize: 200, totalPages: 1 };
    return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) };
  }) as never;

  const hostB = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
  const rootB = createRoot(hostB);
  let done: unknown = null;
  const settleB = async () => { for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); }); };
  await act(async () => {
    rootB.render(React.createElement(BulkCallTasksModal, {
      open: true,
      customers: [{ id: "c1", name: "الف" }, { id: "c2", name: "ب" }, { id: "c3", name: "ج" }],
      kinds: ["تماس تلفنی", "ارسال ایمیل / مدارک"],
      currentUserId: "u1",
      onClose: () => {},
      onDone: (r: unknown) => { done = r; },
    }));
  });
  await settleB();
  ok("the form says how many tasks it will write",
    (hostB.querySelector("#bulk-call-submit")?.textContent ?? "").includes("۳"));
  ok("...and previews the dates it will spread them over", !!hostB.querySelector("[data-bulk-call-preview]"));
  const assigneeB = hostB.querySelector("#bulk-call-assignee") as HTMLSelectElement | null;
  ok("the assignee starts as whoever opened it", assigneeB?.value === "u1", assigneeB?.value);
  act(() => { assigneeB!.value = "u2"; handlers(assigneeB!).onChange?.({ target: assigneeB }); });
  await act(async () => {
    (hostB.querySelector("#bulk-call-submit") as HTMLElement).dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
  });
  await settleB();
  const sent = postedB.find((p) => p.path.includes("/api/tasks/bulk-customer-calls"));
  const sentBody = sent ? JSON.parse(sent.body) : null;
  ok("pressing it posts once to the bulk endpoint", postedB.length === 1 && !!sent, postedB.map((p) => p.path));
  ok("...with every ticked customer, in order", JSON.stringify(sentBody?.customerIds) === JSON.stringify(["c1", "c2", "c3"]), sentBody?.customerIds);
  ok("...to the assignee chosen, not whoever pressed it", sentBody?.assignedToUserId === "u2", sentBody?.assignedToUserId);
  ok("...with a per-day spread and the default kind", sentBody?.perDay === 5 && sentBody?.kind === "تماس تلفنی", sentBody);
  ok("...and the server's answer reaches the caller", (done as { created?: number } | null)?.created === 3);

  act(() => { rootB.unmount(); });
  hostB.remove();
  gb.fetch = realFetchB;
}

head("Customer import: a sheet is read, previewed, posted once, and its customers can be selected");
{
  const gi = globalThis as unknown as Record<string, unknown>;
  const realFetchI = gi.fetch;
  const postedI: { path: string; body: string }[] = [];
  gi.fetch = (async (url: string, init?: { method?: string; body?: unknown }) => {
    const path = String(url);
    if ((init?.method ?? "GET") !== "GET") postedI.push({ path, body: String(init?.body ?? "") });
    const body = {
      success: true, created: 1, updated: 1, unchanged: 0, hidden: 0, errors: 1,
      rows: [
        { rowNumber: 2, name: "شرکت یک", outcome: "created", customerId: "n1" },
        { rowNumber: 3, name: "شرکت دو", outcome: "updated", customerId: "e2", filled: ["شهر"] },
        { rowNumber: 4, name: "سه", outcome: "error", customerId: null, message: "کد اقتصادی تکراری است." },
      ],
    };
    return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) };
  }) as never;

  const XLSX = await import("xlsx");
  const ws = XLSX.utils.json_to_sheet([
    { "نام شرکت": "شرکت یک", "موبایل": "09121234567" },
    { "نام شرکت": "شرکت دو", "تلفن": "02112345678", "شهر": "تبریز" },
    { "نام شرکت": "بی‌نشانی" },
  ]);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "s");
  const buf = XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
  const fakeFile = { name: "list.xlsx", arrayBuffer: async () => buf };

  const hostI = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
  const rootI = createRoot(hostI);
  let selected: { id: string; name: string }[] | null = null;
  const settleI = async () => { for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); }); };
  await act(async () => {
    rootI.render(React.createElement(CustomerImportModal, {
      open: true, canSelect: true, onClose: () => {}, onSelect: (c: { id: string; name: string }[]) => { selected = c; },
    }));
  });
  const input = hostI.querySelector("[data-customer-import-file]") as HTMLInputElement;
  await act(async () => { await handlers(input).onChange?.({ target: { files: [fakeFile], value: "" } }); });
  await settleI();
  const previewI = hostI.querySelector("[data-customer-import-preview]")?.textContent ?? "";
  ok("the preview counts the importable rows with the server's own parser", previewI.includes("۲ ردیف آمادهٔ ورود"), previewI);
  ok("...and names the row it will refuse", previewI.includes("ردیف ۴"), previewI);
  ok("nothing is posted by reading the file", postedI.length === 0);
  await act(async () => {
    (hostI.querySelector("#btn-customer-import-submit") as HTMLElement).dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
  });
  await settleI();
  const sentI = postedI.length === 1 ? JSON.parse(postedI[0].body) : null;
  ok("pressing import posts once to the import endpoint with the sheet's rows",
    postedI.length === 1 && postedI[0].path.includes("/api/customers/import") && sentI?.rows?.length === 3, postedI.map((p) => p.path));
  ok("the result is drawn", !!hostI.querySelector("[data-customer-import-result]"));
  await act(async () => {
    (hostI.querySelector("#btn-customer-import-select") as HTMLElement).dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
  });
  ok("selecting hands over the created and the matched customers, not the failed row",
    JSON.stringify(selected) === JSON.stringify([{ id: "n1", name: "شرکت یک" }, { id: "e2", name: "شرکت دو" }]), JSON.stringify(selected));

  act(() => { rootI.unmount(); });
  hostI.remove();
  gi.fetch = realFetchI;
}

head("Company cleanup: the plan is drawn, the ticked groups are what is posted");
{
  const gc = globalThis as unknown as Record<string, unknown>;
  const realFetchC = gc.fetch;
  const postedC: { path: string; body: string }[] = [];
  gc.fetch = (async (url: string, init?: { method?: string; body?: unknown }) => {
    const path = String(url);
    const method = init?.method ?? "GET";
    if (method !== "GET") postedC.push({ path, body: String(init?.body ?? "") });
    const body = method === "GET"
      ? { success: true, groups: [
        { key: "zolal", name: "زلال ایران", size: 4, summary: "۱ شرکت + ۴ شخص متصل", people: ["دشتی", "گیلکی"], defaultSelected: true, createdAt: "2026-10-20T08:00:00Z" },
        { key: "tak", name: "تک", size: 1, summary: "۱ شرکت + ۱ شخص متصل", people: ["رضایی"], defaultSelected: false, createdAt: "" },
      ] }
      : { success: true, groups: 1, people: 4, merged: 0, failed: [] };
    return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) };
  }) as never;
  const hostC = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
  const rootC = createRoot(hostC);
  const settleC = async () => { for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); }); };
  await act(async () => { rootC.render(React.createElement(CompanyCleanupModal, { open: true, onClose: () => {} })); });
  await settleC();
  const listC = hostC.querySelector("[data-company-cleanup-list]")?.textContent ?? "";
  ok("each group is drawn with its people", listC.includes("زلال ایران") && listC.includes("دشتی"), listC);
  ok("opening the screen writes nothing", postedC.length === 0);
  const boxOf = (key: string) => hostC.querySelector(`[data-company-cleanup-group="${key}"] input`) as HTMLInputElement;
  ok("a real duplicate is ticked and a single typed company is not", boxOf("zolal").checked && !boxOf("tak").checked);
  await act(async () => {
    (hostC.querySelector("#btn-company-cleanup-apply") as HTMLElement).dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
  });
  await settleC();
  const sentC = postedC.length === 1 ? JSON.parse(postedC[0].body) : null;
  ok("the apply posts once, naming only the ticked groups' keys",
    postedC.length === 1 && postedC[0].path.includes("/api/customers/company-cleanup") && JSON.stringify(sentC?.keys) === JSON.stringify(["zolal"]), postedC);
  ok("...and the result is drawn", (hostC.querySelector("[data-company-cleanup-result]")?.textContent ?? "").includes("۴ شخص"));
  act(() => { rootC.unmount(); });
  hostC.remove();
  gc.fetch = realFetchC;
}

head("Work card: the customer's name opens their details, and nothing else");
{
  const gi = globalThis as unknown as Record<string, unknown>;
  const realFetchI = gi.fetch;
  const askedI: string[] = [];
  gi.fetch = (async (url: string) => {
    askedI.push(String(url));
    const body = { success: true, customer: {
      id: "c-9", customerType: "حقوقی", status: "فعال", companyName: "TC MFG شرکت سازنده توربو کمپرسور",
      mobile: "09121234567", phone: "02188776655", email: "info@tc.example", province: "تهران", city: "تهران",
      address: null, keyPerson: null, position: null, industry: null, economicCode: null, tags: null, notes: null,
      doNotContact: false, linksFrom: [{ fromId: "c-9", toId: "p-1", to: { id: "p-1", companyName: "دشتی", customerType: "حقیقی", position: "مدیر خرید", mobile: "09351112233", phone: null, email: "dashti@tc.example" } }],
    } };
    return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) };
  }) as never;
  const hostI = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
  const rootI = createRoot(hostI);
  let cardPressed = 0;
  await act(async () => {
    rootI.render(React.createElement("div", { onClick: () => { cardPressed++; } },
      React.createElement(CustomerInfoButton, { customerId: "c-9", name: "TC MFG" })));
  });
  ok("nothing is fetched until the name is pressed", askedI.length === 0);
  await act(async () => {
    (hostI.querySelector('[data-card-customer="c-9"]') as HTMLElement).dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
  });
  for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); });
  const modalI = dom.window.document.querySelector("[data-customer-info-modal]");
  ok("pressing the name reads that customer", askedI.length === 1 && askedI[0].includes("/api/customers/c-9"), askedI);
  ok("...and draws the number to ring and the linked people",
    (modalI?.textContent ?? "").includes("09121234567") && (modalI?.textContent ?? "").includes("دشتی"), modalI?.textContent);
  const linksI = modalI?.querySelector("[data-customer-info-links]")?.textContent ?? "";
  ok("a linked person carries their position, mobile and email",
    linksI.includes("مدیر خرید") && linksI.includes("09351112233") && linksI.includes("dashti@tc.example"), linksI);
  ok("the press does not reach the card beneath it", cardPressed === 0, cardPressed);
  await act(async () => {
    (modalI?.querySelector("[data-customer-info-rows]") as HTMLElement).dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
  });
  ok("a press inside the pop-up does not reach the card either", cardPressed === 0, cardPressed);
  act(() => { rootI.unmount(); });
  hostI.remove();
  const plainHost = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
  const plainRoot = createRoot(plainHost);
  act(() => { plainRoot.render(React.createElement(CustomerInfoButton, { customerId: null, name: "بدون شناسه" })); });
  ok("with no customer id it is plain text", !plainHost.querySelector("button") && (plainHost.textContent ?? "").includes("بدون شناسه"));
  act(() => { plainRoot.unmount(); });
  plainHost.remove();
  gi.fetch = realFetchI;
}

head("A document's notes: a file is content, and the delete is only where it is allowed");

/*
 * `ModuleNotesSection` is one component on four screens, and three of the
 * things asked of it here are invisible to a source scan: whether the submit
 * really carries the files it drew, whether a note with *only* a file can be
 * sent at all, and whether the delete is absent rather than merely styled away
 * on a note this reader may not remove.
 */
{
  const mHost = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
  const mRoot = createRoot(mHost);

  let added: { text: string; files: unknown[] | undefined } | null = null;
  let deleted: string | null = null;

  const file = { name: "confirm.pdf", size: "342 KB", url: "/uploads/note-files/a.pdf" };
  const notes = [
    {
      id: "n-1", text: "قیمت نهایی تأیید شد", author: "محمد مقدم",
      createdAt: new Date(Date.UTC(2026, 8, 16, 7, 5, 0)).toISOString(),
      attachments: [file], canDelete: true,
    },
    {
      id: "n-2", text: "یادداشت همکار", author: "رضا رضایی",
      createdAt: new Date(Date.UTC(2026, 8, 15, 7, 5, 0)).toISOString(),
      attachments: [], canDelete: false,
    },
  ];

  act(() => {
    mRoot.render(React.createElement(ModuleNotesSection, {
      notes: notes as never,
      // The argument is recorded **as given**, not defaulted: `files ?? []`
      // here would make the assertion below pass on a component that never
      // sends them, which is the check asserting nothing.
      onAddNote: (text: string, files?: unknown[]) => { added = { text, files }; },
      onDeleteNote: (id: string) => { deleted = id; },
    }));
  });

  /*
   * **The delete is absent, not hidden.** `opacity-0` plus a hover rule is how
   * this card already reveals the button, so a check that only asked whether it
   * was styled away would pass whatever the permission says.
   */
  const bins = [...mHost.querySelectorAll('button[title="حذف یادداشت"]')];
  ok("one delete for two notes", bins.length === 1, bins.length);
  act(() => { bins[0].dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
  ok("...and it is the one this reader wrote", deleted === "n-1", deleted);

  /* The stored files are drawn as links to where the bytes are. */
  const links = [...mHost.querySelectorAll("[data-note-files] a")] as HTMLAnchorElement[];
  ok("the note's file is drawn", links.length === 1, links.length);
  ok("...pointing at the uploaded path",
    links[0]?.getAttribute("href") === file.url, links[0]?.getAttribute("href"));
  ok("...named, so it can be recognised",
    mHost.textContent?.includes("confirm.pdf") === true);

  /*
   * **No Gregorian instant reaches the screen.** The card printed `createdAt`
   * exactly as it came off the wire, so a Persian screen carried
   * «2026-09-16T07:05:00.000Z».
   */
  const text = mHost.textContent ?? "";
  ok("no ISO timestamp is printed", !/\d{4}-\d{2}-\d{2}T/.test(text), text.slice(0, 200));
  ok("...a Shamsi date is", /1[34]\d{2}\/\d{2}\/\d{2}/.test(text), text.slice(0, 200));
  ok("...with the hour beside it", /ساعت \d{2}:\d{2}/.test(text), text.slice(0, 200));

  /*
   * **A file on its own is a note.** The submit is disabled with an empty box
   * and nothing attached, and has to come alive on the file alone — written the
   * other way it type-checks, renders perfectly, and refuses exactly the note
   * somebody meant to record.
   */
  const submit = [...mHost.querySelectorAll("button")]
    .find((b) => (b.textContent ?? "").includes("ثبت یادداشت")) as HTMLButtonElement;
  ok("the submit is drawn", !!submit);
  ok("...dead with nothing written and nothing attached", submit.disabled === true);

  const draft = mHost.querySelector("textarea") as HTMLTextAreaElement;
  act(() => {
    draft.value = "تأیید تلفنی مشتری";
    handlers(draft).onChange?.({ target: draft });
  });
  ok("...and alive once something is typed", submit.disabled === false);
  act(() => { submit.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
  ok("pressing it hands the words over",
    (added as { text: string } | null)?.text === "تأیید تلفنی مشتری",
    (added as { text: string } | null)?.text);
  /*
   * And an empty list rather than nothing, so the caller never has to tell
   * «no files» from «this build does not send files».
   */
  ok("...with a list of files beside them",
    Array.isArray((added as { files: unknown[] | undefined } | null)?.files),
    JSON.stringify(added));

  /* The picker is a real input the button reaches, not a decorative icon. */
  const picker = mHost.querySelector("[data-note-file-input]") as HTMLInputElement | null;
  ok("there is a file input to pick with", !!picker);
  ok("...taking more than one file", picker?.hasAttribute("multiple") === true);

  act(() => { mRoot.unmount(); });
  mHost.remove();
}

head("A document's notes can be corrected in place, by whoever may remove them");

{
  const eHost = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
  const eRoot = createRoot(eHost);
  let edited: { id: string; text: string; files: unknown[] } | null = null;
  let answer = false;
  const file = { name: "confirm.pdf", size: "342 KB", url: "/uploads/note-files/a.pdf" };
  const notes = [
    {
      id: "n-1", text: "قیمت نهایی تأیید شد", author: "محمد مقدم",
      createdAt: new Date(Date.UTC(2026, 8, 16, 7, 5, 0)).toISOString(),
      attachments: [file], canDelete: true, canEdit: true,
      editedAt: new Date(Date.UTC(2026, 8, 17, 7, 5, 0)).toISOString(),
    },
    {
      id: "n-2", text: "یادداشت همکار", author: "رضا رضایی",
      createdAt: new Date(Date.UTC(2026, 8, 15, 7, 5, 0)).toISOString(),
      attachments: [], canDelete: false, canEdit: false,
    },
  ];
  const render = (withEdit: boolean) => act(() => {
    eRoot.render(React.createElement(ModuleNotesSection, {
      notes: notes as never,
      onAddNote: () => undefined,
      onDeleteNote: () => undefined,
      ...(withEdit ? {
        onEditNote: (id: string, text: string, files: unknown[]) => {
          edited = { id, text, files };
          return answer;
        },
      } : {}),
    }));
  });

  render(false);
  ok("no pencil when the screen cannot save a correction",
    eHost.querySelectorAll("[data-note-edit]").length === 0);

  render(true);
  const pencils = [...eHost.querySelectorAll("[data-note-edit]")] as HTMLButtonElement[];
  ok("a pencil only on the note this reader may correct", pencils.length === 1, pencils.length);
  ok("a corrected note says so", eHost.querySelectorAll("[data-note-edited]").length === 1);

  act(() => { pencils[0].dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
  const box = eHost.querySelector("[data-note-edit-text]") as HTMLTextAreaElement | null;
  ok("the editor opens on the note's own words", box?.value === "قیمت نهایی تأیید شد", box?.value);
  ok("...with its files, removable",
    eHost.querySelectorAll("[data-note-edit-files] button").length === 1);

  act(() => {
    box!.value = "قیمت نهایی با ۵٪ تخفیف تأیید شد";
    handlers(box!).onChange?.({ target: box! });
  });
  // Remove the file, then save: the correction carries the list as it now stands.
  const removeFile = eHost.querySelector("[data-note-edit-files] button") as HTMLButtonElement;
  act(() => { removeFile.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });

  const save = () => eHost.querySelector("[data-note-edit-save]") as HTMLButtonElement | null;
  answer = false;
  await act(async () => { save()!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
  ok("pressing save hands over the id, the words and the files",
    (edited as { id: string } | null)?.id === "n-1"
      && (edited as { text: string } | null)?.text === "قیمت نهایی با ۵٪ تخفیف تأیید شد"
      && Array.isArray((edited as { files: unknown[] } | null)?.files)
      && (edited as { files: unknown[] } | null)?.files.length === 0,
    JSON.stringify(edited));
  ok("...and a refused correction keeps the editor open", !!eHost.querySelector("[data-note-editor]"));

  answer = true;
  await act(async () => { save()!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
  ok("a stored correction closes the editor", !eHost.querySelector("[data-note-editor]"));

  // Emptying a note is a deletion, not a correction: save goes dead.
  act(() => {
    ([...eHost.querySelectorAll("[data-note-edit]")][0] as HTMLButtonElement)
      .dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
  });
  const box2 = eHost.querySelector("[data-note-edit-text]") as HTMLTextAreaElement;
  act(() => {
    box2.value = "  ";
    handlers(box2).onChange?.({ target: box2 });
    (eHost.querySelector("[data-note-edit-files] button") as HTMLButtonElement | null)
      ?.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
  });
  ok("an emptied note cannot be saved", save()?.disabled === true);
  act(() => {
    (eHost.querySelector("[data-note-edit-cancel]") as HTMLButtonElement)
      .dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
  });
  ok("cancel closes the editor", !eHost.querySelector("[data-note-editor]"));

  act(() => { eRoot.unmount(); });
  eHost.remove();
}


head("The relationship picker asks the server for the opposite type");

/*
 * «تعریف ارتباط» is one component shared by the two customer forms — it had
 * been two, and the quick-add form's copy had no search box at all. Sharing it
 * closes that, and opens one failure no type-check can see: a picker that
 * queries **its own** customer type renders perfectly, searches perfectly, and
 * offers exactly the wrong half of the directory. Both answers are full of
 * plausible names, so nothing on the screen would say so.
 *
 * So this renders it over a stubbed fetch and reads the URL it really asked
 * for, and then types into the box and reads the URL again — because a search
 * input whose `onChange` never reaches the query is the «switch that does
 * nothing» fault, and it type-checks.
 */
{
  const gR = globalThis as unknown as Record<string, unknown>;
  const realFetchR = gR.fetch;
  const askedR: string[] = [];
  gR.fetch = (async (url: string) => {
    askedR.push(String(url));
    const body = {
      success: true,
      rows: [
        { id: "c1", customerType: "حقیقی", companyName: "علی رضایی", firstName: "علی", lastName: "رضایی", position: "مدیر خرید", industry: null },
        { id: "c2", customerType: "حقیقی", companyName: "زهرا احمدی", firstName: "زهرا", lastName: "احمدی", position: "کارشناس", industry: null },
      ],
      total: 2, page: 1, pageSize: 25, totalPages: 1,
    };
    return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) };
  }) as never;

  const hostR = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
  const rootR = createRoot(hostR);
  const settleR = async () => {
    for (let i = 0; i < 12; i++) await act(async () => { await Promise.resolve(); });
  };

  const toggled: string[] = [];
  await act(async () => {
    rootR.render(React.createElement(RelationPicker, {
      // A company's form, so the picker must go looking for **people**.
      customerType: "حقوقی",
      selected: [],
      onToggle: (id: string) => { toggled.push(id); },
    }));
  });
  await settleR();

  ok("the picker queries the customers endpoint",
    askedR.some((u) => u.includes("/api/customers")), askedR.join(" | "));
  /*
   * The half that matters. A link joins the opposite type, so a company's form
   * asks for حقیقی — encoded, since it travels in a query string.
   */
  ok("...for the opposite customer type",
    askedR.some((u) => u.includes(encodeURIComponent("حقیقی"))),
    askedR.join(" | "));
  ok("...and never for its own",
    !askedR.some((u) => u.includes(encodeURIComponent("حقوقی"))),
    askedR.join(" | "));

  /* The search box has to reach the query, or it narrows nothing. */
  const boxR = hostR.querySelector("input[type=\"text\"]") as HTMLInputElement | null;
  ok("there is a search box to type in", !!boxR);
  const beforeR = askedR.length;
  await act(async () => {
    // Driven through the control's own handler, the way every typing test in
    // this file does — jsdom dispatches the event but React 19 reads its props.
    boxR!.value = "رضایی";
    handlers(boxR!).onChange?.({ target: boxR });
  });
  // The term is debounced, so the request lands a moment later.
  await act(async () => { await new Promise((r) => setTimeout(r, 400)); });
  await settleR();
  ok("typing reaches the server query",
    askedR.slice(beforeR).some((u) => u.includes(encodeURIComponent("رضایی"))),
    askedR.slice(beforeR).join(" | "));

  /*
   * The results list is the one element in this application allowed a scrollbar
   * inside a form, and it is allowed it *by name*. Drawn without the marker the
   * exemption in `test:rules` stops matching and the rule goes back to being
   * enforced, which is the behaviour wanted — but the marker also has to be on
   * the element that really scrolls, which only a render can say.
   */
  const resultsR = hostR.querySelector("[data-relation-results]") as HTMLElement | null;
  ok("the results list is marked as a picker's results", !!resultsR);
  ok("...and it is the element carrying the scroll",
    (resultsR?.className ?? "").includes("overflow-y-auto"), resultsR?.className);

  /* And a tick reaches the caller, rather than being a checkbox that draws. */
  const firstBox = hostR.querySelector("input[type=\"checkbox\"]") as HTMLInputElement | null;
  ok("the candidates are drawn as ticks", !!firstBox);
  await act(async () => {
    firstBox?.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
  });
  await settleR();
  ok("ticking one reaches the caller", toggled.length === 1, JSON.stringify(toggled));

  act(() => { rootR.unmount(); });
  hostR.remove();
  gR.fetch = realFetchR;
}


head("A condition on «یکی از این‌ها باشد» names more than one value");

/*
 * Reported as a rule the assistant refused to build: «اگر پروژه در وضعیت جدید
 * **یا** در حال مذاکره بود». Conditions are ANDed and there were four
 * operators, so two values of one field was not a condition at all.
 *
 * The operator alone is not the whole of it: a single dropdown beside `in`
 * would be a control that contradicts the operator it answers — pick «یکی از
 * این‌ها باشد», then be able to name exactly one. That is the failure this
 * renders for, because ticks that draw perfectly and never call back
 * type-check, read perfectly and leave the rule holding one value.
 */
{
  const hostC = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
  const rootC = createRoot(hostC);
  const OPTIONS = ["جدید", "در حال مذاکره", "برنده (موفق)"];

  let stored = "";
  const draw = (operator: string, value: string, options: readonly string[] = OPTIONS) =>
    act(() => {
      rootC.render(React.createElement(ConditionValueField, {
        field: "status",
        operator,
        value,
        options,
        onChange: (next: string) => { stored = next; },
      }));
    });

  /* -- `equals` keeps the single dropdown it always had -- */
  draw("equals", "جدید");
  ok("an ordinary condition draws one dropdown",
    !!hostC.querySelector("select") && !hostC.querySelector("[data-condition-values]"));

  /* -- `in` draws a tick per value -- */
  draw("in", "");
  const ticks = [...hostC.querySelectorAll("[data-condition-values] input[type=\"checkbox\"]")];
  ok("«یکی از این‌ها باشد» draws a tick per value", ticks.length === OPTIONS.length, ticks.length);
  ok("...and no single-value dropdown beside it", !hostC.querySelector("select"));

  /*
   * The half a type-check cannot see: the tick has to reach the caller, and
   * with the value the rule will be stored under.
   */
  await act(async () => {
    (ticks[0] as HTMLInputElement).dispatchEvent(
      new dom.window.MouseEvent("click", { bubbles: true }));
  });
  ok("ticking one writes it back", stored === "جدید", stored);

  /* And a second tick **adds** rather than replacing — the whole point. */
  draw("in", stored);
  const ticks2 = [...hostC.querySelectorAll("[data-condition-values] input[type=\"checkbox\"]")];
  await act(async () => {
    (ticks2[1] as HTMLInputElement).dispatchEvent(
      new dom.window.MouseEvent("click", { bubbles: true }));
  });
  ok("ticking a second adds to the list", stored === "جدید، در حال مذاکره", stored);

  /* What is already stored is drawn as ticked, or the form forgets on reopen. */
  draw("in", "جدید، در حال مذاکره");
  const ticks3 = [...hostC.querySelectorAll("[data-condition-values] input[type=\"checkbox\"]")]
    .map((el) => (el as HTMLInputElement).checked);
  ok("a stored list comes back ticked",
    JSON.stringify(ticks3) === JSON.stringify([true, true, false]), ticks3);

  /* Unticking removes just that one. */
  const boxes4 = [...hostC.querySelectorAll("[data-condition-values] input[type=\"checkbox\"]")];
  await act(async () => {
    (boxes4[0] as HTMLInputElement).dispatchEvent(
      new dom.window.MouseEvent("click", { bubbles: true }));
  });
  ok("unticking removes only that value", stored === "در حال مذاکره", stored);

  /*
   * A field with no closed list — a figure, a free-text value — still gets a
   * typed box under `in`, where the person's own comma is the separator. A tick
   * grid over no options would be an empty row saying nothing.
   */
  draw("in", "الف، ب", []);
  ok("a field with no list falls back to a typed box",
    !!hostC.querySelector("input[type=\"text\"]")
    && !hostC.querySelector("[data-condition-values]"));

  /*
   * A stored value the list does not hold — the reported rule: the result typed
   * as «دریافت پیش فاکتور تایید شد» while the list says «…پیش‌فاکتور تأیید شد».
   * It must be drawn and named, not left to the placeholder.
   */
  const RESULTS = ["دریافت پیش‌فاکتور تأیید شد", "موکول به تاریخ دیگر"];
  draw("equals", "دریافت پیش فاکتور تایید شد", RESULTS);
  const sel = hostC.querySelector("[data-condition-select]") as HTMLSelectElement;
  ok("a value the list does not hold is kept on the control",
    !!sel && sel.value === "دریافت پیش فاکتور تایید شد", sel?.value);
  ok("...and named as not in the list", !!hostC.querySelector("[data-condition-stale]"));
  draw("equals", "دریافت پیش‌فاکتور تأیید شد", RESULTS);
  ok("a value from the list raises no warning", !hostC.querySelector("[data-condition-stale]"));

  act(() => { rootC.unmount(); });
  hostC.remove();
}

/*
 * The website price-request panel.
 *
 * Two failures here are invisible to every other layer. A save button whose
 * handler never sends the token — or sends the masked hint it was shown — is
 * a control that draws, reads and does nothing, which type-checks perfectly;
 * and the token box must never be *seeded* from what the server sent back,
 * because the server sends a hint («••••3456») and seeding from it would post
 * those characters as the real token the next time somebody pressed save.
 */
{
  const gW = globalThis as unknown as Record<string, unknown>;
  const realFetchW = gW.fetch;
  const askedW: { url: string; method: string; body: unknown }[] = [];
  gW.fetch = (async (url: string, init?: { method?: string; body?: string }) => {
    const method = String(init?.method ?? "GET");
    let parsed: unknown = null;
    try { parsed = init?.body ? JSON.parse(init.body) : null; } catch { parsed = null; }
    askedW.push({ url: String(url), method, body: parsed });

    /*
     * The configuration answers for whichever source the URL named. A card
     * whose calls pointed at the *other* source would render perfectly and
     * report the wrong feed's state — which no type-check can see, so the
     * stub echoes the source back and the assertions read it.
     */
    const source = String(url).includes("/FORM/") ? "FORM" : "ADVISOR";
    const config = {
      source,
      feedUrl: source === "FORM"
        ? "https://site.ir/wp-json/ata-rfq/v1/erp-feed"
        : "https://site.ir/wp-json/ata/v1/rfq/erp-feed",
      tokenHint: "••••3456", active: true, ownerUserId: "u1",
      startAfterId: 47, refusal: null,
    };
    const report = {
      lastRunAt: 0, lastOkAt: 0, lastError: null, lastImported: 0,
      baselineDrawnAt: null, running: false,
    };
    const body = String(url).includes("/imports")
      ? { success: true, imports: [] }
      : String(url).includes("/api/users")
        ? { success: true, rows: [{ id: "u1", fullName: "محمد مقدم", isActive: true }], total: 1, page: 1, pageSize: 200, totalPages: 1 }
        : { success: true, config, report };
    return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) };
  }) as never;

  const hostW = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
  const rootW = createRoot(hostW);
  const settleW = async () => {
    for (let i = 0; i < 12; i++) await act(async () => { await Promise.resolve(); });
  };

  await act(async () => { rootW.render(React.createElement(WebRfqPanel, { source: "ADVISOR" })); });
  await settleW();

  ok("the panel reads its configuration",
    askedW.some((r) => r.url.includes("/api/web-rfq/ADVISOR/config") && r.method === "GET"));
  ok("...and the log of what has arrived",
    askedW.some((r) => r.url.includes("/api/web-rfq/ADVISOR/imports")));
  ok("...and asks about no other source",
    !askedW.some((r) => r.url.includes("/FORM/")));

  /*
   * The stored token comes back as a hint and nothing else. If the box were
   * seeded from it, the bullets would be posted as the token and the feed
   * would start refusing on the next save — silently, since the panel would
   * report a successful write.
   */
  const boxes = Array.from(hostW.querySelectorAll("input")) as HTMLInputElement[];
  const tokenBox = boxes.find((b) => b.getAttribute("type") === "password");
  ok("the token box is never seeded from the masked hint", tokenBox?.value === "");
  ok("...and the hint is shown so the stored token is recognisable",
    hostW.textContent?.includes("••••3456") === true);

  const before = askedW.length;
  const saveBtn = hostW.querySelector("[data-web-rfq-save]") as HTMLButtonElement | null;
  await act(async () => { saveBtn?.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
  await settleW();

  const saved = askedW.slice(before).find((r) => r.method === "PUT");
  ok("pressing save really writes", !!saved);
  const body = (saved?.body ?? {}) as Record<string, unknown>;
  ok("...to this card's own source", saved?.url.includes("/api/web-rfq/ADVISOR/config") === true);
  ok("...sending the address that is in the box", body.feedUrl === "https://site.ir/wp-json/ata/v1/rfq/erp-feed");
  ok("...and a blank token, which the server reads as «unchanged»", body.token === "");
  ok("...never the masked hint", body.token !== "••••3456");
  /*
   * The line the site's history sits below. Sent back as the number it is —
   * a save that dropped it would leave it null, and the next poll would draw
   * it again from wherever the site had got to by then.
   */
  ok("...and the line, as a number", body.startAfterId === 47);

  /*
   * Blank is «draw it again», zero is «import everything», and the two must
   * not collapse into each other: a falsy check would turn an emptied box
   * into a request for the site's whole history, which is the one thing the
   * line exists to prevent.
   */
  const lineBox = hostW.querySelector("[data-web-rfq-line]") as HTMLInputElement | null;
  ok("the line is drawn in a box somebody can correct", !!lineBox && lineBox.value === "47");

  // React 19 does not observe the native value setter here, so the component's
  // own handler is driven — which is what is under test anyway.
  const setLine = (value: string) => {
    const box = hostW.querySelector("[data-web-rfq-line]") as HTMLInputElement;
    box.value = value;
    handlers(box).onChange?.({ target: box });
  };

  const beforeBlank = askedW.length;
  await act(async () => { setLine(""); });
  await act(async () => { saveBtn?.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
  await settleW();
  const blanked = askedW.slice(beforeBlank).find((r) => r.method === "PUT");
  ok("an emptied box asks for the line to be drawn again",
    (blanked?.body as Record<string, unknown>)?.startAfterId === null);

  const beforeZero = askedW.length;
  await act(async () => { setLine("0"); });
  await act(async () => { saveBtn?.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
  await settleW();
  const zeroed = askedW.slice(beforeZero).find((r) => r.method === "PUT");
  ok("...and a typed zero is a decision, not the same as blank",
    (zeroed?.body as Record<string, unknown>)?.startAfterId === 0);

  const beforeSync = askedW.length;
  const syncBtn = hostW.querySelector("[data-web-rfq-sync]") as HTMLButtonElement | null;
  await act(async () => { syncBtn?.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
  await settleW();
  ok("«همگام‌سازی حالا» reaches the server",
    askedW.slice(beforeSync).some((r) => r.url.includes("/api/web-rfq/ADVISOR/sync") && r.method === "POST"));

  act(() => { rootW.unmount(); });
  hostW.remove();

  /*
   * The second card, and the one assertion this whole block exists for.
   *
   * One component draws both, so a spec whose calls pointed at the other
   * source would render perfectly, fill in perfectly, and report the wrong
   * plugin's last error under this plugin's name. Nothing but driving it can
   * see that — the prop is a string either way — so the second card is
   * rendered and every URL it asked for is read.
   */
  {
    const hostF = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
    const rootF = createRoot(hostF);
    const before2 = askedW.length;
    await act(async () => { rootF.render(React.createElement(WebRfqPanel, { source: "FORM" })); });
    await settleW();
    const mine = askedW.slice(before2).filter((r) => r.url.includes("/api/web-rfq/"));
    ok("the second card asks about the second source",
      mine.some((r) => r.url.includes("/api/web-rfq/FORM/config"))
      && mine.some((r) => r.url.includes("/api/web-rfq/FORM/imports")));
    ok("...and about no other, whatever the first card asked",
      mine.length > 0 && mine.every((r) => r.url.includes("/api/web-rfq/FORM/")));
    ok("...and draws its own plugin's address as the placeholder",
      (Array.from(hostF.querySelectorAll("input")) as HTMLInputElement[])
        .some((b) => b.value.includes("ata-rfq/v1/erp-feed")));
    /*
     * The markers carry the source too, so a render test cannot press the
     * wrong card's button and report the right one as working.
     */
    ok("its own controls are addressable as its own",
      !!hostF.querySelector("[data-web-rfq-save='FORM']")
      && !!hostF.querySelector("[data-web-rfq-sync='FORM']"));
    act(() => { rootF.unmount(); });
    hostF.remove();
  }

  gW.fetch = realFetchW;
}


/*
 * The after-sales list is a row that opens.
 *
 * Two things here cannot be seen from the source. A disclosure whose state
 * never reaches the block reads perfectly and type-checks — `prev.add(id)` on
 * a Set returns the same object, so React compares it equal and nothing
 * redraws — and the fault this replaced was the opposite shape: the detail was
 * always drawn, which is what made a dozen open cases fill two screens.
 *
 * And «دلیل برگشت» is the field that was blank on every card in the module,
 * because the list query never selected it and the adapter wrote `""` over it.
 * A render test is the only thing that can say it now arrives: both halves
 * type-check either way.
 */
{
  const gA = globalThis as unknown as Record<string, unknown>;
  const realFetchA = gA.fetch;
  const askedA: string[] = [];

  const serviceRow = {
    id: "svc-1", projectId: "p-1", itemName: "فلومتر التراسونیک",
    status: "در حال بررسی",
    proformaNumber: "QT-ATA-05-38-P1", proformaItemName: null,
    issueDescription: "نشتی از محل اتصال",
    actionsTaken: "باز شد\nواشر تعویض شد",
    customerRequest: "دستگاه از روز اول نشتی دارد",
    requestDateJalali: "1405/06/20",
    startDateJalali: "1405/06/25", endDateJalali: null, returnDateJalali: null,
    createdBy: "محمد مقدم",
    // A real ISO instant, which is what the column answers with — and what the
    // card used to print verbatim on a Persian screen.
    createdAt: "2026-09-21T14:03:11.000Z",
    project: { id: "p-1", code: "ATA-05-38", name: "پتروشیمی نمونه" },
    _count: { items: 2 },
    customValues: null,
  };

  gA.fetch = (async (url: string) => {
    askedA.push(String(url));
    const body = String(url).includes("/api/after-sales")
      ? { success: true, rows: [serviceRow], total: 1, page: 1, pageSize: 50, totalPages: 1 }
      : { success: true, rows: [], total: 0, page: 1, pageSize: 25, totalPages: 1 };
    return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) };
  }) as never;

  const hostA = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
  const rootA = createRoot(hostA);
  const settleA = async () => {
    for (let i = 0; i < 14; i++) await act(async () => { await Promise.resolve(); });
  };

  await act(async () => {
    rootA.render(React.createElement(AfterSalesServicesView, {
      settings: DEFAULT_SETTINGS as never,
      currentUser: { id: "u-1", fullName: "محمد مقدم" } as never,
    }));
  });
  await settleA();

  const toggle = () => hostA.querySelector("[data-after-sales-toggle='svc-1']") as HTMLElement | null;
  const detail = () => hostA.querySelector("[data-after-sales-detail='svc-1']");

  ok("the record is drawn as a row", !!toggle());
  ok("...naming the goods and the job on one line",
    (toggle()?.textContent ?? "").includes("فلومتر التراسونیک")
    && (toggle()?.textContent ?? "").includes("پتروشیمی نمونه"));
  /*
   * Closed by default. Opened, a list of a dozen cases is the wall of cards
   * this replaced — which was the whole of the report.
   */
  ok("nothing is expanded until it is pressed", detail() === null);
  ok("...so the reason is genuinely absent rather than merely hidden",
    !(hostA.textContent ?? "").includes("نشتی از محل اتصال"));

  await act(async () => {
    toggle()?.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
  });
  await settleA();

  ok("pressing the row opens it", !!detail());
  /*
   * The three free-text blocks. «دلیل برگشت» is the one that was blank on
   * every card: selected by nobody, blanked by the adapter, drawn as an empty
   * paragraph. It arrives now, and so does the customer's own account, which
   * the record had nowhere to keep at all.
   */
  ok("...showing the reason the goods came back",
    (detail()?.textContent ?? "").includes("نشتی از محل اتصال"));
  ok("...and what the customer said",
    (detail()?.textContent ?? "").includes("دستگاه از روز اول نشتی دارد"));
  ok("...and every line of what was done, not only the first",
    (detail()?.textContent ?? "").includes("باز شد")
    && (detail()?.textContent ?? "").includes("واشر تعویض شد"));
  ok("...and the day the request arrived, beside the day the goods did",
    (detail()?.textContent ?? "").includes("1405/06/20")
    && (detail()?.textContent ?? "").includes("1405/06/25"));
  /*
   * The timestamp. `.split(' ')[0]` on an ISO instant finds no space, so the
   * whole «2026-09-21T14:03:11.000Z» was printed; and the fold has to read the
   * **local** calendar fields, or the date is a day out on this UTC+03:30 host.
   */
  ok("the record's own timestamp is Shamsi, not the ISO instant",
    !(detail()?.textContent ?? "").includes("2026-09-21T"));
  ok("...and reads as a Persian date", /14\d\d\/\d\d\/\d\d/.test(detail()?.textContent ?? ""));

  /*
   * Pressing the row opens nothing else. The edit button beside it is what
   * fetches the record; a disclosure that also opened the form would make the
   * list unreadable with one press.
   */
  ok("opening a row fetches no record",
    !askedA.some((u) => /\/api\/after-sales\/svc-1$/.test(u)));

  await act(async () => {
    toggle()?.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
  });
  await settleA();
  ok("pressing it again closes it", detail() === null);

  act(() => { rootA.unmount(); });
  hostA.remove();
  gA.fetch = realFetchA;
}

/**
 * A notification leads somewhere, and «اعلان‌ها» has something to lead from.
 *
 * Two faults a type-check cannot see, one behind the other. The panel's rows
 * were not clickable at all, and the one thing on them that was — the project
 * name — called a handler the embedding screen never passed in. And the tab
 * **returned early out of the only query that fills it**, so in the embed it
 * showed the module notices alone: a list that never loads renders exactly
 * like a list with nothing in it.
 *
 * The click target is the other half: a reply must lead to the **referral**,
 * not to the reply — the feed draws no row of its own for an answer, so a
 * jump naming one would scroll to an element that is not there, and both
 * spellings compile and read perfectly.
 */
{
  const gN = globalThis as unknown as Record<string, unknown>;
  const realFetchN = gN.fetch;
  const askedN: string[] = [];

  const referralRow = {
    id: "ref-1",
    status: "در انتظار اقدام",
    actionRequired: "لطفاً دیتاشیت را بررسی کن",
    assignedByUserId: "u-1", assignedByName: "محمد مقدم",
    assignedToUserId: "u-2", assignedToName: "مهندس رضایی",
    createdAt: "2026-09-20T08:00:00.000Z",
    activityId: "act-1",
    messages: [{
      id: "msg-1", text: "بررسی شد، مشکلی ندارد",
      responderUserId: "u-2", responderName: "مهندس رضایی",
      createdAt: "2026-09-21T09:00:00.000Z",
    }],
    activity: {
      id: "act-1", text: "لطفاً دیتاشیت را بررسی کن",
      createdAt: "2026-09-20T08:00:00.000Z",
      group: {
        id: "grp-1", categoryName: "پیش‌فاکتور",
        project: { id: "proj-1", code: "ATA-05-38", name: "پتروشیمی نمونه", customer: null },
      },
    },
  };

  const postedN: { url: string; body: unknown }[] = [];
  gN.fetch = (async (url: string, init?: { method?: string; body?: string }) => {
    askedN.push(String(url));
    if (init?.method === "POST") postedN.push({ url: String(url), body: init.body ? JSON.parse(init.body) : null });
    const body = String(url).includes("/api/referrals")
      ? { success: true, rows: [referralRow], total: 1, page: 1, pageSize: 200, totalPages: 1 }
      : { success: true, rows: [], unread: 0, total: 0, page: 1, pageSize: 200, totalPages: 1 };
    return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) };
  }) as never;

  const hostN = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
  const rootN = createRoot(hostN);
  const settleN = async () => {
    for (let i = 0; i < 14; i++) await act(async () => { await Promise.resolve(); });
  };
  const jumps: unknown[] = [];

  await act(async () => {
    rootN.render(React.createElement(ReferralsView, {
      embedded: true,
      notificationsOnly: true,
      settings: DEFAULT_SETTINGS as never,
      currentUser: { id: "u-1", fullName: "محمد مقدم" } as never,
      onOpenNotification: (jump: unknown) => { jumps.push(jump); },
    } as never));
  });
  await settleN();

  /*
   * The query the tab used to skip. Asserted on the URL rather than on the
   * rows, because «no rows» is what the fault looked like from the screen.
   */
  ok("the notices tab asks for the referrals behind it",
    askedN.some((u) => /\/api\/referrals\?/.test(u)));
  ok("...for both directions, since a reply either way is news to the other",
    askedN.some((u) => /\/api\/referrals\?[^"]*scope=mine/.test(u)));

  /* The group is folded until somebody opens it, exactly as the feed is. */
  const headers = Array.from(hostN.querySelectorAll<HTMLElement>("div"))
    .filter((el) => (el.textContent ?? "").includes("۱ اعلان")
      || (el.textContent ?? "").includes("1 اعلان"));
  ok("a notice group is drawn", headers.length > 0);
  await act(async () => {
    headers[headers.length - 1]?.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
  });
  await settleN();

  const item = hostN.querySelector<HTMLElement>("[id^='notification-item-']");
  ok("...and opens to the reply", item !== null);

  /*
   * «ثبت وظیفه» on a notice makes a task for the reader about that job — and
   * pressing it is not pressing the notice, which would jump to the feed.
   */
  const toTask = hostN.querySelector<HTMLElement>("[data-task-from-reply]");
  ok("a reply offers to become a task", toTask !== null);
  await act(async () => {
    toTask?.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
  });
  await settleN();
  ok("...without following the notice", jumps.length === 0, jumps);
  ok("...seeded with the reply's own words",
    hostN.textContent?.includes("ثبت وظیفه برای خودم") === true);
  const saveTask = Array.from(hostN.querySelectorAll<HTMLButtonElement>("button"))
    .filter((el) => (el.textContent ?? "").trim() === "ثبت وظیفه").pop();
  await act(async () => { saveTask?.click(); });
  await settleN();
  const created = postedN.find((x) => /\/api\/tasks$/.test(x.url))?.body as Record<string, unknown> | undefined;
  ok("...and creates it on the reader's own list, about that project",
    created?.assignedToUserId === "u-1" && created?.relatedToId === "proj-1"
    && created?.relatedToType === "پروژه" && created?.title === "بررسی شد، مشکلی ندارد",
    created);

  await act(async () => {
    item?.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
  });
  await settleN();

  ok("pressing a notice leads somewhere", jumps.length === 1);
  /*
   * The referral's own message, not the reply — and its category, or the feed
   * would open the job and leave the reader hunting for the conversation.
   */
  ok("...to the referral's message rather than the answer",
    (jumps[0] as { activityId?: string })?.activityId === "act-1");
  ok("...in the category it was raised under",
    (jumps[0] as { groupId?: string })?.groupId === "grp-1");
  ok("...in its own project",
    (jumps[0] as { projectId?: string })?.projectId === "proj-1");

  act(() => { rootN.unmount(); });
  hostN.remove();
  gN.fetch = realFetchN;
}

/**
 * A module notice opens the message it is about, read or unread.
 *
 * «فقط صفحه فعالیت‌ها باز می‌شه و باید توی دسته‌بندی‌ها دنبال پیغام بگردم»:
 * the jump carried the project alone. It carries the category and the message
 * the server resolved now — on a notice already read exactly as on a new one —
 * and following an unread one reads it.
 */
{
  const gM = globalThis as unknown as Record<string, unknown>;
  const realFetchM = gM.fetch;
  const putM: string[] = [];
  const notices = [
    { id: "n-read", module: "فعالیت‌ها", title: "پیام جدید در خرید", description: "علی نوشت: بار رسید",
      projectId: "proj-1", groupId: "grp-1", activityId: "act-1", isRead: true, createdAt: "2026-10-01T08:00:00.000Z" },
    { id: "n-new", module: "ارجاعات", title: "ارجاع جدید", description: "رضا شما را نام برد",
      projectId: "proj-2", groupId: "grp-2", activityId: "act-2", isRead: false, createdAt: "2026-10-02T08:00:00.000Z" },
  ];
  gM.fetch = (async (url: string, init?: { method?: string }) => {
    if (init?.method === "PUT") putM.push(String(url));
    const body = String(url).includes("/api/notifications")
      ? { success: true, rows: notices, unread: 1, total: 2, page: 1, pageSize: 200, totalPages: 1 }
      : { success: true, rows: [], read: [], total: 0, page: 1, pageSize: 200, totalPages: 1 };
    return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) };
  }) as never;
  const hostM = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
  const rootM = createRoot(hostM);
  const settleM = async () => {
    for (let i = 0; i < 14; i++) await act(async () => { await Promise.resolve(); });
  };
  const jumpsM: { projectId?: string; groupId?: string; activityId?: string }[] = [];
  await act(async () => {
    rootM.render(React.createElement(ReferralsView, {
      embedded: true,
      notificationsOnly: true,
      settings: DEFAULT_SETTINGS as never,
      currentUser: { id: "u-1", fullName: "محمد مقدم" } as never,
      onOpenNotification: (jump: never) => { jumpsM.push(jump); },
    } as never));
  });
  await settleM();

  const textOf = (id: string) => hostM.querySelector<HTMLElement>(`#module-notification-${id} p`);
  ok("both notices are drawn", textOf("n-read") !== null && textOf("n-new") !== null);
  await act(async () => {
    textOf("n-read")?.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
  });
  await settleM();
  ok("a read notice's text leads to its message, in its category",
    jumpsM[0]?.projectId === "proj-1" && jumpsM[0]?.groupId === "grp-1" && jumpsM[0]?.activityId === "act-1",
    jumpsM);
  ok("...without writing anything", putM.length === 0, putM);
  await act(async () => {
    textOf("n-new")?.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
  });
  await settleM();
  ok("an unread notice leads there too",
    jumpsM[1]?.groupId === "grp-2" && jumpsM[1]?.activityId === "act-2", jumpsM);
  ok("...and is read on the way", putM.some((u) => /\/api\/notifications\/n-new\/read/.test(u)), putM);

  act(() => { rootM.unmount(); });
  hostM.remove();
  gM.fetch = realFetchM;
}

/**
 * A project's tab shows the job's own work, and ticks it off from there.
 *
 * Two things only a render can say. The rows are columned with the board's own
 * `taskBoardLane`, so a **next action parked until its day** belongs in «در
 * انتظار» here exactly as it does there — a comparator written for this screen
 * would type-check and read perfectly while putting it in the wrong column.
 * And the tick has to reach the server with **two keys**: a whole-record write
 * compiles just as well and silently writes the list's copy back over anything
 * changed since.
 */
{
  const gP = globalThis as unknown as Record<string, unknown>;
  const realFetchP = gP.fetch;
  const askedP: { url: string; body: unknown }[] = [];

  const reportBody = {
    success: true,
    projectId: "p-1",
    quotes: [{
      id: "q-1", proformaNumber: "QT-1", proformaType: "FINANCIAL", status: "ارسال شده",
      outcome: "برنده", currency: "دلار", finalAmount: "100", sentDateJalali: "1405/06/01",
      issueDateJalali: "1405/06/01", ageDays: 30, followUpState: "OPEN", deferredUntilJalali: null,
      settled: true, followUpHealth: null, nextAction: null, nextActionDueDateJalali: null,
      nextActionAssignee: null, nextActionTaskId: null,
      history: [{
        taskId: "h-1", title: "تماس پیگیری قیمت", completedAtJalali: "1405/06/10",
        result: "تأیید نهایی خرید",
        note: "مشتری سفارش را تأیید کرد", assignee: "مهندس رضایی",
      }],
    }],
    tasksWithheld: false,
    tasksTruncated: false,
    tasks: [
      {
        id: "t-open", title: "تماس با سازنده", description: "قیمت نهایی را بگیر",
        status: "برای انجام", taskKind: "GENERAL", priority: "بالا",
        dueDateJalali: "1405/07/10", createdAt: "2026-09-20T08:00:00.000Z",
        assignedToName: "مهندس رضایی", createdByName: "محمد مقدم",
        relatedToType: "project", relatedToId: "p-1", relatedToName: "پتروشیمی نمونه",
        proformaNumber: null, completionNote: null, completedAtJalali: null,
      },
      {
        // Parked until its day: the board puts this in «در انتظار مشتری», and
        // so must this screen.
        id: "t-parked", title: "پیگیری ارسال مدارک", description: null,
        status: "برای انجام", taskKind: "NEXT_ACTION", priority: "متوسط",
        dueDateJalali: "1499/01/01", createdAt: "2026-09-21T08:00:00.000Z",
        assignedToName: "محمد مقدم", createdByName: "محمد مقدم",
        relatedToType: "پروژه", relatedToId: "p-1", relatedToName: "پتروشیمی نمونه",
        proformaNumber: null, completionNote: null, completedAtJalali: null,
      },
      {
        id: "t-done", title: "ارسال نقشه‌ها", description: null,
        status: "انجام شده", taskKind: "GENERAL", priority: "متوسط",
        dueDateJalali: null, createdAt: "2026-09-10T08:00:00.000Z",
        assignedToName: "محمد مقدم", createdByName: "محمد مقدم",
        relatedToType: "project", relatedToId: "p-1", relatedToName: "پتروشیمی نمونه",
        proformaNumber: null, completionNote: "به ایمیل مشتری ارسال شد", completedAtJalali: "1405/07/01",
      },
    ],
    summary: {
      quotes: 0, chaseable: 0, settled: 0, withoutNextAction: 0, overdue: 0,
      followUps: 0, lastFollowUpDateJalali: null, lastFollowUpResult: null, openTasks: 2,
    },
  };

  gP.fetch = (async (url: string, init?: { method?: string; body?: string }) => {
    askedP.push({ url: String(url), body: init?.body ? JSON.parse(init.body) : null });
    const body = String(url).includes("/api/sales-follow-up/project/")
      ? reportBody
      : { success: true, rows: [], total: 0, page: 1, pageSize: 50, totalPages: 1 };
    return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) };
  }) as never;

  const hostP = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
  const rootP = createRoot(hostP);
  const settleP = async () => {
    for (let i = 0; i < 14; i++) await act(async () => { await Promise.resolve(); });
  };

  await act(async () => {
    rootP.render(React.createElement(ProjectFollowUpTab, {
      projectId: "p-1",
      settings: DEFAULT_SETTINGS as never,
      currentUser: { fullName: "محمد مقدم" },
    } as never));
  });
  await settleP();

  const row = (id: string) => hostP.querySelector<HTMLElement>(`#project-task-${id}`);
  const historyText = hostP.querySelector<HTMLElement>('[data-follow-up-history="h-1"]')?.textContent ?? "";
  ok("a recorded chase shows its result and the note written with it",
    historyText.includes("تأیید نهایی خرید") && historyText.includes("یادداشت")
      && historyText.includes("مشتری سفارش را تأیید کرد") && historyText.includes("تماس پیگیری قیمت"), historyText);
  ok("...and not the chase's «شرح اقدام بعدی»", !historyText.includes("شرح اقدام بعدی"));
  ok("the job's ordinary work is drawn on its follow-up tab", row("t-open") !== null);
  ok("...with what it is for, not only its title",
    (row("t-open")?.textContent ?? "").includes("قیمت نهایی را بگیر"));
  ok("...and who it is on",
    (row("t-open")?.textContent ?? "").includes("مهندس رضایی"));

  /*
   * The board's own column rule, on a card whose *status* says «برای انجام»
   * while its date says otherwise — which is exactly the pair a comparator
   * written here would get wrong.
   */
  ok("a next action parked until its day reads as waiting",
    (row("t-parked")?.textContent ?? "").includes(LANE_LABELS.WAITING),
    row("t-parked")?.textContent);
  /*
   * And the card beside it, whose *status* is the same word, does not — which
   * is the pair that says the column really came from `taskBoardLane` rather
   * than from the status a comparator here would have read.
   */
  ok("...while work that can be picked up now reads as to-do",
    (row("t-open")?.textContent ?? "").includes(LANE_LABELS.TODO)
    && !(row("t-open")?.textContent ?? "").includes(LANE_LABELS.WAITING));

  /* Finished work is behind one press, so the list is what is still to do. */
  ok("finished work is not drawn until it is asked for", row("t-done") === null);
  await act(async () => {
    hostP.querySelector<HTMLElement>("#project-tasks-toggle-done")
      ?.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
  });
  await settleP();
  ok("...and is, once it is", row("t-done") !== null);
  ok("...carrying what was done", (row("t-done")?.textContent ?? "").includes("به ایمیل مشتری"));

  /* The tick: the modal opens, and the write carries two keys. */
  await act(async () => {
    hostP.querySelector<HTMLElement>("#project-task-complete-t-open")
      ?.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
  });
  await settleP();
  const noteBox = hostP.querySelector<HTMLTextAreaElement>("#task-completion-note");
  ok("the tick opens the board's own completion modal", noteBox !== null);

  const before = askedP.length;
  await act(async () => {
    hostP.querySelector<HTMLElement>("#task-completion-confirm")
      ?.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
  });
  await settleP();
  const write = askedP.slice(before).find((a) => /\/api\/tasks\/t-open$/.test(a.url));
  ok("...and the tick reaches the task", !!write, askedP.slice(before).map((a) => a.url));
  ok("...writing the status, the note and its files and nothing else",
    Object.keys((write?.body ?? {}) as Record<string, unknown>).sort().join(",")
      === "completionAttachments,completionNote,status",
    Object.keys((write?.body ?? {}) as Record<string, unknown>).sort().join(","));

  act(() => { rootP.unmount(); });
  hostP.remove();
  gP.fetch = realFetchP;
}

/*
 * The board's headline is the tick, so the record needs a door of its own.
 *
 * The screen decides what a press is *for* (`cardPressTarget`), which a rule
 * test holds; what only a render can show is that the board draws the way back
 * to the record, that it is drawn on a task and not on a referral — which has
 * no edit box here and is answered in its own thread — and that the two
 * controls really hand over different things. `onClick={() => onOpen(card)}`
 * on the pencil type-checks and reads perfectly.
 */
head("The work board: the record is one press away from the headline");
{
  const hostE = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
  const rootE = createRoot(hostE);

  const openedE: string[] = [];
  const editedE: string[] = [];

  const cardsE = [
    {
      kind: "task" as const, id: "t1", title: "ثبت سفارش خرید",
      createdAt: "2026-01-01", priority: "متوسط", status: "برای انجام",
    },
    {
      kind: "referral" as const, id: "r1", title: "لطفاً دیتاشیت را چک کن",
      createdAt: "2026-01-02", status: "در انتظار اقدام", replies: 0,
    },
  ];

  const renderE = (withEdit: boolean) => act(() => {
    rootE.render(React.createElement(WorkBoard, {
      cards: cardsE,
      sort: "date" as const,
      today: "1405/01/10",
      load: null,
      selected: new Set<string>(),
      moving: false,
      onToggleSelect: () => {},
      onMove: () => {},
      onOpen: (card: { kind: string; id: string }) => { openedE.push(`${card.kind}:${card.id}`); },
      ...(withEdit
        ? { onEdit: (card: { kind: string; id: string }) => { editedE.push(`${card.kind}:${card.id}`); } }
        : {}),
    }));
  });

  // A caller with no edit box draws no button, rather than one that does
  // nothing — the switch-that-does-nothing fault, on a control.
  renderE(false);
  ok("a board given no edit handler draws no edit button",
    !hostE.querySelector("#work-board-edit-task:t1"));

  renderE(true);
  const buttonE = (id: string) => ([...hostE.querySelectorAll("button")] as HTMLButtonElement[])
    .find((el) => el.id === id);

  ok("the task card offers the record beside its badges", !!buttonE("work-board-edit-task:t1"));
  // A referral is answered on its thread, which the headline opens; an edit
  // button there would be a control onto a form it does not have.
  ok("...and a referral card does not", !buttonE("work-board-edit-referral:r1"));

  act(() => {
    buttonE("work-board-edit-task:t1")!
      .dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
  });
  ok("pressing it asks for the record", editedE.join(",") === "task:t1", editedE);
  ok("...and completes nothing", openedE.length === 0, openedE);

  act(() => {
    buttonE("work-board-open-task:t1")!
      .dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
  });
  ok("the headline is still the press the screen routes", openedE.join(",") === "task:t1", openedE);
  ok("...and opens no edit box of its own", editedE.join(",") === "task:t1", editedE);

  act(() => { rootE.unmount(); });
  hostE.remove();
}

head("Referral thread: «@» in a reply names a colleague, the feed's own box");
{
  const { default: ReferralThread } = await import("../src/components/ReferralThread");
  const submittedM: { text: string }[] = [];
  const hostM = document.createElement("div");
  document.body.appendChild(hostM);
  const rootM = createRoot(hostM);
  await act(async () => {
    rootM.render(React.createElement(ReferralThread, {
      referral: { id: "refM", status: "در انتظار اقدام", actionRequired: "x", assignedToUserId: "u1", assignedByUserId: "u2" },
      currentUserId: "u1",
      formatDate: () => "",
      // The board's pop-up hides the forward picker and passes these alone.
      mentionUsers: [
        { id: "u1", fullName: "خودم کاربر" },
        { id: "u3", fullName: "مریم کاظمی" },
      ],
      onSubmit: async (body: { text: string }) => { submittedM.push(body); },
    }));
  });
  const boxM = hostM.querySelector("#referral-reply-refM") as HTMLTextAreaElement;
  ok("the reply box rendered", !!boxM);
  await act(async () => {
    boxM.value = "لطفاً @مری";
    boxM.selectionStart = boxM.value.length;
    boxM.selectionEnd = boxM.value.length;
    handlers(boxM).onChange?.({ target: boxM, currentTarget: boxM });
  });
  const listM = hostM.querySelector("[data-mention-list]");
  ok("typing @ opens the colleague list", !!listM);
  const optM = listM?.querySelector("button") as HTMLButtonElement | null;
  await act(async () => {
    (handlers(optM as Element) as { onMouseDown?: (e: unknown) => void })
      .onMouseDown?.({ preventDefault: () => {} });
  });
  ok("picking completes the name", boxM.value === "لطفاً @مریم کاظمی ", boxM.value);
  ok("the thread says a referral will be raised",
    (hostM.querySelector("[data-thread-mentions]")?.textContent ?? "").includes("مریم کاظمی"));
  await act(async () => {
    boxM.value = "@خودم کاربر ";
    boxM.selectionStart = boxM.value.length;
    handlers(boxM).onChange?.({ target: boxM, currentTarget: boxM });
  });
  ok("the writer is not offered to themselves", !hostM.querySelector("[data-thread-mentions]"));
  // A colleague named again: the deadline control appears, and its answer
  // reaches the submit; with nobody named no deadline key is sent at all.
  await act(async () => {
    boxM.value = "@مریم کاظمی لطفاً بررسی کن";
    boxM.selectionStart = boxM.value.length;
    handlers(boxM).onChange?.({ target: boxM, currentTarget: boxM });
  });
  const byAssignee = hostM.querySelector("[data-thread-mentions] [data-referral-due-by-assignee]") as HTMLInputElement | null;
  ok("naming a colleague offers a deadline", !!byAssignee);
  await act(async () => { handlers(byAssignee!).onChange?.({ target: { checked: true } }); });
  const sendM = Array.from(hostM.querySelectorAll("button")).find((b) => (b.textContent ?? "").includes("ارسال پیام")) as HTMLButtonElement | undefined;
  await act(async () => {
    sendM?.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
    for (let k = 0; k < 6; k++) await Promise.resolve();
  });
  const sentM = submittedM[0] as { dueDateByAssignee?: boolean; dueDate?: string } | undefined;
  ok("the deadline answer reaches the submit", sentM?.dueDateByAssignee === true && sentM?.dueDate === "", sentM);
  ok("...and the control resets after sending", !hostM.querySelector("[data-thread-mentions]"));
  await act(async () => {
    boxM.value = "یک پاسخ ساده";
    handlers(boxM).onChange?.({ target: boxM, currentTarget: boxM });
  });
  await act(async () => {
    sendM?.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
    for (let k = 0; k < 6; k++) await Promise.resolve();
  });
  ok("a reply naming nobody sends no deadline", submittedM[1] !== undefined && !("dueDateByAssignee" in (submittedM[1] as object)), submittedM[1]);
  act(() => { rootM.unmount(); });
  hostM.remove();
}

head("Referral thread: a reply carries several uploaded files");
{
  const { default: ReferralThread } = await import("../src/components/ReferralThread");
  const uploaded: string[] = [];
  const submitted: unknown[] = [];
  const hostF = document.createElement("div");
  document.body.appendChild(hostF);
  const rootF = createRoot(hostF);
  await act(async () => {
    rootF.render(React.createElement(ReferralThread, {
      referral: {
        id: "ref1", status: "در انتظار اقدام", actionRequired: "بررسی کنید",
        assignedToUserId: "u1", assignedByUserId: "u2",
        messages: [{ text: "", responderUserId: "u2", attachments: [
          { name: "a.pdf", size: "1 KB", url: "/uploads/referral-files/a.pdf" },
          { name: "b.pdf", size: "2 KB", url: "/uploads/referral-files/b.pdf" },
        ] }],
      },
      currentUserId: "u1",
      formatDate: () => "",
      onUploadFile: async (file: File) => { uploaded.push(file.name); return `/uploads/referral-files/${file.name}`; },
      onSubmit: async (body: unknown) => { submitted.push(body); },
    }));
  });

  const stored = hostF.querySelectorAll("[data-thread-files] a");
  ok("a stored message draws every file it carries", stored.length === 2, stored.length);
  ok("...as links to the uploaded path",
    stored[0]?.getAttribute("href") === "/uploads/referral-files/a.pdf", stored[0]?.getAttribute("href"));

  const input = hostF.querySelector("[data-thread-file-input]") as HTMLInputElement | null;
  ok("the picker takes several files", !!input && input.multiple);
  const picked = [
    new dom.window.File(["x"], "one.pdf"),
    new dom.window.File(["y"], "two.jpg"),
  ];
  await act(async () => {
    handlers(input!).onChange?.({ target: { files: picked, value: "" } });
    for (let k = 0; k < 6; k++) await Promise.resolve();
  });
  ok("each picked file is uploaded", uploaded.join(",") === "one.pdf,two.jpg", uploaded);

  const send = Array.from(hostF.querySelectorAll("button"))
    .find((b) => /ارسال|ثبت پاسخ/.test(b.textContent ?? "")) as HTMLButtonElement | undefined;
  ok("there is a send button", !!send);
  await act(async () => {
    send?.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
    for (let k = 0; k < 6; k++) await Promise.resolve();
  });
  const body = submitted[0] as { attachments?: { url: string }[] } | undefined;
  ok("both files reach the submit, by their uploaded paths",
    (body?.attachments ?? []).map((f) => f.url).join(",")
      === "/uploads/referral-files/one.pdf,/uploads/referral-files/two.jpg", body);

  act(() => { rootF.unmount(); });
  hostF.remove();
}

/*
 * A card's project code and name open that project.
 *
 * The press must reach the project with the card's own id and must not also
 * open the card — both halves type-check whether the `stopPropagation` and
 * the jump are there or not. A customer-only line leads nowhere.
 */
head("The work board: the project line opens the project");
{
  const hostG = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
  const rootG = createRoot(hostG);
  const openedG: string[] = [];
  const jumpsG: unknown[] = [];
  const cardsG = [
    {
      kind: "task" as const, id: "t1", title: "تماس با سازنده",
      createdAt: "2026-01-01", priority: "متوسط", status: "برای انجام",
      context: { code: "ATA-05-44", name: "گیج های فشار", customerName: "فراسو" },
      projectJump: { projectId: "p-44" },
    },
    {
      kind: "referral" as const, id: "r1", title: "دیتاشیت را چک کن",
      createdAt: "2026-01-02", status: "در انتظار اقدام", replies: 0,
      context: { code: "ATA-05-45", name: "فلومتر", customerName: null },
      projectJump: { projectId: "p-45", groupId: "g1", activityId: "a1" },
    },
    {
      kind: "task" as const, id: "t2", title: "پیگیری مشتری",
      createdAt: "2026-01-03", priority: "متوسط", status: "برای انجام",
      context: { code: "", name: "", customerName: "فراسو" },
      projectJump: null,
    },
  ];
  act(() => {
    rootG.render(React.createElement(WorkBoard, {
      cards: cardsG, sort: "date" as const, today: "1405/01/10", load: null,
      selected: new Set<string>(), moving: false,
      onToggleSelect: () => {}, onMove: () => {},
      onOpen: (card: { kind: string; id: string }) => { openedG.push(`${card.kind}:${card.id}`); },
      onOpenProject: (jump: unknown) => { jumpsG.push(jump); },
    }));
  });
  const links = [...hostG.querySelectorAll("[data-card-project]")] as HTMLAnchorElement[];
  ok("each card naming a project draws its line as a link", links.length === 2, links.length);
  ok("...with an address a new tab can open",
    links.every((el) => el.tagName === "A" && /[?&]view=projects&projectId=/.test(el.getAttribute("href") ?? "")),
    links.map((el) => el.getAttribute("href")));
  const link44 = links.find((el) => el.getAttribute("data-card-project") === "p-44");
  act(() => { link44!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
  ok("pressing it hands over that project's id",
    JSON.stringify(jumpsG) === JSON.stringify([{ projectId: "p-44" }]), jumpsG);
  ok("...and does not open the card as well", openedG.length === 0, openedG);
  const link45 = links.find((el) => el.getAttribute("data-card-project") === "p-45");
  act(() => { link45!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
  ok("a referral's line opens the conversation it came from",
    JSON.stringify(jumpsG[1]) === JSON.stringify({ projectId: "p-45", groupId: "g1", activityId: "a1" }), jumpsG);
  const ctrlClick = new dom.window.MouseEvent("click", { bubbles: true, cancelable: true, ctrlKey: true });
  act(() => { link44!.dispatchEvent(ctrlClick); });
  ok("a ctrl-click is left to the browser: no in-app jump, default not prevented",
    jumpsG.length === 2 && !ctrlClick.defaultPrevented, { jumps: jumpsG.length, prevented: ctrlClick.defaultPrevented });
  act(() => { rootG.unmount(); });
  hostG.remove();
}

/*
 * Correcting the catalogue from inside the configurator.
 *
 * The rules are covered by `test:rules`; what a render can see is that the
 * pencil opens a form seeded with the stored value, that saving hands the host
 * a mutation that renames (not adds), that a removal is asked twice before it
 * writes, and that a value a SKU uses is refused without a write at all.
 */
head("Configurator: an option is edited and removed in place");
{
  const productC = {
    id: "p1", displayName: "فلومتر", code: "FM",
    features: [{ id: "f1", name: "جنس", options: [{ id: "o1", value: "316" }, { id: "o2", value: "304" }] }],
    variants: [{ id: "v1", sku: "FM-A1", attributes: { "جنس": "316" }, stockLevel: 0, minStockLevel: 0 }],
    configRules: [],
  } as unknown as Product;
  const writes: Product[] = [];
  const hostC = document.createElement("div");
  document.body.appendChild(hostC);
  const rootC = createRoot(hostC);
  act(() => {
    rootC.render(React.createElement(ProductConfiguratorModal, {
      product: productC, selections: {}, onSelectionsChange: () => undefined,
      onCancel: () => undefined, onConfirm: () => undefined, confirmLabel: "تایید", intro: "",
      onCatalogueEdit: async (mutate: (full: Product) => Product) => { writes.push(mutate(productC)); },
    }));
  });
  const byId = (id: string) => hostC.querySelector(`#${id}`) as HTMLElement | null;
  act(() => { byId("configurator-edit-option-o2")!.click(); });
  const nameBox = byId("configurator-new-name") as HTMLInputElement;
  ok("the pencil opens the form on the stored value", nameBox?.value === "304", nameBox?.value);
  act(() => { handlers(nameBox).onChange?.({ target: { value: "استیل 304" } }); });
  await act(async () => { byId("configurator-new-submit")!.click(); });
  ok("saving renames the option rather than adding one",
    writes.length === 1 && writes[0].features![0].options.length === 2
      && writes[0].features![0].options[1].value === "استیل 304", writes[0]?.features);

  act(() => { byId("configurator-remove-option-o1")!.click(); });
  ok("the bin asks before it writes", writes.length === 1 && !!byId("configurator-remove-submit"));
  await act(async () => { byId("configurator-remove-submit")!.click(); });
  ok("a value a SKU uses is refused without a write", writes.length === 1, writes.length);
  ok("...and the refusal is said", /SKU/.test(hostC.textContent ?? ""));

  act(() => { byId("configurator-remove-option-o2")!.click(); });
  await act(async () => { byId("configurator-remove-submit")!.click(); });
  ok("an unused value is removed",
    writes.length === 2 && writes[1].features![0].options.map((o) => o.id).join(",") === "o1", writes[1]?.features);
  act(() => { rootC.unmount(); });
  hostC.remove();
}

/*
 * «خواندن همه» clears both kinds the badge counts.
 *
 * A reply is read per message and a module notice per row, and the server's
 * `read-all` knows only the second — a button calling it alone renders
 * perfectly and leaves every unread reply on the badge.
 */
head("Notifications: «خواندن همه» marks replies and notices together");
{
  const gR = globalThis as unknown as Record<string, unknown>;
  const realFetchR = gR.fetch;
  const posts: { url: string; body: string }[] = [];
  const refRow = {
    id: "ref-9", status: "در انتظار اقدام", actionRequired: "x",
    assignedByUserId: "u-1", assignedToUserId: "u-2", createdAt: "2026-09-20T08:00:00.000Z",
    activityId: "act-9",
    messages: [{ id: "msg-9", text: "پاسخ", responderUserId: "u-2", responderName: "رضایی", createdAt: "2026-09-21T09:00:00.000Z" }],
    activity: { id: "act-9", text: "x", createdAt: "2026-09-20T08:00:00.000Z",
      group: { id: "g9", categoryName: "خرید", project: { id: "p9", code: "ATA-1", name: "پ", customer: null } } },
  };
  gR.fetch = (async (url: string, init?: { method?: string; body?: string }) => {
    const u = String(url);
    if (init?.method === "POST") posts.push({ url: u, body: String(init.body ?? "") });
    const body = u.includes("/api/referrals")
      ? { success: true, rows: [refRow], total: 1, page: 1, pageSize: 200, totalPages: 1 }
      : u.includes("/api/read-receipts") && init?.method !== "POST"
        ? { success: true, read: [] }
        : u.includes("/api/notifications") && init?.method !== "POST"
          ? { success: true, rows: [{ id: "n1", module: "tasks", title: "ت", description: "د", isRead: false, createdAt: "2026-09-21T09:00:00.000Z" }], unread: 1, total: 1, page: 1, pageSize: 200, totalPages: 1 }
          : { success: true, marked: 1 };
    return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) };
  }) as never;
  const hostR = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
  const rootR = createRoot(hostR);
  const settleR = async () => { for (let i = 0; i < 14; i++) await act(async () => { await Promise.resolve(); }); };
  await act(async () => {
    rootR.render(React.createElement(ReferralsView, {
      embedded: true, notificationsOnly: true, settings: DEFAULT_SETTINGS as never,
      currentUser: { id: "u-1", fullName: "محمد مقدم" } as never,
    } as never));
  });
  await settleR();
  const btn = hostR.querySelector<HTMLButtonElement>("#notifications-mark-all-read");
  ok("the button is drawn while something is unread", !!btn, hostR.textContent?.slice(0, 200));
  await act(async () => { btn?.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
  await settleR();
  ok("...and marks the module notices read", posts.some((p) => p.url.includes("/api/notifications/read-all")), posts);
  ok("...and the unread replies with them", posts.some((p) => p.url.includes("/api/read-receipts") && p.body.includes("msg-9")), posts);
  act(() => { rootR.unmount(); });
  hostR.remove();
  gR.fetch = realFetchR;
}


head("Ad effectiveness: the reports are derived from the rows, weighted");
{
  const gA = globalThis as unknown as Record<string, unknown>;
  const realFetchA = gA.fetch;
  const asked: string[] = [];
  const posted: { url: string; body: string }[] = [];
  const campaigns = [
    { id: "a1", code: "cp1", runDateJalali: "1404/11/13", channel: "پیامک", topic: "معرفی کلی", audience: "خبرنامه",
      audienceSize: 314, directCost: 2100000, responses: 5, linkedProjects: 3, linkedWon: 0, leads: 1, sales: 0, revenue: 0, quality: null, notes: null, createdByName: null },
    { id: "a2", code: "cp7", runDateJalali: "1405/01/23", channel: "پیامک", topic: "دعوت", audience: "خبرنامه",
      audienceSize: 1875, directCost: 18400000, responses: 20, linkedProjects: 0, linkedWon: 0, leads: null, sales: null, revenue: null, quality: 3, notes: null, createdByName: null },
  ];
  gA.fetch = (async (url: string, init?: { method?: string; body?: string }) => {
    const u = String(url);
    asked.push(u);
    if (init?.method === "POST") posted.push({ url: u, body: String(init.body ?? "") });
    const body = init?.method === "POST"
      ? { success: true, campaign: campaigns[0] }
      : { success: true, campaigns, truncated: false };
    return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) };
  }) as never;
  const hostA = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
  const rootA = createRoot(hostA);
  const settleA = async () => { for (let i = 0; i < 14; i++) await act(async () => { await Promise.resolve(); }); };
  await act(async () => {
    rootA.render(React.createElement(AdEffectivenessView, { settings: DEFAULT_SETTINGS as never }));
  });
  await settleA();
  ok("ads screen: reads its own endpoint", asked.some((u) => u.includes("/api/ad-campaigns")), asked);
  const row = hostA.querySelector('[data-ad-group-row="پیامک"]')?.textContent ?? "";
  // All campaign spending divided by the three attributed projects.
  ok("ads screen: CPL uses attributed projects and all channel spending",
    row.includes("6,833,333") , row);
  ok("ads screen: both campaigns are in the channel's spend", row.includes("20,500,000"), row);

  await act(async () => {
    hostA.querySelector<HTMLButtonElement>("#ad-tab-data")?.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
  });
  await settleA();
  ok("ads screen: the data tab lists each campaign", !!hostA.querySelector('[data-ad-campaign="cp7"]'));
  const cp7 = hostA.querySelector('[data-ad-campaign="cp7"]')?.textContent ?? "";
  ok("ads screen: an unrecorded measure shows «—», not zero", cp7.includes("—"), cp7);

  await act(async () => {
    hostA.querySelector<HTMLButtonElement>("#ad-new")?.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
  });
  await settleA();
  ok("ads screen: «کمپین جدید» opens the form", !!hostA.querySelector("#ad-campaign-form"));
  ok("ads screen: leads are shown as a read-only project count", hostA.querySelector<HTMLInputElement>('[aria-label="سرنخ خودکار کمپین"]')?.readOnly === true);
  act(() => { rootA.unmount(); });
  hostA.remove();
  gA.fetch = realFetchA;
}

head("Meeting minutes: an assigned action can be finalised without a deadline");
{
  const gM = globalThis as unknown as Record<string, unknown>;
  const realFetchM = gM.fetch;
  const posted: { url: string; body: string }[] = [];
  const saved = {
    id: "m1", code: "MOM-0507-001", title: "جلسه هماهنگی", meetingDateJalali: "1405/07/09",
    startTime: null, endTime: null, place: null, summary: null, projects: [],
    status: "DRAFT", attendees: [], absentees: [],
    nextMeetingDateJalali: null, attachments: [], createdByUserId: "u1", createdByName: "علی",
    finalizedByName: null, createdAt: "2026-10-01", canEdit: true, itemCount: 1, actionCount: 1,
    openActionCount: 0, topicCount: 0, topics: [],
  };
  // A meeting that walked through a project and then an internal subject.
  const topicItem = (id: string, text: string) => ({
    id, topicId: null, lineNo: 1, text, kind: "DECISION", assignees: [], dueDateJalali: null, state: "NONE", tasks: [],
  });
  const mixed = {
    ...saved, id: "m2", code: "MOM-0507-002", title: "جلسه هفتگی", summary: "خلاصه کلی جلسه",
    projects: [{ id: "p1", code: "ATA-05-38", name: "پالایشگاه", customerName: "نفت آفتاب" }],
    topicCount: 2, itemCount: 2, actionCount: 0,
    topics: [
      { id: "t1", lineNo: 1, title: "نقشه‌های پروژه", projectId: "p1", projectCode: "ATA-05-38", projectName: "پالایشگاه",
        customerName: "نفت آفتاب", discussion: "دو روش مطرح شد", conclusion: "طبق ISA", items: [topicItem("i1", "نقشه‌ها با ISA")] },
      { id: "t2", lineNo: 2, title: "استراتژی داخلی", projectId: null, projectCode: null, projectName: null,
        customerName: null, discussion: "محرمانه", conclusion: null, items: [topicItem("i2", "بند داخلی")] },
    ],
  };
  const askedM: string[] = [];
  const deletedM: string[] = [];
  const actionRow = {
    itemId: "it1", lineNo: 1, text: "ارسال دیتاشیت", dueDateJalali: "1405/07/20", state: "OPEN",
    assignees: [{ userId: "u2", name: "رضا" }], tasks: [], meetingId: "m1", meetingCode: "MOM-0507-001",
    meetingTitle: "جلسه هماهنگی", meetingDateJalali: "1405/07/09", meetingStatus: "FINAL",
    topicTitle: "هماهنگی", projectId: null, projectCode: null, projectName: null,
  };
  gM.fetch = (async (url: string, init?: { method?: string; body?: string }) => {
    const u = decodeURIComponent(String(url));
    askedM.push(u);
    if (init?.method === "POST" || init?.method === "PUT") posted.push({ url: u, body: String(init.body ?? "") });
    if (init?.method === "DELETE") deletedM.push(u);
    let body: unknown = { success: true, rows: [], total: 0, page: 1, pageSize: 25, totalPages: 1 };
    if (u.startsWith("/api/meetings/actions")) {
      body = { success: true, rows: [actionRow], total: 1, page: 1, pageSize: 50, totalPages: 1 };
    } else if (u === "/api/meetings/m1") {
      body = { success: true, meeting: saved };
    } else if (u === "/api/meetings/m2") {
      body = { success: true, meeting: mixed };
    } else if (u.startsWith("/api/meetings/open-actions")) {
      body = { success: true, items: [] };
    } else if (u.startsWith("/api/meetings?") && u.includes("project=p1")) {
      body = { success: true, rows: [mixed], total: 1, page: 1, pageSize: 25, totalPages: 1 };
    } else if (init?.method === "PUT") {
      body = { success: true, meeting: mixed, createdTasks: 0, cancelledTasks: 0 };
    } else if (u.startsWith("/api/users")) {
      body = { success: true, rows: [{ id: "u1", fullName: "علی" }, { id: "u2", fullName: "رضا" }], total: 2, page: 1, pageSize: 200, totalPages: 1 };
    } else if (init?.method === "POST") {
      body = { success: true, meeting: { ...saved, status: "FINAL" }, createdTasks: 1, cancelledTasks: 0 };
    }
    return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) };
  }) as never;
  invalidateUserDirectory();

  const hostM = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
  const rootM = createRoot(hostM);
  const settleM = async () => { for (let i = 0; i < 14; i++) await act(async () => { await Promise.resolve(); }); };
  const click = async (el: Element | null) => {
    await act(async () => { el?.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
    await settleM();
  };
  await act(async () => {
    rootM.render(React.createElement(MeetingsView, {
      currentUser: { id: "u1", fullName: "علی", permissions: {} } as never,
    }));
  });
  await settleM();
  await click(hostM.querySelector("#meeting-new"));
  const titleBox = hostM.querySelector<HTMLInputElement>("#meeting-title");
  ok("meetings screen: «صورتجلسه جدید» opens the form", !!titleBox);
  await act(async () => {
    titleBox!.value = "جلسه هماهنگی";
    handlers(titleBox!).onChange?.({ target: titleBox, currentTarget: titleBox });
  });
  ok("meetings screen: a new meeting opens on its first topic", !!hostM.querySelector('[data-topic-card="1"]'));
  const topicTitle = hostM.querySelector<HTMLInputElement>('[data-topic-card="1"] [data-topic-title]');
  await act(async () => {
    topicTitle!.value = "ارسال مدارک";
    handlers(topicTitle!).onChange?.({ target: topicTitle, currentTarget: topicTitle });
  });
  await click(hostM.querySelector('[data-topic-card="1"] [data-add-item]'));
  const text = hostM.querySelector<HTMLTextAreaElement>('[data-topic-card="1"] [data-meeting-item="1"] textarea');
  await act(async () => {
    text!.value = "ارسال دیتاشیت به مشتری";
    handlers(text!).onChange?.({ target: text, currentTarget: text });
  });
  await click(hostM.querySelector('[data-meeting-item="1"] [data-item-kind="ACTION"]'));
  const pick = hostM.querySelector<HTMLSelectElement>('[data-meeting-item="1"] [data-add-assignee]');
  ok("meetings screen: an action offers its assignee picker", !!pick);
  await click(hostM.querySelector("#meeting-finalize"));
  ok("meetings screen: finalising still requires an assignee",
    posted.length === 0 && /مسئول/.test(hostM.querySelector("[data-meeting-error]")?.textContent ?? ""));
  await act(async () => {
    handlers(pick!).onChange?.({ target: { value: "u2" }, currentTarget: { value: "u2" } });
  });
  await settleM();
  ok("meetings screen: the picked colleague is drawn on the item",
    !!hostM.querySelector('[data-meeting-item="1"] [data-assignee="u2"]'));

  await click(hostM.querySelector("#meeting-finalize"));
  const finalised = posted[0] ? JSON.parse(posted[0].body) : null;
  ok("meetings screen: finalising without a deadline posts to the meetings endpoint",
    posted[0]?.url === "/api/meetings" && finalised?.finalize === true, posted);
  ok("meetings screen: the action still carries its assignee and has an empty due date",
    finalised?.topics?.[0]?.title === "ارسال مدارک" && finalised.topics[0].projectId === null
    && finalised.topics[0].items?.[0]?.kind === "ACTION" && finalised.topics[0].items[0].assignees?.[0]?.userId === "u2"
    && finalised.topics[0].items[0].dueDate === null, finalised?.topics);
  ok("meetings screen: the project is set per topic",
    finalised && !("projectId" in finalised) && !("items" in finalised));
  ok("meetings screen: the person writing it is an attendee by default",
    finalised?.attendees?.some((a: { userId?: string }) => a.userId === "u1"), finalised?.attendees);

  /* -- the saved minutes print from the form -- */
  // jsdom has no layout, so no ResizeObserver; the preview only uses it to scale.
  const gR = globalThis as unknown as Record<string, unknown>;
  if (!gR.ResizeObserver) {
    gR.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
    (dom.window as unknown as Record<string, unknown>).ResizeObserver = gR.ResizeObserver;
  }
  await click(hostM.querySelector("#meeting-print"));
  ok("meetings screen: «چاپ / PDF» opens the preview of the saved minutes",
    !!hostM.querySelector("[data-meeting-print]") && !!hostM.querySelector("[data-meeting-print] iframe"));
  await click(hostM.querySelector('[aria-label="بستن پیش‌نمایش"]'));
  ok("meetings screen: ...and the preview closes", !hostM.querySelector("[data-meeting-print]"));

  /* -- the actions of every meeting, in a tab of their own -- */
  await click(hostM.querySelector('[aria-label="بستن"]'));
  await click(hostM.querySelector("#meeting-view-actions"));
  ok("meetings screen: the actions tab asks its own endpoint, open ones by default",
    askedM.some((u) => u.startsWith("/api/meetings/actions") && u.includes("state=open")), askedM);
  ok("meetings screen: each action names its meeting",
    (hostM.querySelector('[data-meeting-action="it1"]')?.textContent ?? "").includes("MOM-0507-001"));
  const stateBox = hostM.querySelector<HTMLSelectElement>("#meeting-action-state");
  await act(async () => {
    handlers(stateBox!).onChange?.({ target: { value: "done" }, currentTarget: { value: "done" } });
  });
  await settleM();
  ok("meetings screen: the state filter reaches the query",
    askedM.some((u) => u.startsWith("/api/meetings/actions") && u.includes("state=done")), askedM);
  await click(hostM.querySelector('[data-action-meeting="m1"]'));
  ok("meetings screen: pressing the meeting opens those minutes",
    askedM.includes("/api/meetings/m1") && !!hostM.querySelector("#meeting-title"), askedM);

  /* -- the next topic -- */
  await click(hostM.querySelector('[aria-label="بستن"]'));
  await click(hostM.querySelector("#meeting-view-meetings"));
  await click(hostM.querySelector("#meeting-new"));
  await click(hostM.querySelector("#meeting-add-topic"));
  ok("meetings screen: «موضوع بعدی» adds a second topic", !!hostM.querySelector('[data-topic-card="2"]'));
  ok("meetings screen: ...internal until a project is chosen",
    (hostM.querySelector('[data-topic-card="2"] [data-topic-scope]')?.textContent ?? "") === "داخلی");
  await click(hostM.querySelector('[aria-label="بستن"]'));

  act(() => { rootM.unmount(); });
  hostM.remove();

  /* -- seen from a project: that project's topics only, the rest kept -- */
  const hostP = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
  const rootP = createRoot(hostP);
  await act(async () => {
    rootP.render(React.createElement(MeetingsView, {
      currentUser: { id: "u1", fullName: "علی", permissions: {} } as never,
      projectId: "p1", projectLabel: "ATA-05-38 — پالایشگاه",
    }));
  });
  await settleM();
  const rowP = hostP.querySelector('[data-meeting-row="m2"]');
  ok("project tab: the open-action badge counts this project's piece only (none here)",
    !rowP?.querySelector("[data-open-actions]"));
  ok("project tab: the row names this project's topic, not the internal one",
    (rowP?.textContent ?? "").includes("نقشه‌های پروژه") && !(rowP?.textContent ?? "").includes("استراتژی داخلی"));
  await act(async () => { rowP?.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
  await settleM();
  ok("project tab: the form draws one topic", hostP.querySelectorAll("[data-topic-card]").length === 1);
  const formText = hostP.querySelector("[data-meeting-topics]")?.textContent ?? "";
  ok("project tab: ...this project's, never the internal subject",
    !formText.includes("استراتژی داخلی") && !hostP.textContent?.includes("محرمانه"));
  ok("project tab: ...and says nothing about the others", !hostP.querySelector("[data-hidden-topics]")
    && !(hostP.textContent ?? "").includes("موضوع دیگر"));
  ok("project tab: the meeting's general summary is not drawn", !hostP.textContent?.includes("خلاصه کلی جلسه"));
  posted.length = 0;
  await act(async () => { hostP.querySelector("#meeting-save-draft")?.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
  await settleM();
  const putBody = posted[0] ? JSON.parse(posted[0].body) : null;
  ok("project tab: saving sends every topic back, the hidden one unchanged",
    posted[0]?.url === "/api/meetings/m2" && putBody?.topics?.length === 2
    && putBody.topics[1].id === "t2" && putBody.topics[1].discussion === "محرمانه"
    && putBody.summary === "خلاصه کلی جلسه", putBody?.topics);
  ok("project tab: only «چاپ بخش این پروژه» is offered",
    !!hostP.querySelector("#meeting-print-project") && !hostP.querySelector("#meeting-print"));
  await act(async () => { hostP.querySelector("#meeting-print-project")?.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
  await settleM();
  ok("project tab: the preview is of this project's part",
    (hostP.querySelector("[data-meeting-print] h3")?.textContent ?? "").includes("بخش پروژه ATA-05-38"));

  await act(async () => { hostP.querySelector('[aria-label="بستن پیش‌نمایش"]')?.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
  await settleM();
  /* -- deleting from a project removes its piece and keeps the rest -- */
  ok("project tab: delete is offered as this project's piece",
    (hostP.querySelector("#meeting-delete")?.textContent ?? "").includes("حذف بخش این پروژه"));
  posted.length = 0;
  await act(async () => { hostP.querySelector("#meeting-delete")?.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
  await settleM();
  const yes = [...hostP.querySelectorAll("button")].find((b) => (b.textContent ?? "").includes("بله، حذف"));
  await act(async () => { yes?.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
  await settleM();
  const pieceBody = posted[0] ? JSON.parse(posted[0].body) : null;
  ok("project tab: ...a save, not a delete, with only the other topics left",
    posted[0]?.url === "/api/meetings/m2" && deletedM.length === 0
    && pieceBody?.topics?.length === 1 && pieceBody.topics[0].id === "t2", pieceBody?.topics);

  act(() => { rootP.unmount(); });
  hostP.remove();
  gM.fetch = realFetchM;
  invalidateUserDirectory();
}


/*
 * After a quotation's note: the stage is the project's manual override, and
 * nothing else. The PUT names two keys — a whole project written back from a
 * note would overwrite everything edited on the project since — and the task
 * button hands over to the next-action form rather than writing anything.
 */
head("Note follow-up: the stage writes two keys, the task opens the form");
{
  const gN = globalThis as unknown as Record<string, unknown>;
  const realFetchN = gN.fetch;
  const callsN: { url: string; method: string; body: unknown }[] = [];
  gN.fetch = async (url: unknown, init?: { method?: string; body?: string }) => {
    const method = init?.method ?? "GET";
    callsN.push({ url: String(url), method, body: init?.body ? JSON.parse(init.body) : null });
    const project = { id: "pj1", stage: method === "PUT" ? "در حال بررسی فنی" : "جدید", manualStage: null, manualStageLocked: false };
    return { ok: true, status: 200, json: async () => ({ success: true, project }), text: async () => "{}" } as unknown as Response;
  };
  const settleN = async () => { for (let i = 0; i < 8; i++) await act(async () => { await Promise.resolve(); }); };
  let tasked = 0;
  const hostN = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
  const rootN2 = createRoot(hostN);
  await act(async () => {
    rootN2.render(React.createElement(NoteFollowUpBar, {
      projectId: "pj1", canEditProject: true, onTask: () => { tasked++; }, onClose: () => {},
    }));
  });
  await act(async () => { (hostN.querySelector("[data-note-follow-up-task]") as HTMLElement).click(); });
  ok("the task button hands over to the next-action form", tasked === 1);
  ok("and writes nothing itself", callsN.length === 0, callsN);
  await act(async () => { (hostN.querySelector("[data-note-follow-up-stage]") as HTMLElement).click(); });
  await settleN();
  ok("opening the stage control reads the project", callsN.some((c) => c.method === "GET" && c.url.includes("/api/projects/pj1")), callsN);
  const sel = hostN.querySelector<HTMLSelectElement>("[data-note-follow-up-stage-select]")!;
  await act(async () => {
    sel.value = "در حال بررسی فنی";
    sel.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
  });
  const saveBtn = [...hostN.querySelectorAll("button")].find((b) => (b.textContent ?? "").includes("ثبت مرحله"));
  await act(async () => { saveBtn?.click(); });
  await settleN();
  const put = callsN.find((c) => c.method === "PUT");
  ok("the stage reaches the project route", !!put && put.url.includes("/api/projects/pj1"), callsN);
  ok("with the manual stage and its lock and nothing else",
    !!put && JSON.stringify(Object.keys(put.body as object).sort()) === JSON.stringify(["manualStage", "manualStageLocked"]), put?.body);
  ok("naming the stage chosen", (put?.body as { manualStage?: string })?.manualStage === "در حال بررسی فنی", put?.body);
  ok("and says what the project now reads", (hostN.querySelector("[data-note-follow-up-message]")?.textContent ?? "").includes("در حال بررسی فنی"));

  await act(async () => {
    rootN2.render(React.createElement(NoteFollowUpBar, {
      projectId: null, canEditProject: true, onTask: () => {}, onClose: () => {},
    }));
  });
  ok("a quotation with no project offers no stage", !hostN.querySelector("[data-note-follow-up-stage]"));
  act(() => { rootN2.unmount(); });
  hostN.remove();
  gN.fetch = realFetchN;
}

head("«ارسال به همکار»: the tick hands the work on, and a meeting row shows what was done");
{
  const hostH = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
  const rootH = createRoot(hostH);
  let got: { extras?: { attachments: unknown[]; handoff: Record<string, unknown> | null } } | null = null;
  const users = [
    { id: "u-me", fullName: "آقای فلانی" },
    { id: "u-b", fullName: "آقای بهمانی" },
    { id: "u-off", fullName: "غیرفعال", isActive: false },
  ];
  const draw = (task: unknown, hasProject?: boolean) => act(() => {
    rootH.render(React.createElement(TaskCompletionModal, {
      task: task as never,
      users, currentUserId: "u-me", hasProject,
      categories: [{ id: "c1", name: "خرید" }],
      onCancel: () => {},
      onConfirm: (_n: string, _r: unknown, extras: unknown) => { got = { extras: extras as never }; },
    }));
  });
  const click = (el: Element | null) => act(() => { el?.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });

  draw({ id: "h-1", title: "تهیه لیست قیمت", relatedToType: "عمومی" });
  ok("the «کار بعدی» section is offered", !!hostH.querySelector("[data-completion-handoff]"));
  ok("...folded until asked for", !hostH.querySelector("[data-handoff-mode]"));
  click(hostH.querySelector("#task-completion-confirm"));
  ok("a plain tick hands on nothing", got?.extras?.handoff === null, got);

  const toggle = hostH.querySelector("#task-completion-handoff") as HTMLInputElement;
  act(() => { handlers(toggle).onChange?.({ target: { checked: true } }); });
  /*
   * «برای خودم» is the first answer and the default: it replaced the second
   * button, and it raises a dated next action through the same endpoint — so it
   * asks for the next step's own words and a date, and for no colleague.
   */
  ok("opened, it starts on «برای خودم», asking no colleague",
    hostH.querySelector('[data-handoff-mode="SELF"]')?.getAttribute("aria-pressed") === "true"
    && !hostH.querySelector("#task-completion-recipient")
    && !!hostH.querySelector("#task-completion-next-text"));
  got = null;
  click(hostH.querySelector("#task-completion-confirm"));
  ok("...and refuses a next step with no date", got === null && !!hostH.querySelector("[data-completion-problem]"));
  const nextText = hostH.querySelector("#task-completion-next-text") as HTMLTextAreaElement;
  act(() => { handlers(nextText).onChange?.({ target: { value: "پیگیری تأیید لیست" } }); });
  const dateBox = hostH.querySelector('[data-completion-handoff] input[type="text"]') as HTMLInputElement | null;
  if (dateBox) act(() => { handlers(dateBox).onChange?.({ target: { value: "1405/09/01" } }); });
  click(hostH.querySelector("#task-completion-confirm"));
  const mine = got?.extras?.handoff ?? null;
  ok("...a dated next step for yourself reaches the caller, with its own words and no colleague",
    mine?.mode === "SELF" && mine?.text === "پیگیری تأیید لیست" && mine?.recipientUserId === "" && mine?.dueDate === "1405/09/01",
    mine);

  click(hostH.querySelector('[data-handoff-mode="TASK"]'));
  const pick = hostH.querySelector("#task-completion-recipient") as HTMLSelectElement | null;
  ok("a colleague's task asks for the colleague", !!pick);
  const offered = [...(pick?.options ?? [])].map((o) => o.value);
  ok("...never yourself, nor an inactive account", !offered.includes("u-me") && !offered.includes("u-off") && offered.includes("u-b"), offered);
  ok("no project: no referral is offered", !hostH.querySelector('[data-handoff-mode="REFERRAL"]'));
  ok("...no category either", !hostH.querySelector("#task-completion-handoff-category"));

  got = null;
  click(hostH.querySelector("#task-completion-confirm"));
  ok("with no colleague chosen nothing is ticked", got === null);
  ok("...and the reason is said", !!hostH.querySelector("[data-completion-problem]"));

  act(() => { handlers(pick!).onChange?.({ target: { value: "u-b" } }); });
  const note = hostH.querySelector("#task-completion-note") as HTMLTextAreaElement;
  act(() => { handlers(note).onChange?.({ target: { value: "آقای بهمانی لیست قیمت به پیوست خدمت شما" } }); });
  click(hostH.querySelector('[data-handoff-mode="NOTICE"]'));
  click(hostH.querySelector("#task-completion-confirm"));
  const sent = got?.extras?.handoff ?? null;
  ok("the handoff reaches the caller", !!sent, got);
  ok("...as a notice to the chosen colleague, with the words of «شرح اقدام»",
    sent?.mode === "NOTICE" && sent?.recipientUserId === "u-b" && sent?.text === "آقای بهمانی لیست قیمت به پیوست خدمت شما", sent);

  draw({ id: "h-2", title: "پیگیری پروژه", relatedToType: "پروژه", relatedProject: { code: "ATA-01" } });
  act(() => { handlers(hostH.querySelector("#task-completion-handoff")!).onChange?.({ target: { checked: true } }); });
  ok("on a project the referral is offered", !!hostH.querySelector('[data-handoff-mode="REFERRAL"]'));
  ok("...while «برای خودم» asks no category (it writes no feed line)",
    !hostH.querySelector("#task-completion-handoff-category"));
  click(hostH.querySelector('[data-handoff-mode="REFERRAL"]'));
  ok("...and a referral asks the category, «خودکار» by default",
    (hostH.querySelector("#task-completion-handoff-category") as HTMLSelectElement | null)?.value === "");
  act(() => { rootH.unmount(); });
  hostH.remove();

  // The meeting row's trail: read when opened, drawn indented.
  const gT = globalThis as unknown as { fetch: unknown };
  const realFetchT = gT.fetch;
  const askedT: string[] = [];
  gT.fetch = (async (url: string) => {
    askedT.push(String(url));
    const trail = [
      { id: "r1", previousTaskId: null, depth: 0, title: "تهیه لیست قیمت", description: null, status: "انجام شده",
        assignedToName: "آقای فلانی", createdByName: null, dueDateJalali: null, completedAtJalali: "1405/08/01",
        completionNote: "لیست تهیه و ارسال شد", attachments: [], completionAttachments: [{ name: "list.pdf", size: "1 KB", url: "/uploads/task-files/list.pdf" }],
        handoffs: [{ mode: "NOTICE", toUserId: "u-b", toName: "آقای بهمانی", at: "", text: "به پیوست", attachments: [] }] },
      { id: "r2", previousTaskId: "r1", depth: 1, title: "بررسی لیست", description: "به پیوست", status: "برای انجام",
        assignedToName: "آقای بهمانی", createdByName: "آقای فلانی", dueDateJalali: null, completedAtJalali: null,
        completionNote: null, attachments: [], completionAttachments: [], handoffs: [] },
    ];
    const body = { success: true, trail };
    return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) };
  }) as never;
  const hostT = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
  const rootT = createRoot(hostT);
  await act(async () => {
    rootT.render(React.createElement(MeetingItemTrailModal, { meetingId: "m1", itemId: "i1", itemText: "تهیه لیست", onClose: () => {} }));
  });
  for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); });
  ok("the trail is read from the row's own endpoint", askedT.some((u) => u.includes("/api/meetings/m1/items/i1/trail")), askedT);
  ok("...each task drawn", hostT.querySelectorAll("[data-trail-task]").length === 2);
  ok("...a continuation indented under what it continues",
    (hostT.querySelector('[data-trail-task="r2"]') as HTMLElement | null)?.style.marginRight === "20px");
  ok("...with the notice handed on and the files of «شرح اقدام»",
    !!hostT.querySelector('[data-trail-handoff="NOTICE"]') && (hostT.textContent ?? "").includes("list.pdf"));
  act(() => { rootT.unmount(); });
  hostT.remove();
  gT.fetch = realFetchT;
}

head("Holiday calendar: closing Thursdays reaches the server and reports the tasks moved");
{
  const gW = globalThis as unknown as { fetch: unknown };
  const realFetchW = gW.fetch;
  const sent: { url: string; method: string; body: string }[] = [];
  let thursdayStored = false;
  gW.fetch = (async (url: string, init?: { method?: string; body?: string }) => {
    const method = init?.method ?? "GET";
    sent.push({ url: String(url), method, body: String(init?.body ?? "") });
    let body: unknown = { success: true };
    if (String(url).includes("/api/holidays/weekend")) {
      thursdayStored = JSON.parse(String(init?.body ?? "{}")).thursdayOff === true;
      body = { success: true, weekendDays: thursdayStored ? [4, 5] : [5], tasksMoved: 3 };
    } else if (String(url).includes("/api/holidays")) {
      body = { success: true, holidays: [], weekendDays: thursdayStored ? [4, 5] : [5] };
    }
    return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) };
  }) as never;
  const hostW = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
  const rootW = createRoot(hostW);
  await act(async () => { rootW.render(React.createElement(HolidayCalendarTab)); });
  for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); });
  const box = () => hostW.querySelector("#holiday-thursday-off") as HTMLInputElement | null;
  ok("the Thursday switch is drawn, off by default", !!box() && box()!.checked === false);
  await act(async () => { box()?.click(); });
  for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); });
  const put = sent.find((r) => r.url.includes("/api/holidays/weekend"));
  ok("...ticking it writes thursdayOff: true to the weekend endpoint",
    !!put && put.method === "PUT" && JSON.parse(put.body).thursdayOff === true, sent);
  ok("...and stays ticked once the calendar is read back", box()?.checked === true);
  ok("...and says how many tasks were moved", (hostW.textContent ?? "").includes("به روز کاری بعد منتقل شد"));
  act(() => { rootW.unmount(); });
  hostW.remove();
  gW.fetch = realFetchW;
}

head("A packing line's specification is edited line by line");
{
  const { default: PackingSpecEditor } = await import("../src/components/PackingSpecEditor");
  let value = "Range: 0~100 kPa\nOutput: 4-20mA\nPrice valid 30 days";
  const hostP = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
  const rootP = createRoot(hostP);
  const draw = () => act(() => {
    rootP.render(React.createElement(PackingSpecEditor, { value, onChange: (next: string) => { value = next; draw(); } }));
  });
  draw();
  const removes = () => [...hostP.querySelectorAll("[data-packing-spec-remove]")] as HTMLButtonElement[];
  ok("each line is drawn with its own remove button", removes().length === 3);
  act(() => { removes()[2].dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
  ok("...and pressing one removes exactly that line", value === "Range: 0~100 kPa\nOutput: 4-20mA", value);
  const draft = hostP.querySelector("[data-packing-spec-draft]") as HTMLInputElement;
  act(() => { handlers(draft).onChange?.({ target: { value: "Body: SS316" } }); });
  act(() => { (hostP.querySelector("[data-packing-spec-add]") as HTMLButtonElement).dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
  ok("a line typed by hand is added under the rest", value === "Range: 0~100 kPa\nOutput: 4-20mA\nBody: SS316", value);
  const box = () => hostP.querySelectorAll("[data-packing-spec] input")[0] as HTMLInputElement;
  act(() => { handlers(box()).onChange?.({ target: { value: "Range: 0~100 kPa " } }); });
  ok("a space typed at the end of a line stays in the box", box().value === "Range: 0~100 kPa ", box().value);
  act(() => { handlers(box()).onChange?.({ target: { value: "Range: 0~100 kPa g" } }); });
  ok("...so a second word can follow it", value.startsWith("Range: 0~100 kPa g\n"), value);
  act(() => { handlers(box()).onChange?.({ target: { value: "" } }); });
  ok("a box emptied while retyping stays on the screen", removes().length === 3 && box().value === "");
  act(() => { handlers(box()).onChange?.({ target: { value: "Span: 0~200" } }); });
  ok("...and what is typed into it is kept", value === "Span: 0~200\nOutput: 4-20mA\nBody: SS316", value);
  act(() => { rootP.unmount(); });
  hostP.remove();
}

head("A meeting's file picker uploads what was picked");
{
  const uploads: string[] = [];
  const upload = async (file: File, folder: string) => {
    uploads.push(`${folder}/${file.name}`);
    return `/uploads/${folder}/f${uploads.length}.pdf`;
  };
  let value: { name: string; size: string; url: string }[] = [];
  let errorA = "";
  const hostA = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
  const rootA = createRoot(hostA);
  const draw = () => act(() => {
    rootA.render(React.createElement(AttachmentField, {
      label: "پیوست‌های این موضوع", value, readOnly: false, onError: (m: string) => { errorA = m; }, dataKey: "topic", upload,
      onChange: (next: typeof value) => { value = next; draw(); },
    }));
  });
  draw();
  const input = hostA.querySelector("[data-attachment-input]") as HTMLInputElement;
  ok("each topic draws its own file input", !!input);
  // An input's FileList is live: clearing the value empties it, which is what
  // made the old picker upload nothing.
  let files: unknown[] = [new dom.window.File(["a"], "نقشه.pdf"), new dom.window.File(["b"], "datasheet.pdf")];
  const target = { get files() { return files; }, set value(_: string) { files = []; }, get value() { return ""; } };
  await act(async () => { handlers(input).onChange?.({ target }); });
  for (let i = 0; i < 40 && value.length < 2 && !errorA; i++) {
    await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
  }
  ok("both files reach the server although the input was cleared", uploads.length === 2, uploads.join(",") + errorA);
  ok("...to the meeting folder", uploads.every((u) => u.startsWith("meeting-files/")));
  ok("...and are listed on the topic", value.length === 2 && value[0].name === "نقشه.pdf", JSON.stringify(value));
  act(() => { rootA.unmount(); });
  hostA.remove();
}

head("After a message with files, the screen asks where to file them");
{
  const { default: ActivityFilesFolderPrompt } = await import("../src/components/ActivityFilesFolderPrompt");
  const hostF = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
  const rootF = createRoot(hostF);
  let chosen = ""; let closed = 0;
  await act(async () => {
    rootF.render(React.createElement(ActivityFilesFolderPrompt, {
      files: [{ name: "datasheet.pdf", size: "1 KB", url: "/uploads/d.pdf" }],
      categoryName: "خرید",
      defaultFolder: "سفارشات خرید تامین‌کنندگان",
      onConfirm: async (folder: string) => { chosen = folder; return true; },
      onClose: () => { closed += 1; },
    }));
  });
  const select = hostF.querySelector("[data-activity-files-folder]") as HTMLSelectElement;
  ok("the category's own folder is offered first", select.value === "سفارشات خرید تامین‌کنندگان");
  await act(async () => { handlers(select).onChange?.({ target: { value: "سایر مدارک و فایل‌های دستی" } }); });
  await act(async () => { (hostF.querySelector("[data-activity-files-yes]") as HTMLButtonElement).dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
  for (let i = 0; i < 5; i++) await act(async () => { await Promise.resolve(); });
  ok("«بله» files them in the folder chosen", chosen === "سایر مدارک و فایل‌های دستی", chosen);
  ok("...and closes the question", closed === 1);
  act(() => { rootF.unmount(); });
  hostF.remove();
}

head("«صندوق دریافتی» displays Bale and Kavenegar conversations");
{
  const { default: MessagingInbox } = await import("../src/components/MessagingInbox");
  const gI = globalThis as unknown as { fetch: typeof fetch };
  const realFetchI = gI.fetch;
  const asked: string[] = [];
  const notices: string[] = [];
  let smsError: string | null = null;
  let smsReply: string | null = null;
  const incomingAt = new Date(Date.now() - 10_000).toISOString();
  gI.fetch = (async (url: string, init?: RequestInit) => {
    asked.push(String(url));
    if (url.endsWith("/m3/reply")) smsReply = JSON.parse(String(init?.body)).body;
    const body = {
      success: true, total: 3, page: 1, pageSize: 100, totalPages: 1, unread: 2,
      poll: {
        bale: { at: new Date().toISOString(), ok: true, received: 0, error: null, configured: true },
        sms: { at: new Date().toISOString(), ok: !smsError, received: 0, error: smsError, configured: true },
      },
      rows: [
        { id: "m1", channel: "BALE", chatId: "77", senderName: "علی رضایی", senderUsername: null, phone: null, kind: "TEXT", text: "قیمت را بفرستید", fileName: null, customerId: null, customerName: null, receivedAt: new Date().toISOString(), readAt: null, readByName: null },
        { id: "m2", channel: "BALE", chatId: "88", senderName: "مریم", senderUsername: null, phone: null, kind: "DOCUMENT", text: null, fileName: "spec.pdf", customerId: "c1", customerName: "شرکت نمونه", receivedAt: new Date().toISOString(), readAt: new Date().toISOString(), readByName: "محمد" },
        { id: "m3", channel: "SMS", chatId: "sms:09121234567", senderName: null, senderUsername: null, phone: "09121234567", kind: "TEXT", text: "از وب‌سایت شما آشنا شدم", fileName: null, customerId: null, customerName: null, receivedAt: incomingAt, readAt: null, readByName: null },
      ],
      replies: smsReply ? [{
        id: "sms-reply", chatId: "sms:09121234567", body: smsReply, status: "SENT",
        lastError: null, createdAt: new Date().toISOString(), sentAt: new Date().toISOString(), createdByName: "کارشناس",
      }] : [],
    };
    return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) };
  }) as never;
  const hostI = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
  const rootI = createRoot(hostI);
  await act(async () => {
    rootI.render(React.createElement(MessagingInbox, { onError: () => {}, onNotice: (notice: string) => notices.push(notice) }));
  });
  for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); });
  ok("the inbox reads its own endpoint", asked.some((u) => u.includes("/api/messaging/inbox")));
  const first = hostI.querySelector('[data-inbox-chat="77"]');
  ok("an unmatched sender is drawn by name and marked as no customer",
    !!first && first.textContent!.includes("علی رضایی") && first.textContent!.includes("مشتری نامشخص") && first.textContent!.includes("قیمت را بفرستید"));
  const second = hostI.querySelector('[data-inbox-chat="88"]');
  ok("a linked one is drawn under the customer, and a file by its name",
    !!second && second.textContent!.includes("شرکت نمونه") && second.textContent!.includes("[فایل: spec.pdf]"));
  ok("each conversation offers to link the chat to a customer", hostI.querySelectorAll("[data-inbox-link]").length === 3);
  const sms = hostI.querySelector('[data-inbox-chat="sms:09121234567"]');
  ok("an incoming SMS shows its source, sender and body and offers a text reply",
    !!sms && sms.textContent!.includes("پیامک کاوه‌نگار") && sms.textContent!.includes("09121234567")
    && sms.textContent!.includes("از وب‌سایت شما آشنا شدم")
    && sms.querySelector("textarea")?.placeholder.includes("پاسخ از طریق پیامک") === true);
  const smsBox = sms!.querySelector("textarea")!;
  const replyBody = "از پاسخ شما متشکریم.";
  await act(async () => { handlers(smsBox).onChange?.({ target: { value: replyBody } }); });
  ok("the composing SMS shows how many parts it needs", sms!.textContent!.includes("۱ پیامک"));
  await act(async () => { sms!.querySelector<HTMLButtonElement>("[data-inbox-reply-send]")!.click(); });
  const reply = hostI.querySelector('[data-inbox-chat="sms:09121234567"] [data-inbox-reply="sms-reply"]');
  ok("the SMS reply posts to the incoming message and appears in its own conversation",
    smsReply === replyBody && !!reply?.textContent?.includes(replyBody) && !!reply?.textContent?.includes("ارسال شد"));
  const box = hostI.querySelector('[data-inbox-chat="77"] [data-inbox-reply-box] textarea') as HTMLTextAreaElement;
  ok("a Bale conversation has a reply box", !!box);
  await act(async () => { handlers(box).onChange?.({ target: { value: "سلام، قیمت امروز ارسال می‌شود" } }); });
  await act(async () => { (hostI.querySelector('[data-inbox-chat="77"] [data-inbox-reply-send]') as HTMLButtonElement).dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
  for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); });
  ok("sending posts the reply against that conversation's message", asked.some((u) => u.includes("/api/messaging/inbox/m1/reply")), asked.join(" | "));
  smsError = "کاوه‌نگار دریافت پیامک را نپذیرفت (کد ۴۱۲).";
  notices.length = 0;
  const pollButton = [...hostI.querySelectorAll("button")].find((button) => button.textContent?.includes("بررسی پیام‌های جدید"));
  await act(async () => { pollButton?.click(); });
  ok("a successful Bale check does not hide a Kavenegar failure behind an empty-result notice",
    asked.includes("/api/messaging/inbox/poll") && notices.length === 0
    && hostI.querySelector("[data-inbox-poll]")?.textContent?.includes(smsError) === true);
  act(() => { rootI.unmount(); });
  hostI.remove();
  gI.fetch = realFetchI;
}

head("The referral thread asks whether to tell the other party on their messenger");
{
  const { default: ReferralThread } = await import("../src/components/ReferralThread");
  const hostR = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
  const rootR = createRoot(hostR);
  const sent: Record<string, unknown>[] = [];
  await act(async () => {
    rootR.render(React.createElement(ReferralThread, {
      referral: { id: "rf1", status: "در انتظار اقدام", actionRequired: "سوالات را بفرستید",
        assignedBy: "فرزاد جعفر کاظمی", assignedTo: "محمد توکل مقدم", assignedByUserId: "u2", assignedToUserId: "u1", messages: [] },
      currentUserId: "u1",
      formatDate: (v?: string) => v ?? "",
      users: [{ id: "u2", fullName: "فرزاد جعفر کاظمی" }],
      onSubmit: async (body: Record<string, unknown>) => { sent.push(body); },
    } as never));
  });
  const toggle = hostR.querySelector("[data-thread-notify]");
  ok("the switch names the other party", !!toggle && toggle.textContent!.includes("فرزاد جعفر کاظمی"));
  const checkbox = toggle!.querySelector("input") as HTMLInputElement;
  ok("...and starts on", checkbox.checked === true);
  const area = hostR.querySelector("#referral-reply-rf1") as HTMLTextAreaElement;
  await act(async () => { handlers(area).onChange?.({ target: { value: "پس از چند بار پیگیری اطلاعات را اعلام نکردند" } }); });
  await act(async () => { (hostR.querySelector("#referral-send-rf1") as HTMLButtonElement).dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
  for (let i = 0; i < 5; i++) await act(async () => { await Promise.resolve(); });
  ok("sending carries the choice", sent[0]?.notifyMessenger === true, JSON.stringify(sent[0]));
  await act(async () => { handlers(checkbox).onChange?.({ target: { checked: false } }); });
  await act(async () => { handlers(area).onChange?.({ target: { value: "پیام دوم" } }); });
  await act(async () => { (hostR.querySelector("#referral-send-rf1") as HTMLButtonElement).dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
  for (let i = 0; i < 5; i++) await act(async () => { await Promise.resolve(); });
  ok("...and switching it off sends no messenger notice", sent[1]?.notifyMessenger === false, JSON.stringify(sent[1]));
  act(() => { rootR.unmount(); });
  hostR.remove();
}

head("«معرف‌ها و پورسانت» draws each referrer and their projects");
{
  const { default: ReferrerCommissionsView } = await import("../src/components/ReferrerCommissionsView");
  const gC = globalThis as unknown as { fetch: typeof fetch };
  const realFetchC = gC.fetch;
  const askedC: string[] = [];
  gC.fetch = (async (url: string) => {
    askedC.push(String(url));
    const body = {
      success: true, truncated: false,
      referrers: [{
        customerId: "c9", name: "مهندس احمدی", exists: true, commissionBasis: "PROFIT_PERCENT", commissionRate: 10,
        referred: 2, won: 1, revenueRial: 1000000000, grossProfitRial: 200000000, earned: 20000000, payable: 10000000, given: 0, due: 10000000,
        projects: [{
          projectId: "p1", code: "ATA-05-60", name: "فلومتر ورتکس", status: "برنده (موفق)", customerName: "پالایشگاه",
          referrerCustomerId: "c9", won: true, winningDateJalali: "1405/08/01", creationDateJalali: "1405/06/01",
          revenueRial: 1000000000, grossProfitRial: 200000000, marginPercent: 20, costCoveragePercent: 100, collectedPercent: 50,
          terms: { basis: "PROFIT_PERCENT", rate: 10, source: "REFERRER" }, earned: 20000000, payable: 10000000, given: 0, due: 10000000, state: "PAYABLE",
        }],
      }],
    };
    return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) };
  }) as never;
  const hostC = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
  const rootC = createRoot(hostC);
  await act(async () => { rootC.render(React.createElement(ReferrerCommissionsView)); });
  for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); });
  ok("the report reads its own endpoint", askedC.some((u) => u.includes("/api/referrer-commissions")));
  const card = hostC.querySelector('[data-referrer="c9"]');
  ok("each referrer is drawn with their terms and totals", !!card && card.textContent!.includes("مهندس احمدی") && card.textContent!.includes("10٪ از سود"));
  ok("their projects are folded until pressed", !hostC.querySelector('[data-referred-project="p1"]'));
  await act(async () => { (hostC.querySelector("[data-referrer-toggle]") as HTMLButtonElement).dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
  const row = hostC.querySelector('[data-referred-project="p1"]');
  ok("...and listed with their figures and state once opened", !!row && row.textContent!.includes("ATA-05-60") && row.textContent!.includes("قابل پرداخت"));
  act(() => { rootC.unmount(); });
  hostC.remove();
  gC.fetch = realFetchC;
}

head("Task work conversation: several reports before completion, with files and timestamps");
{
  const originalFetch = g.fetch;
  const entries: any[] = [];
  const writes: { path: string; body: any }[] = [];
  let refuse = false;
  g.fetch = (async (url: string, init?: { method?: string; body?: string }) => {
    const path = String(url);
    if (path.startsWith("/api/upload")) return { ok: true, status: 200, json: async () => ({ success: true, url: "/uploads/task-files/step.pdf" }) };
    if (init?.method === "POST") {
      const body = JSON.parse(init.body ?? "{}"); writes.push({ path, body });
      if (refuse) return { ok: false, status: 400, json: async () => ({ success: false, error: "خطای ثبت آزمایشی" }) };
      const row = { id: String(entries.length + 1), taskId: "work", kind: "PROGRESS", ...body, authorUserId: "me", authorName: "همکار", createdAt: "2026-11-16T08:30:00.000Z" };
      entries.unshift(row);
      return { ok: true, status: 201, json: async () => ({ success: true, row }) };
    }
    return { ok: true, status: 200, json: async () => ({ success: true, rows: entries, hasMore: false }) };
  }) as never;
  const host = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
  const root = createRoot(host);
  let completions = 0;
  const draw = (status = "در حال انجام") => act(() => root.render(React.createElement(TaskCompletionModal, {
    task: { id: "work", title: "وظیفهٔ چندمرحله‌ای", description: "مدارک مشتری را بررسی کن", status },
    workLogEnabled: true, onUploadFile: async () => "/uploads/task-files/step.pdf", onCancel: () => {}, onConfirm: () => { completions++; },
  })));
  const settle = async () => { for (let i = 0; i < 15; i++) await act(async () => { await Promise.resolve(); }); };
  const click = (id: string) => act(() => { host.querySelector<HTMLElement>(id)?.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
  const type = (text: string) => act(() => { const box = host.querySelector<HTMLTextAreaElement>("#task-completion-note")!; box.value = text; handlers(box).onChange?.({ target: box }); });
  draw(); await settle();
  ok("opening the conversation writes nothing", writes.length === 0 && completions === 0);
  ok("the task's instructions are shown", host.textContent!.includes("مدارک مشتری را بررسی کن"));
  click("#task-progress-confirm"); await settle();
  ok("empty progress is refused before a request", writes.length === 0);
  type("مرحلهٔ اول انجام شد");
  draw();
  ok("a parent render preserves the draft", host.querySelector<HTMLTextAreaElement>("#task-completion-note")?.value === "مرحلهٔ اول انجام شد");
  click("#task-progress-confirm"); await settle();
  ok("progress uses its own endpoint", writes.length === 1 && writes[0].path === "/api/tasks/work/work-logs");
  ok("...without completing or sending status", completions === 0 && !("status" in writes[0].body));
  ok("the report appears in this task", host.querySelector('[data-work-log="1"]')?.textContent!.includes("مرحلهٔ اول انجام شد"));
  ok("...with its author and Tehran time", host.querySelector('time')?.textContent === new Date(entries[0].createdAt).toLocaleString("fa-IR", { timeZone: "Asia/Tehran", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }) && host.textContent!.includes("همکار"));
  type("مرحله دوم با فایل");
  const picker = host.querySelector<HTMLInputElement>("#task-completion-files")!;
  await act(async () => { const file = new File(["report"], "step.pdf", { type: "application/pdf" }); handlers(picker).onChange?.({ target: { files: [file], value: "" } }); });
  await settle();
  click("#task-progress-confirm"); await settle();
  ok("a second report keeps the first", host.querySelectorAll('[data-work-log]').length === 2);
  ok("the second report carries its own uploaded file", writes[1]?.body.attachments[0]?.url === "/uploads/task-files/step.pdf" && !!host.querySelector('[data-work-log="2"] a[href="/uploads/task-files/step.pdf"]'), JSON.stringify({ writes, text: host.textContent }));
  type("گزارش ذخیره‌نشده"); refuse = true;
  click("#task-progress-confirm"); await settle();
  ok("a refused write keeps the draft and explains the error", host.querySelector<HTMLTextAreaElement>("#task-completion-note")?.value === "گزارش ذخیره‌نشده" && host.textContent!.includes("خطای ثبت آزمایشی"));
  ok("completion stays a separate explicit action", completions === 0);
  click("#task-completion-confirm");
  ok("only the completion button completes", completions === 1);
  act(() => root.unmount());
  const closedRoot = createRoot(host);
  await act(async () => { closedRoot.render(React.createElement(TaskCompletionModal, { task: { id: "work", title: "وظیفه", status: "انجام شده" }, workLogEnabled: true, onCancel: () => {}, onConfirm: () => { completions++; } })); });
  await settle();
  ok("completed tasks show their history", host.querySelectorAll('[data-work-log]').length === 2);
  ok("...without a report or completion button", !host.querySelector("#task-progress-confirm") && !host.querySelector("#task-completion-confirm"));
  act(() => closedRoot.unmount()); host.remove(); g.fetch = originalFetch;
}

head("Add an industry inside a customer form without submitting that form");
{
  const { default: IndustrySelect } = await import("../src/components/IndustrySelect");
  const original = g.fetch;
  const sent: any[] = [];
  let refuse = false;
  g.fetch = (async (url: string, init?: { body?: string }) => {
    sent.push({ url: String(url), body: JSON.parse(init?.body || "{}") });
    return { ok: !refuse, status: refuse ? 403 : 201, json: async () => refuse ? { success: false, error: "اجازه ثبت ندارید" } : { success: true, industries: ["نفت و گاز", "داروسازی"], value: "داروسازی" } };
  }) as never;
  const host = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
  const root = createRoot(host);
  let submits = 0;
  function Host() {
    const [industry, setIndustry] = useState("نفت و گاز");
    return React.createElement("form", { onSubmit: (e: any) => { e.preventDefault(); submits++; } }, React.createElement(IndustrySelect, { value: industry, onChange: setIndustry, options: ["نفت و گاز"] }));
  }
  act(() => root.render(React.createElement(Host)));
  const click = (selector: string) => act(() => { host.querySelector<HTMLElement>(selector)!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
  click('[title="افزودن صنعت جدید"]');
  const box = host.querySelector<HTMLInputElement>('[aria-label="نام صنعت جدید"]')!;
  act(() => { box.value = "داروسازی"; handlers(box).onChange?.({ target: box }); });
  refuse = true;
  await act(async () => { host.querySelectorAll<HTMLButtonElement>("button")[1].dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
  ok("a refused industry addition keeps the draft and explains why", box.value === "داروسازی" && host.textContent!.includes("اجازه ثبت ندارید"));
  refuse = false;
  await act(async () => { host.querySelectorAll<HTMLButtonElement>("button")[1].dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
  ok("the new industry is immediately selected", host.querySelector("select")?.value === "داروسازی");
  ok("...and saved through the narrow industry endpoint", sent.at(-1)?.url === "/api/customers/industries" && sent.at(-1)?.body.value === "داروسازی");
  ok("adding an industry never submits the customer", submits === 0);
  act(() => root.unmount()); host.remove(); g.fetch = original;
}

head("Inline customer editing reads the full record and preserves its parent form");
{
  await import("../src/components/QuickAddModal");
  const { default: CustomerEditButton } = await import("../src/components/CustomerEditButton");
  const original = g.fetch;
  let record: any = { id: "edit-c1", customerType: "حقوقی", companyName: "شرکت قبلی", status: "فعال", phone: "02112345678", mobile: null, email: "old@example.com", province: "تهران", industry: "نفت و گاز", address: "آدرس کامل", notes: "توضیحات محفوظ", customValues: "{}", createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z", linksFrom: [], agreements: [{ id: "agreement", moduleName: "projects", text: "توافق مهم", createdBy: null, createdAt: "" }], doNotContact: true, city: "شهر محفوظ", customerLevel: "A" };
  const calls: { path: string; method: string; body: any }[] = [];
  let refuse = true;
  g.fetch = (async (url: string, init?: { method?: string; body?: string }) => {
    const path = String(url), method = init?.method || "GET";
    const body = JSON.parse(init?.body || "{}"); calls.push({ path, method, body });
    if (method === "PUT") {
      if (refuse) return { ok: false, status: 400, json: async () => ({ success: false, error: "ذخیره آزمایشی ناموفق" }) };
      record = { ...record, ...body };
    }
    return { ok: true, status: 200, json: async () => path === "/api/customers/edit-c1" ? { success: true, customer: record } : { success: true, rows: [], total: 0, totalPages: 1, page: 1, pageSize: 25 } };
  }) as never;
  const host = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
  const root = createRoot(host);
  let parentSubmits = 0, saved = "";
  act(() => root.render(React.createElement("form", { onSubmit: (e: any) => { e.preventDefault(); parentSubmits++; } },
    React.createElement("input", { id: "parent-project-title", defaultValue: "عنوان ذخیره‌نشده پروژه" }),
    React.createElement(CustomerEditButton, { customerId: "edit-c1", settings: DEFAULT_SETTINGS, onSaved: (row) => { saved = row.companyName; } }))));
  await act(async () => { host.querySelector<HTMLElement>("[data-edit-customer]")!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
  const settle = async () => { for (let i = 0; i < 20; i++) await act(async () => { await Promise.resolve(); }); };
  await settle();
  const form = () => dom.window.document.querySelector<HTMLFormElement>('[data-customer-edit="edit-c1"]');
  ok("the edit action reads the customer's full detail", calls.some((c) => c.path === "/api/customers/edit-c1" && c.method === "GET") && !!form());
  const name = Array.from(form()!.querySelectorAll<HTMLInputElement>("input")).find((input) => input.value === "شرکت قبلی")!;
  ok("the existing name is seeded", !!name);
  act(() => { name.value = "شرکت اصلاح‌شده"; handlers(name).onChange?.({ target: name }); });
  await act(async () => { form()!.dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true })); });
  await settle();
  ok("a failed save leaves the editor and draft open", !!form() && name.value === "شرکت اصلاح‌شده" && dom.window.document.body.textContent!.includes("ذخیره آزمایشی ناموفق"));
  refuse = false;
  await act(async () => { form()!.dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true })); });
  await settle();
  const write = calls.filter((c) => c.method === "PUT").at(-1);
  ok("editing updates the same customer instead of creating another", write?.path === "/api/customers/edit-c1" && !calls.some((c) => c.method === "POST"));
  ok("fields absent from this form never round-trip", !!write && !["city", "doNotContact", "agreements", "customerLevel", "customerValueRank", "gender", "firstName", "position"].some((key) => key in write.body));
  ok("the edited record is handed back to the picker", saved === "شرکت اصلاح‌شده" && !form());
  ok("the surrounding project stays open with its unsaved text", parentSubmits === 0 && host.querySelector<HTMLInputElement>("#parent-project-title")?.value === "عنوان ذخیره‌نشده پروژه");
  act(() => root.unmount()); host.remove(); g.fetch = original;
}

head("Correcting completed calls from the workboard report and task history");
{
  const { default: ContactResultsReport } = await import("../src/components/ContactResultsReport");
  const { summarizeContactResults } = await import("../src/utils/contactResults");
  const original = g.fetch;
  const options = ["پاسخ نداد", "نیاز دارد"];
  let current: string | null = "پاسخ نداد", refuse = true, reads = 0, completions = 0;
  const writes: any[] = [], history: any[] = [];
  g.fetch = (async (url: string, init?: { method?: string; body?: string }) => {
    const path = String(url);
    if (init?.method === "PUT") {
      const body = JSON.parse(init.body || "{}"); writes.push({ path, body });
      if (refuse) return { ok: false, status: 400, json: async () => ({ success: false, error: "اصلاح تماس ذخیره نشد" }) };
      if (path.endsWith("/completion-note")) {
        history.unshift({ id: "note-correction", kind: "COMPLETION_NOTE", text: body.completionNote, authorName: "همکار", createdAt: "2026-11-23T08:10:00Z", attachments: [] });
        return { ok: true, status: 200, json: async () => ({ success: true, completionNote: body.completionNote }) };
      }
      const previous = current; current = body.contactResult;
      history.unshift({ id: String(history.length + 1), kind: "CONTACT_RESULT", text: `اصلاح نتیجه تماس از «${previous || "ثبت نشده"}» به «${current || "ثبت نشده"}»`, authorName: "همکار", createdAt: "2026-11-23T08:00:00Z", attachments: [] });
      return { ok: true, status: 200, json: async () => ({ success: true, contactResult: current }) };
    }
    if (path.includes("/api/tasks/contact-results")) {
      reads++;
      const row = { id: "call-edit", title: "تماس با مشتری", customerId: "customer", customerName: "شرکت نمونه", assignedToName: "همکار", contactResult: current, completionNote: "شرح اقدام محفوظ", completedAtJalali: "1405/09/01" };
      return { ok: true, status: 200, json: async () => ({ success: true, summary: summarizeContactResults([row], options), rows: [row], listedTotal: 1, truncated: false }) };
    }
    return { ok: true, status: 200, json: async () => path.includes("work-logs") ? { success: true, rows: history, hasMore: false } : { success: true, users: [], rows: [] } };
  }) as never;
  const host = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
  const root = createRoot(host);
  const settle = async () => { for (let i = 0; i < 18; i++) await act(async () => { await Promise.resolve(); }); };
  const click = async (selector: string) => { await act(async () => { host.querySelector<HTMLElement>(selector)!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); }); await settle(); };
  const choose = (value: string) => act(() => { const select = host.querySelector<HTMLSelectElement>('[aria-label="اصلاح نتیجه تماس"]')!; select.value = value; handlers(select).onChange?.({ target: select }); });
  const saveButton = () => Array.from(host.querySelectorAll<HTMLButtonElement>("button")).find((b) => b.textContent === "ذخیره نتیجه تماس")!;
  const save = async () => { await act(async () => { saveButton().dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); }); await settle(); };
  const draw = () => act(() => root.render(React.createElement(ContactResultsReport, { contactResults: options })));
  draw(); await settle();
  ok("completed contact rows offer an edit action", !!host.querySelector('[title="ویرایش نتیجه تماس"]') && writes.length === 0);
  await click('[title="ویرایش نتیجه تماس"]');
  ok("the editor starts on the recorded result", host.querySelector<HTMLSelectElement>('[aria-label="اصلاح نتیجه تماس"]')?.value === "پاسخ نداد");
  choose("نیاز دارد"); draw(); await settle();
  ok("a parent render does not reset the changed answer", host.querySelector<HTMLSelectElement>('[aria-label="اصلاح نتیجه تماس"]')?.value === "نیاز دارد");
  await save();
  ok("failed correction keeps the choice and shows the error", host.textContent!.includes("اصلاح تماس ذخیره نشد") && host.querySelector<HTMLSelectElement>('[aria-label="اصلاح نتیجه تماس"]')?.value === "نیاز دارد");
  refuse = false; await save();
  ok("correction uses its own endpoint with the original answer", writes.at(-1)?.path === "/api/tasks/call-edit/contact-result" && writes.at(-1)?.body.previousResult === "پاسخ نداد");
  ok("no status, completion date, note or files are sent", Object.keys(writes.at(-1)!.body).sort().join(",") === "contactResult,previousResult");
  ok("the report is re-read after correction", reads >= 2 && host.querySelector('[data-contact-result-editor]')?.textContent?.includes("نیاز دارد"));
  ok("the report keeps the original completion date", host.querySelector('[data-contact-rows]')?.textContent?.includes("1405/09/01"));
  act(() => root.unmount());
  const modalRoot = createRoot(host);
  await act(async () => modalRoot.render(React.createElement(TaskCompletionModal, {
    task: { id: "call-edit", title: "تماس با مشتری", relatedToType: "customer", taskKind: "GENERAL", status: "انجام شده", completedAt: "1405/09/01", contactResult: current,
      completionNote: "متن قبلی", completionAttachments: [{ name: "report.pdf", size: "2 KB", url: "/uploads/report.pdf" }] },
    workLogEnabled: true, contactResults: options, onCancel: () => {}, onConfirm: () => { completions++; },
  })));
  await settle();
  ok("the completed task's own form offers the same result correction", !!host.querySelector('[title="ویرایش نتیجه تماس"]'));
  await click('[title="ویرایش نتیجه تماس"]'); choose(""); await save();
  ok("the result can be cleared without reopening or completing again", current === null && completions === 0 && !host.querySelector("#task-completion-confirm") && !!host.querySelector("[data-task-closed]"));
  ok("the correction appears in the task's history with time", host.querySelectorAll("[data-work-log]").length === 2 && host.querySelector('[data-work-log="2"]')?.textContent?.includes("ثبت نشده") && !!host.querySelector('[data-work-log="2"] time'));
  const clickButton = async (label: string) => {
    const button = Array.from(host.querySelectorAll("button")).find((node) => node.textContent?.trim() === label);
    await act(async () => button?.click());
  };
  await clickButton("ویرایش شرح کار");
  const noteField = host.querySelector<HTMLTextAreaElement>("#task-completion-note-edit");
  ok("editing starts with the saved work description", noteField?.value === "متن قبلی");
  if (noteField) {
    act(() => handlers(noteField).onChange?.({ target: { value: "متن اصلاح‌شده" } }));
  }
  await clickButton("ذخیره شرح کار");
  const noteWrite = writes.at(-1);
  ok("note edits use the original value and their own endpoint",
    noteWrite?.path === "/api/tasks/call-edit/completion-note" &&
    noteWrite?.body.previousNote === "متن قبلی" && noteWrite?.body.completionNote === "متن اصلاح‌شده");
  const closed = host.querySelector("[data-task-closed]");
  ok("the updated note appears with the original date and attachment",
    !!closed?.textContent?.includes("متن اصلاح‌شده") && !!closed.textContent.includes("1405/09/01") &&
    !!closed.querySelector('a[href="/uploads/report.pdf"]') && completions === 0);
  ok("the note edit appears in the work history", !!host.querySelector('[data-work-log="note-correction"]')?.textContent?.includes("ویرایش شرح کار نهایی"));
  act(() => modalRoot.unmount()); host.remove(); g.fetch = original;
}

head("Purchase order edit updates the main card and cached import timeline");
for (const delayedDetail of [false, true]) {
  const { default: PurchaseOrdersView } = await import("../src/components/PurchaseOrdersView");
  const original = g.fetch;
  let order: any = { id: "po-date", poNumber: "PO-DATE", supplierId: "supplier", supplier: { id: "supplier", name: "تامین‌کننده" }, status: "پیش‌نویس", currency: "دلار", exchangeRate: 100000, orderDateJalali: "1405/09/01", totalForeignAmount: 0, landedCostRial: 0, landedCostForeign: 0, createdAt: "2026-11-01T00:00:00Z", updatedAt: "2026-11-01T00:00:00Z", items: [], customValues: "{}", notes: "" };
  const writes: any[] = [];
  let detailReads = 0;
  let releaseDetail: (() => void) | undefined;
  g.fetch = (async (url: string, init?: { method?: string; body?: string }) => {
    const path = String(url);
    if (init?.method === "PUT") {
      const body = JSON.parse(init.body || "{}"); writes.push(body);
      order = { ...order, orderDateJalali: body.orderDate, updatedAt: "2026-11-24T08:00:00Z" };
    }
    if (path === "/api/purchase-orders/po-date" && !init?.method && ++detailReads === 1 && delayedDetail) {
      const oldOrder = { ...order };
      await new Promise<void>((resolve) => { releaseDetail = resolve; });
      return { ok: true, status: 200, json: async () => ({ success: true, purchaseOrder: oldOrder }) };
    }
    let payload: any = { success: true, rows: [], total: 0, totalPages: 1, page: 1, pageSize: 50, users: [], rates: [], notes: [] };
    if (path === "/api/purchase-orders/po-date") payload = { success: true, purchaseOrder: order };
    else if (path.startsWith("/api/purchase-orders?")) payload = { ...payload, rows: [order], total: 1 };
    else if (path === "/api/suppliers/supplier") payload = { success: true, supplier: { id: "supplier", name: "تامین‌کننده", status: "فعال" } };
    return { ok: true, status: 200, json: async () => payload };
  }) as never;
  const host = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
  const root = createRoot(host);
  const settle = async () => { for (let i = 0; i < 25; i++) await act(async () => { await Promise.resolve(); }); };
  const clickText = async (text: string) => { await act(async () => { Array.from(host.querySelectorAll<HTMLButtonElement>("button")).find((b) => b.textContent?.includes(text))!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); }); await settle(); };
  await act(async () => root.render(React.createElement(PurchaseOrdersView, { settings: DEFAULT_SETTINGS, currentUser: { isSystemAdmin: true } })));
  await settle();
  await clickText("نمایش اقلام و چرخه زمانی");
  ok("the old date appears on both summary and expanded timeline", (host.textContent!.match(/1405\/09\/01/g) || []).length === 2);
  await clickText("ویرایش جزئیات");
  const date = host.querySelector<HTMLInputElement>("#po-order-date-picker-wrapper input")!;
  ok("the edit starts with the stored order date", date?.value === "1405/09/01");
  act(() => { date.value = "1405/09/03"; handlers(date).onChange?.({ target: date }); });
  await act(async () => { host.querySelector<HTMLFormElement>("form")!.dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true })); });
  await settle();
  ok("the edited date reaches the server", writes.at(-1)?.orderDate === "1405/09/03");
  ok("both dates update on the still-expanded card", (host.textContent!.match(/1405\/09\/03/g) || []).length === 2 && !host.textContent!.includes("1405/09/01"));
  if (delayedDetail) {
    await act(async () => { releaseDetail?.(); }); await settle();
    ok("an older detail response cannot replace the saved dates", (host.textContent!.match(/1405\/09\/03/g) || []).length === 2);
  }
  await clickText("بستن جزئیات"); await clickText("نمایش اقلام و چرخه زمانی");
  ok("folding and reopening keeps the saved date", (host.textContent!.match(/1405\/09\/03/g) || []).length === 2);
  act(() => root.unmount()); host.remove(); g.fetch = original;
}

head("A saved supplier inquiry can move to another project");
{
  const { default: SupplierInquiriesView } = await import("../src/components/SupplierInquiriesView");
  const original = g.fetch;
  const source = { id: "old-project", name: "پروژه مبدا", code: "P1" };
  const destination = { id: "new-project", name: "پروژه مقصد", code: "P2" };
  const item = { id: "line", name: "فلومتر", quantity: 2, currency: "ریال", priceForeign: 500, priceRial: 500 };
  let inquiry = {
    id: "move-inquiry", projectId: source.id, project: source,
    supplierId: "supplier", supplier: { id: "supplier", name: "تأمین‌کننده" },
    creationDateJalali: "1405/09/01", items: [item], steps: [],
  };
  let saved: { projectId: string; items: { name: string; priceRial: number }[] } | undefined;
  g.fetch = async (url: string, init?: RequestInit) => {
    const path = String(url);
    let payload: Record<string, unknown> = { success: true, rows: [], total: 0, page: 1, totalPages: 1, rates: [] };
    if (path === "/api/supplier-inquiries/move-inquiry" && init?.method === "PUT") {
      saved = JSON.parse(String(init.body));
      inquiry = { ...inquiry, projectId: destination.id, project: destination };
      payload = { success: true, inquiry };
    } else if (path.startsWith("/api/supplier-inquiries?")) {
      payload = { ...payload, rows: [inquiry], total: 1 };
    } else if (path.startsWith("/api/projects?")) {
      payload = { ...payload, rows: [source, destination], total: 2 };
    }
    return { ok: true, status: 200, json: async () => payload };
  };

  const host = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
  const root = createRoot(host);
  try {
    await act(async () => root.render(React.createElement(SupplierInquiriesView, {
      settings: DEFAULT_SETTINGS, currentUser: { id: "admin", username: "admin", fullName: "Admin", role: "admin", permissions: defaultPermissions("admin"), isSystemAdmin: true },
    })));
    await act(async () => host.querySelector<HTMLButtonElement>('[title="ویرایش استعلام"]')?.click());
    const form = host.querySelector<HTMLFormElement>("#inquiry-modal-content form");
    const projectButton = (label: string) => Array.from(form?.querySelectorAll("button") ?? [])
      .find((button) => button.textContent?.includes(label));
    const picker = projectButton(source.name);
    ok("the saved project's picker is enabled", !!picker && !picker.disabled);
    await act(async () => picker?.click());
    await act(async () => projectButton(destination.name)?.click());
    await act(async () => {
      form?.dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true }));
    });
    ok("saving sends the new project with the existing quoted item and price",
      saved?.projectId === destination.id && saved.items[0]?.name === item.name &&
      saved.items[0]?.priceRial === item.priceRial, saved);
    ok("the refreshed card shows the destination project", !!host.textContent?.includes(destination.name));
  } finally {
    act(() => root.unmount());
    host.remove();
    g.fetch = original;
  }
}

head("Task list squares select mixed rows and leave board selection independent");
{
  const { default: TasksView } = await import("../src/components/TasksView");
  const original = g.fetch;
  const user = { id: "bulk-owner", username: "owner", fullName: "همکار", role: "user" as const, permissions: defaultPermissions("user") };
  const base = { status: "برای انجام", priority: "متوسط", createdAt: "2026-11-20T08:00:00Z" };
  let tasks = [
    { ...base, id: "bulk-task", title: "وظیفه نمونه", taskKind: "GENERAL", createdByUserId: user.id },
    { ...base, id: "bulk-sales", title: "پیگیری نمونه", taskKind: "SALES_FOLLOW_UP", createdByUserId: "other" },
  ];
  const referral = { id: "bulk-referral", status: "در انتظار اقدام", createdAt: base.createdAt, activity: { text: "ارجاع نمونه" } };
  const writes: { path: string; method: string; body: Record<string, unknown> }[] = [];
  g.fetch = async (url: string, init?: RequestInit) => {
    const path = String(url).split("?")[0];
    const method = init?.method ?? "GET";
    let payload: Record<string, unknown> = {
      success: true, rows: [], total: 0, page: 1, totalPages: 1, users: [],
      topUp: { promoted: 0, active: 0, min: 0, max: null },
    };
    if (path === "/api/tasks") payload = { ...payload, rows: tasks, total: tasks.length };
    else if (path === "/api/referrals") payload = { ...payload, rows: [referral], total: 1 };
    else if (path === "/api/tasks/bulk-task" && method === "PUT") {
      const body = JSON.parse(String(init?.body));
      tasks = tasks.map((row) => row.id === "bulk-task" ? { ...row, ...body } : row);
      writes.push({ path, method, body });
      payload.task = tasks[0];
    } else if (path === "/api/referrals/bulk-referral/status" && method === "PUT") {
      const body = JSON.parse(String(init?.body));
      referral.status = body.status;
      writes.push({ path, method, body });
    } else if (method === "DELETE") {
      writes.push({ path, method, body: {} });
      tasks = tasks.filter((row) => path !== `/api/tasks/${row.id}`);
    } else if (path === "/api/tasks/board/move") {
      writes.push({ path, method, body: JSON.parse(String(init?.body)) });
      payload = { ...payload, moved: 2, refused: 1, reasons: ["یک پیگیری در ستون مقصد مجاز نیست."] };
    }
    return { ok: true, status: 200, json: async () => payload };
  };

  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const click = async (element?: HTMLElement | null) => {
    await act(async () => element?.click());
  };
  const button = (text: string) => Array.from(host.querySelectorAll("button")).find((item) => item.textContent?.trim() === text);
  const chooseAction = (value: string) => {
    const select = host.querySelector<HTMLSelectElement>('[aria-label="اقدام گروهی"]');
    if (select) act(() => { select.value = value; handlers(select).onChange?.({ target: select }); });
  };
  const checkbox = (key: string) => host.querySelector<HTMLInputElement>(`[data-list-card-select="${key}"]`);
  try {
    await act(async () => root.render(React.createElement(TasksView, {
      settings: DEFAULT_SETTINGS, currentUser: user, initialTab: "list",
    })));
    await click(checkbox("task:bulk-task"));
    await click(checkbox("referral:bulk-referral"));
    ok("clicking either square selects the row without writing or opening a form",
      checkbox("task:bulk-task")?.checked === true && checkbox("referral:bulk-referral")?.checked === true &&
      writes.length === 0 && !host.querySelector('[role="dialog"]'));
    await click(button("انتخاب همهٔ موارد نمایش‌داده‌شده"));
    ok("select all includes the current sales follow-up", checkbox("task:bulk-sales")?.checked === true);
    chooseAction("DONE");
    await click(button("اعمال"));
    ok("bulk completion sends task and referral through their own endpoints, and skips sales follow-ups",
      writes.length === 2 && writes[0]?.path === "/api/tasks/bulk-task" &&
      writes[0]?.body.status === "انجام شده" && writes[1]?.path === "/api/referrals/bulk-referral/status" &&
      writes[1]?.body.status === "انجام شده" && host.textContent!.includes("نتیجه را در فرم همان پیگیری ثبت کنید"));
    ok("a completed task can still be selected again", checkbox("task:bulk-task")?.checked === false);

    await click(button("انتخاب همهٔ موارد نمایش‌داده‌شده"));
    chooseAction("DOING");
    await click(button("اعمال"));
    const move = writes.at(-1);
    ok("bulk reopening uses the board's capacity rules and reports partial refusals",
      move?.path === "/api/tasks/board/move" && move.body.lane === "DOING" &&
      JSON.stringify(move.body.referralIds) === '["bulk-referral"]' &&
      host.textContent!.includes("یک پیگیری در ستون مقصد مجاز نیست."));
    await click(checkbox("task:bulk-task"));
    await click(checkbox("referral:bulk-referral"));
    chooseAction("priority:بالا");
    await click(button("اعمال"));
    ok("bulk priority updates selected tasks but skips the referral",
      writes.at(-1)?.path === "/api/tasks/bulk-task" && writes.at(-1)?.body.priority === "بالا" &&
      host.textContent!.includes("تغییر اولویت برای وظیفه‌ها در دسترس است."));

    await click(button("انتخاب همهٔ موارد نمایش‌داده‌شده"));
    await click(button("حذف وظیفه‌ها (1)"));
    ok("bulk deletion asks for confirmation before sending any deletes", !!button("بله، حذف شود") && !writes.some((w) => w.method === "DELETE"));
    await click(button("بله، حذف شود"));
    const deletes = writes.filter((write) => write.method === "DELETE");
    ok("deletion sends only tasks authorized for this user",
      deletes.length === 1 && deletes[0]?.path === "/api/tasks/bulk-task");

    await click(host.querySelector<HTMLElement>("#task-main-tab-board"));
    const boardBox = host.querySelector<HTMLInputElement>('[id="work-board-select-referral:bulk-referral"]');
    ok("list selection does not carry over to the workboard", !!boardBox && !boardBox.checked && !host.querySelector("[data-task-list-actions]"));
    await click(boardBox);
    await click(host.querySelector<HTMLElement>("#task-main-tab-list"));
    ok("entry into the list starts a fresh selection", checkbox("referral:bulk-referral")?.checked === false);
    await click(host.querySelector<HTMLElement>("#task-main-tab-board"));
    ok("the workboard keeps its own selection", host.querySelector<HTMLInputElement>('[id="work-board-select-referral:bulk-referral"]')?.checked === true);
  } finally {
    act(() => root.unmount());
    host.remove();
    g.fetch = original;
  }
}

head("Proforma issue date sort spans projects and pages");
{
  const { default: ProformasView } = await import("../src/components/ProformasView");
  const original = g.fetch;
  const projectA = { id: "sort-a", name: "پروژه الف", code: "111", status: "جدید", customer: { id: "buyer", companyName: "خریدار" } };
  const projectB = { id: "sort-b", name: "پروژه ب", code: "222", status: "جدید" };
  const rows = [
    { id: "date-1", proformaNumber: "PF-OLD", issueDateJalali: "1405/07/01", projectId: projectA.id, project: projectA,
      finalAmount: "1100", taxAmount: "100" },
    { id: "date-2", proformaNumber: "PF-MIDDLE", issueDateJalali: "1405/08/01", projectId: projectB.id, project: projectB },
    { id: "date-3", proformaNumber: "PF-NEW", issueDateJalali: "1405/09/01", projectId: projectA.id, project: projectA,
      proformaType: "FINANCIAL", finalAmount: "1375", taxAmount: "125", taxPercent: "10",
      currency: "دلار", historicalExchangeRate: "900000" },
    { id: "date-4", proformaNumber: "PF-LATEST", issueDateJalali: "1405/10/01", projectId: null, project: null,
      proformaType: "TECHNICAL", finalAmount: "4079.81", taxPercent: "0" },
  ].map((row) => ({ status: "پیش‌نویس", outcomeStatus: "پیش‌نویس", currency: "ریال", items: [], ...row }));
  const reads: { sort: string | null; order: string | null; page: number }[] = [];
  const drawingUrl = `/uploads/${SPEC_IMAGE_FOLDER}/11111111-2222-4333-8444-555555555555.png`;
  const chosenUrl = `/uploads/${SPEC_IMAGE_FOLDER}/22222222-3333-4444-8555-666666666666.jpg`;
  let finishUpload = () => {};
  const uploadGate = new Promise<void>((resolve) => { finishUpload = resolve; });
  let uploads = 0;
  const writes: { path: string; body: Record<string, unknown> }[] = [];
  g.fetch = async (input: string, init?: RequestInit) => {
    const url = new URL(input, "http://localhost");
    let payload: Record<string, unknown> = { success: true, rows: [], total: 0, page: 1, totalPages: 1, rates: [] };
    if (url.pathname === "/api/proformas") {
      const sort = url.searchParams.get("sort");
      const order = url.searchParams.get("order");
      const page = Number(url.searchParams.get("page") || 1);
      reads.push({ sort, order, page });
      const ordered = order === "asc" ? rows : [...rows].reverse();
      payload = { ...payload, rows: ordered.slice((page - 1) * 2, page * 2), total: 4, page, totalPages: 2 };
    }
    if (url.pathname === "/api/exchange-rates") {
      payload.rates = [{ id: "usd", currency: "USD", name: "دلار", rateToRial: "1200000" }];
    }
    if (init?.method === "PUT") {
      writes.push({ path: url.pathname, body: JSON.parse(String(init.body)) });
    }
    if (url.pathname === "/api/proformas/date-3") {
      const requestedRate = writes.at(-1)?.path === url.pathname ? writes.at(-1)?.body.historicalExchangeRate : undefined;
      if (requestedRate !== undefined) rows[2].historicalExchangeRate = String(requestedRate);
      payload = { proforma: {
        ...rows[2], customerId: "buyer",
        items: [{ id: "line-priced", productName: "Pressure transmitter", quantity: 1,
          unitPriceRial: "1250", totalPriceRial: "1250", paymentTerm: "نقدی" }],
      } };
    }
    if (url.pathname === "/api/proformas/date-4") {
      payload = {
        proforma: {
          ...rows[3], customerId: "buyer",
          showOriginFlags: false,
          items: [
            { id: "line-cn", productName: "Flow meter", originCountryCode: "CN", quantity: 1, paymentTerm: "نقدی",
              techSpecs: `Scale diagram\n\u200f${specImageLine(drawingUrl)}` },
            { id: "line-de", productName: "Pressure transmitter", originCountryCode: "DE", quantity: 1, paymentTerm: "نقدی" },
          ],
        },
      };
    }
    if (url.pathname === "/api/upload" && url.searchParams.get("folder") === SPEC_IMAGE_FOLDER) {
      const first = ++uploads === 1;
      if (first) await uploadGate;
      payload = { success: true, url: first ? drawingUrl : chosenUrl };
    }
    return { ok: true, status: 200, json: async () => payload };
  };
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const sort = async (value: string) => {
    const select = host.querySelector<HTMLSelectElement>('[aria-label="ترتیب پیش‌فاکتورها"]');
    if (select) await act(async () => { select.value = value; handlers(select).onChange?.({ target: select }); });
  };
  const numbers = () => Array.from(host.querySelectorAll("tbody tr"))
    .map((row) => row.querySelector("td > span")?.textContent?.trim()).join(",");
  try {
    await act(async () => { root.render(React.createElement(ProformasView, { settings: DEFAULT_SETTINGS })); });
    ok("the project grouping is available on entry", host.textContent!.includes("باز کردن همه") && !numbers());
    await sort("desc");
    ok("newest first displays a single ordered list including quotes without a project",
      reads.at(-1)?.sort === "issueDate" && numbers() === "PF-LATEST,PF-NEW");
    const displayedRows = [...host.querySelectorAll('tbody tr')];
    ok("a technical proposal hides even a legacy amount and exchange conversion",
      !!displayedRows[0]?.textContent?.includes('بدون مبلغ') && !displayedRows[0]?.textContent?.includes('4,079.81'));
    ok("the financial quotation shows the amount excluding VAT under the new heading",
      host.textContent?.includes("مبلغ کل قبل از مالیات") && !!displayedRows[1]?.textContent?.includes("1,250 دلار") &&
      !displayedRows[1]?.textContent?.includes("1,375 دلار"));
    ok("the conversion uses the untaxed amount at the quote's saved rate",
      !!displayedRows[1]?.textContent?.includes("تسعیر مبنا 1,125,000,000 ریال"));
    const printOption = () => [...host.querySelectorAll('label')]
      .find((label) => label.textContent?.trim() === 'نمایش پرچم کشور سازنده در خروجی')?.querySelector('input');
    const preview = () => host.querySelector('iframe[title="پیش‌نمایش سند"]')?.getAttribute('srcdoc');
    const openPreview = displayedRows[0]?.querySelector<HTMLButtonElement>('button[title="مشاهده و چاپ"]');
    await act(async () => openPreview?.click());
    ok('the print preview starts with country flags off', printOption()?.checked === false &&
      !!preview()?.includes('Flow meter') && !preview()?.includes('/country-flags/'));
    ok('the real proforma preview prints the saved specification picture on the selected side',
      !!preview()?.includes('text-align:right;margin:5px 0;break-inside:avoid;"><img src="http://localhost' + drawingUrl) &&
      !preview()?.includes('[[تصویر '));
    await act(async () => printOption()?.click());
    ok('enabling country flags updates the print preview with each line’s country',
      printOption()?.checked === true && !!preview()?.includes('/country-flags/cn.svg') && !!preview()?.includes('/country-flags/de.svg'));
    await act(async () => printOption()?.click());
    ok('turning country flags off removes them from the print preview',
      printOption()?.checked === false && !!preview() && !preview()?.includes('/country-flags/'));
    const closePreview = [...host.querySelectorAll('button')].find((button) => button.textContent?.trim() === 'بستن پیش‌نمایش');
    await act(async () => closePreview?.click());
    const edit = (row: Element) => act(async () => row.querySelector<HTMLButtonElement>('button[title="ویرایش"]')?.click());
    const submitQuote = () => act(async () => {
      const form = host.querySelector('#proforma-number')?.closest('form');
      form?.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
    });
    await edit(displayedRows[1]);
    const rateInput = host.querySelector<HTMLInputElement>('#proforma-exchange-rate')!;
    ok("editing restores the saved exchange rate", rateInput.value === "900,000");
    const lineEquivalent = () => [...host.querySelectorAll("form small")]
      .find((label) => label.textContent?.includes("تسعیر مبنا"));
    ok("a foreign line shows its own rial equivalent under the original amount",
      lineEquivalent()?.textContent?.trim() === "تسعیر مبنا 1,125,000,000 ریال" &&
      !!lineEquivalent()?.parentElement?.textContent?.includes("1,250 دلار"));
    await act(async () => {
      rateInput.value = "۱٬۰۰۰٬۰۰۰";
      handlers(rateInput).onChange?.({ target: rateInput });
    });
    ok("the form's final rial equivalent still includes VAT at the newly entered rate",
      rateInput.closest("form")?.textContent?.includes("تسعیر مبنا 1,375,000,000 ریال"));
    ok("the row equivalent also follows the edited basis",
      lineEquivalent()?.textContent?.trim() === "تسعیر مبنا 1,250,000,000 ریال");
    await submitQuote();
    ok("the quote saves the typed rate and the refreshed list uses it",
      writes.at(-1)?.body.historicalExchangeRate === 1_000_000 &&
      !!host.querySelectorAll("tbody tr")[1]?.textContent?.includes("تسعیر مبنا 1,250,000,000 ریال"));
    await act(async () => host.querySelectorAll("tbody tr")[1]
      ?.querySelector<HTMLButtonElement>('button[title="مشاهده و چاپ"]')?.click());
    ok("the customer document keeps the billed total with VAT and no internal equivalent",
      !!preview()?.includes("1,375 دلار") && !!preview()?.includes("Pressure transmitter") && !preview()?.includes("1,250,000,000"));
    await act(async () => [...host.querySelectorAll('button')]
      .find((button) => button.textContent?.trim() === "بستن پیش‌نمایش")?.click());
    await edit(host.querySelectorAll("tbody tr")[1]);
    const currencyChoice = host.querySelector<HTMLSelectElement>('#proforma-currency')!;
    await act(async () => {
      currencyChoice.value = "ریال";
      handlers(currencyChoice).onChange?.({ target: currencyChoice });
    });
    ok("converting a priced quote to rial uses its entered basis as the source rate",
      currencyChoice.value === "ریال" && currencyChoice.closest("form")?.textContent?.includes("1,250,000,000 ریال"));
    ok("a rial line has no second amount", !lineEquivalent());
    await act(async () => [...currencyChoice.closest("form")!.querySelectorAll('button')]
      .find((button) => button.textContent?.trim() === "انصراف")?.click());
    const next = Array.from(host.querySelectorAll("button")).find((button) => button.textContent?.trim() === "بعدی");
    await act(async () => next?.click());
    ok("continuing to page two preserves the selected issue date order",
      reads.at(-1)?.page === 2 && reads.at(-1)?.order === "desc" && numbers() === "PF-MIDDLE,PF-OLD");
    ok("a rial document also shows the amount before VAT and the corresponding toman value",
      host.querySelectorAll("tbody tr")[1]?.textContent?.includes("1,000 ریال") &&
      host.querySelectorAll("tbody tr")[1]?.textContent?.includes("100 تومان"));
    await sort("asc");
    ok("changing direction requests the first page sorted by the issue date",
      reads.at(-1)?.page === 1 && reads.at(-1)?.order === "asc" &&
      reads.at(-1)?.sort === "issueDate" && numbers() === "PF-OLD,PF-MIDDLE");
    await sort("desc");
    await edit(host.querySelectorAll("tbody tr")[0]);
    const numberField = host.querySelector<HTMLInputElement>('#proforma-number')!;
    const switchKind = (label: string) => act(async () => [...host.querySelectorAll('button')]
      .find((button) => button.textContent?.trim().endsWith(label))?.click());
    await switchKind("پیش‌فاکتور مالی");
    ok("converting a technical quote opens the financial form with an automatic number",
      numberField.value === "" && host.textContent?.includes("شماره هنگام ثبت بر اساس نوع سند تعیین می‌شود"));
    ok("a technical copy opens for financial pricing with 10 percent VAT",
      host.querySelector<HTMLInputElement>("#proforma-tax-percent")?.value === "10");
    await switchKind("پیش‌فاکتور فنی");
    ok("returning to the original type restores the existing number", numberField.value === "PF-LATEST");
    await switchKind("پیش‌فاکتور مالی");
    await submitQuote();
    ok("the type-change save asks the server to number the converted copy",
      writes.at(-1)?.path === "/api/proformas/date-4" && writes.at(-1)?.body.proformaNumber === "" &&
      writes.at(-1)?.body.proformaType === "FINANCIAL");
    ok("the converted quote saves the 10 percent VAT rate", writes.at(-1)?.body.taxPercent === 10);
    await sort("project");
    ok("selecting project grouping restores the accordions", host.textContent!.includes("باز کردن همه") && !numbers());
    const newQuote = [...host.querySelectorAll('button')].find((button) => button.textContent?.trim() === 'صدور پیش‌فاکتور جدید');
    await act(async () => newQuote?.click());
    const country = host.querySelector<HTMLSelectElement>('select[aria-label="کشور سازنده ردیف 1"]');
    ok('a new proforma line defaults to China and the form has no print option', country?.value === 'CN' && !printOption());
    if (country) await act(async () => { country.value = 'DE'; handlers(country).onChange?.({ target: country }); });
    ok('the form still allows changing the country', country?.value === 'DE');
    const specs = host.querySelector<HTMLTextAreaElement>('textarea[placeholder^="مثال: سایز"]')!;
    const editSpecs = (value: string) => act(() => { specs.value = value; handlers(specs).onChange?.({ target: specs }); });
    editSpecs("Model: P200");
    specs.setSelectionRange(specs.value.length, specs.value.length);
    const clipboardImage = new File(["mock pixels"], "clipboard.png", { type: "image/png" });
    let intercepted = false;
    await act(async () => {
      handlers(specs).onPaste?.({
        clipboardData: { files: [clipboardImage], getData: () => "" },
        preventDefault: () => { intercepted = true; },
      });
    });
    ok('an image paste uploads to the specification folder and the pending upload blocks a premature save',
      intercepted && uploads === 1 && [...host.querySelectorAll<HTMLButtonElement>('button[type="submit"]')]
        .some((button) => button.disabled && button.textContent?.includes("در حال بارگذاری تصاویر")));
    editSpecs("Model: P200\nBody: 316");
    specs.setSelectionRange(specs.value.length, specs.value.length);
    await act(async () => finishUpload());
    ok('finishing the upload inserts the image while keeping text typed during the upload',
      specs.value === `Model: P200\nBody: 316\n${specImageLine(drawingUrl)}`);
    const selectImage = () => host.querySelector<HTMLButtonElement>('button[data-spec-image-line]')?.click();
    const align = async (label: string) => {
      await act(async () => {
        selectImage();
        host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)?.click();
      });
      return host.querySelector<HTMLImageElement>('[data-rich-preview] img')?.parentElement?.parentElement?.style.textAlign;
    };
    ok('clicking the image and using the existing right and left buttons aligns its preview',
      await align('راست‌چین سطر') === 'right' && await align('چپ‌چین سطر') === 'left');
    specs.setSelectionRange(specs.value.length, specs.value.length);
    const fileControl = host.querySelector<HTMLInputElement>('input[type="file"][multiple]')!;
    Object.defineProperty(fileControl, 'files', { value: [new File(["mock pixels"], "diagram.jpg", { type: "image/jpeg" })] });
    await act(async () => { handlers(fileControl).onChange?.({ currentTarget: fileControl }); });
    ok('a user can add a second image with the file picker',
      uploads === 2 && specs.value.includes(specImageLine(chosenUrl)) &&
      host.querySelectorAll('[data-rich-preview] img').length === 2);
  } finally {
    act(() => root.unmount());
    host.remove();
    g.fetch = original;
  }
}

head("The message template palette inserts the selected module's variables");
{
  const { TemplateVariablePalette, TemplatePreview } = await import("../src/components/MessageTemplateHelp");
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const Template = () => {
    const [body, setBody] = useState("");
    return React.createElement(React.Fragment, null,
      React.createElement(TemplateVariablePalette, { onInsert: (key) => setBody((old) => old + " {" + key + "}") }),
      React.createElement(TemplatePreview, { body }),
    );
  };
  const click = (label: string) => {
    const button = Array.from(host.querySelectorAll("button")).find((item) => item.textContent?.trim() === label);
    act(() => button?.click());
  };
  act(() => root.render(React.createElement(Template)));
  click("نام کارشناس پروژه");
  const modulePicker = host.querySelector<HTMLSelectElement>('[aria-label="انتخاب ماژول برای درج مسئول"]');
  if (modulePicker) act(() => handlers(modulePicker).onChange?.({ target: { value: "afterSalesServices" } }));
  click("درج داخلی مسئول");
  ok("both project and module placeholders are inserted and previewed",
    !!host.textContent?.includes("projectExpertName") && host.textContent.includes("moduleResponsible.afterSalesServices.extension") &&
    host.textContent.includes("امیرحسین شیخانی") && host.textContent.includes("1423"));
  act(() => root.unmount());
  host.remove();
}

console.log(`\n${"─".repeat(56)}\n${pass} checks passed, ${fails.length} failed`);

if (fails.length) {
  console.log("Failures:");
  fails.forEach((f) => console.log("  • " + f));
  process.exitCode = 1;
}
