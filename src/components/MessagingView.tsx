import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle, CheckCircle2, Clock, Copy, Loader2, MessageSquare, Plus, QrCode, RotateCcw,
  Send, Settings as SettingsIcon, Smartphone, Trash2, Unlink, Users, X, XCircle,
  type LucideIcon,
} from 'lucide-react';
import type { ERPSettings, User } from '../types';
import {
  STAFF_CHANNELS, STAFF_CHANNEL_HINTS, STAFF_CHANNEL_LABELS,
  STAFF_NOTIFICATION_KINDS, STAFF_NOTIFICATION_LABELS, STAFF_SAMPLE_VALUES,
  STAFF_VARIABLES, type StaffNotificationKind, staffChannelChoice,
  staffFallsBackToSms, staffTemplateFor,
} from '../utils/staffNotifications';
import { ApiError } from '../api/client';
import { formatDateTimeToShamsi } from '../dateUtils';

/** «1405/07/11 ساعت 19:30» — the seconds say nothing about when a message goes. */
function scheduledLabel(at: string): string {
  return formatDateTimeToShamsi(at).replace(/:\d{2}$/, '');
}
import CampaignsTab from './CampaignsTab';
import MessagingInbox from './MessagingInbox';
import {
  BaleChatRow, MessageRow, MessageTemplateRow, ProviderSummary, messagingApi,
} from '../api/messaging';
import {
  ALL_CHANNELS, ALL_SMS_PROVIDERS, BALE_MODES, BALE_MODE_LABELS, CHANNELS, CHANNEL_LABELS,
  Channel, MESSAGE_STATUS, baleModeOf,
  SAMPLE_VARIABLE_VALUES, SMS_PROVIDERS, SMS_PROVIDER_SPECS,
  STATUS_LABELS, isChannel, renderTemplate, smsLength, smsProviderOf, smsProviderSpec,
} from '../utils/messaging';
import { TemplatePreview, TemplateVariablePalette } from './MessageTemplateHelp';
import {
  WHATSAPP_FAILURE_ADVICE, WHATSAPP_FAILURE_LABELS, WHATSAPP_STATES,
  WHATSAPP_STATE_ADVICE, WHATSAPP_STATE_LABELS, type WhatsappState,
} from '../utils/whatsapp';
import {
  TELEGRAM_FAILURE_ADVICE, TELEGRAM_FAILURE_LABELS,
  TELEGRAM_STATE_ADVICE, TELEGRAM_STATE_LABELS,
} from '../utils/telegram';


/**
 * The messaging module: an outbox, the templates that fill it, and the
 * credentials that let it leave the building.
 *
 * There is no automation tab. Automated sending is a third kind of *action* on
 * the workflow engine that already exists — the rule editor in the settings
 * screen is where «when a purchase order reaches customs clearance, tell the
 * customer» is written, alongside every other rule, rather than in a second
 * place with a second set of triggers to keep in step.
 */

interface Props {
  settings: ERPSettings;
  /** Absent means the behaviour panel is read-only — nothing to save with. */
  onUpdateSettings?: (next: ERPSettings) => void;
  currentUser?: User | null;
}

type Tab = 'outbox' | 'inbox' | 'campaigns' | 'templates' | 'providers';

const STATUS_STYLE: Record<string, string> = {
  QUEUED: 'bg-sky-50 text-sky-700 border-sky-200',
  SENT: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  FAILED: 'bg-rose-50 text-rose-700 border-rose-200',
  CANCELLED: 'bg-slate-100 text-slate-500 border-slate-200',
};

const STATUS_ICON: Record<string, React.ReactNode> = {
  QUEUED: <Clock size={11} />,
  SENT: <CheckCircle2 size={11} />,
  FAILED: <XCircle size={11} />,
  CANCELLED: <X size={11} />,
};

/**
 * The non-secret fields each channel needs, and how to label them.
 *
 * `type: 'checkbox'` draws a switch rather than a box — the two TLS settings
 * are booleans and existed in the configuration from the start, but nothing
 * drew them, so the only way to reach them was a hand-written database row.
 * That is what left a company on shared hosting stuck: their mail server
 * answers on their own domain while the certificate belongs to the host's, and
 * the one switch that gets past it was unreachable.
 */
interface ProviderField { key: string; label: string; type?: string; hint?: string }

const PROVIDER_FIELDS: Record<Channel, ProviderField[]> = {
  /*
   * The SMS boxes are not written out here.
   *
   * Which of them exist depends on the panel — MeliPayamak wants a username, a
   * password and a line; Kavenegar wants an API key and nothing else — and a
   * second copy of that list on the screen is how a form comes to offer a field
   * the driver never reads, or to hide one it requires. `SMS_PROVIDER_SPECS` is
   * the catalogue and `fieldsFor` below reads it.
   */
  SMS: [],
  BALE: [],
  /*
   * WhatsApp has no credential to type, and that is the point of it rather than
   * an omission: the authorisation *is* the linked device, granted once by
   * scanning a code with the phone that owns the line. So the card draws the
   * link panel below instead of a form — an empty field list here must not be
   * read as a form that failed to render.
   */
  WHATSAPP: [],
  /*
   * The pair from my.telegram.org — the only channel here whose *application*
   * has to be registered, because Telegram's protocol carries an `api_id` on
   * every connection made by an account (a bot needs none, and a bot cannot
   * write to anybody who has not written to it first, which is why this is not
   * one). The hash is a secret and is drawn from `row.secrets` below like every
   * other; the id is a number and is shown back, which is what lets somebody
   * check they typed the right one.
   */
  TELEGRAM: [
    {
      key: 'apiId',
      label: 'API ID',
      hint: 'از my.telegram.org با همان شمارهٔ خط شرکت وارد شوید، «API development tools» را باز کنید و یک اپلیکیشن بسازید. این دو مقدار یک‌بار گرفته می‌شوند و همیشه همان می‌مانند.',
    },
  ],
  EMAIL: [
    { key: 'host', label: 'آدرس سرور SMTP' },
    { key: 'port', label: 'پورت', type: 'number' },
    { key: 'user', label: 'نام کاربری' },
    { key: 'fromAddress', label: 'ایمیل فرستنده' },
    { key: 'fromName', label: 'نام فرستنده' },
    {
      key: 'secure',
      label: 'اتصال امن مستقیم (SSL)',
      type: 'checkbox',
      hint: 'برای پورت ۴۶۵. اگر تیک نخورده باشد و پورت ۴۶۵ باشد، خودکار فعال می‌شود؛ پورت ۵۸۷ اتصال را بعداً ارتقا می‌دهد و به این گزینه نیاز ندارد.',
    },
    {
      key: 'allowSelfSigned',
      label: 'پذیرش گواهی نامعتبر سرور',
      type: 'checkbox',
      hint: 'وقتی نام سرور با گواهی امنیتی آن هم‌خوانی ندارد (میزبانی اشتراکی) یا گواهی خودامضاست. فقط برای سروری که به آن اطمینان دارید.',
    },
  ],
};

const SECRET_LABELS: Record<string, string> = {
  password: 'رمز عبور',
  botToken: 'توکن ربات',
  safirApiKey: 'کلید دسترسی (api-access-key)',
  apiHash: 'API Hash',
};

/**
 * The boxes to draw for one provider row, given what its form currently says.
 *
 * `config` is the stored configuration with the unsaved draft laid over it, so
 * choosing another SMS panel redraws the form immediately rather than after a
 * save — otherwise somebody picks «کاوه‌نگار», sees a username box, and fills
 * it in.
 */
function fieldsFor(channel: Channel, config: Record<string, unknown>): ProviderField[] {
  if (channel === CHANNELS.SMS) {
    return smsProviderSpec(config).fields.filter((f) => !f.secret);
  }
  if (channel === CHANNELS.BALE && baleModeOf(config) === BALE_MODES.SAFIR) {
    return [{
      key: 'safirBotId',
      label: 'شناسه بازو (Bot_id)',
      hint: 'از داشبورد business.bale.ai، بخش «سفیر ← وب‌سرویس ← اطلاعات وب‌سرویس».',
    }];
  }
  return PROVIDER_FIELDS[channel];
}

/** Which secrets this panel actually uses, of all the ones the server hides. */
function secretsFor(
  channel: Channel,
  config: Record<string, unknown>,
  secrets: Record<string, string | null>,
): string[] {
  if (channel === CHANNELS.SMS) {
    const used = smsProviderSpec(config).fields.filter((f) => f.secret).map((f) => f.key);
    // The other panel's stored credentials are kept and stay hidden; they are
    // simply not asked for while it is not the panel in use.
    return used.filter((key) => key in secrets);
  }
  if (channel === CHANNELS.BALE) {
    // The other mode's secret is kept and stays hidden; it is not asked for.
    const used = baleModeOf(config) === BALE_MODES.SAFIR ? 'safirApiKey' : 'botToken';
    return [used].filter((key) => key in secrets);
  }
  return Object.keys(secrets);
}

/** One label per field, from the catalogue where there is one. */
function labelFor(channel: Channel, config: Record<string, unknown>, key: string): string {
  if (channel === CHANNELS.SMS) {
    const field = smsProviderSpec(config).fields.find((f) => f.key === key);
    if (field) return field.label;
  }
  return SECRET_LABELS[key] ?? key;
}

export default function MessagingView({ settings, onUpdateSettings, currentUser = null }: Props) {
  const [tab, setTab] = useState<Tab>('outbox');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  /**
   * Provider credentials are administration, not day-to-day messaging work.
   *
   * The server gates them on `settings` regardless; this only decides whether
   * the tab is drawn, so nobody is offered a screen they cannot save.
   */
  const canConfigure = !!currentUser?.isSystemAdmin
    || currentUser?.permissions?.settings === true;

  /*
   * Stable identities, and this is load-bearing rather than tidiness.
   *
   * Both are handed to the tabs below, which list them among the dependencies
   * of the `useCallback` that loads their data — so a new function on every
   * render meant a new `load` on every render, and the `useEffect` watching
   * `load` fired again. One failed request then set the error banner, which
   * re-rendered this component, which rebuilt these, which reloaded, which
   * failed: the screen refetched in a loop and jumped back to the top each
   * time, which is exactly what it looked like from the outside.
   *
   * `useCallback` with no dependencies is correct here because the only things
   * they close over are state setters, whose identities React guarantees.
   */
  const report = useCallback((err: unknown, fallback: string) => {
    setError(err instanceof ApiError ? err.message : fallback);
    if (!(err instanceof ApiError)) console.error(fallback, err);
  }, []);

  const flash = useCallback((text: string) => {
    setNotice(text);
    window.setTimeout(() => setNotice((n) => (n === text ? null : n)), 4000);
  }, []);

  return (
    <div className="space-y-5" dir="rtl">
      <div className="flex items-center gap-2.5">
        <div className="p-2 bg-white border border-slate-200 rounded-xl text-sky-600">
          <MessageSquare size={20} />
        </div>
        <div>
          <h2 className="text-lg font-bold text-slate-800">ارسال پیام</h2>
          <p className="text-[11px] text-slate-400 mt-0.5">
            پیامک، بله و ایمیل — به‌صورت دستی یا از طریق قواعد خودکار
          </p>
        </div>
      </div>

      {error && (
        <div className="border border-rose-100 bg-rose-50 rounded-xl p-3 text-[11px] text-rose-800 flex items-start gap-2">
          <AlertCircle size={14} className="shrink-0 mt-0.5" />
          <span className="flex-1">{error}</span>
          <button type="button" onClick={() => setError(null)}><X size={13} /></button>
        </div>
      )}
      {notice && (
        <div className="border border-emerald-100 bg-emerald-50 rounded-xl p-3 text-[11px] text-emerald-800">
          {notice}
        </div>
      )}

      <div className="flex border-b border-slate-200">
        {([
          ['outbox', 'صف و سوابق ارسال'],
          ['inbox', 'صندوق دریافتی'],
          ['campaigns', 'سگمنت‌ها و کمپین‌ها'],
          ['templates', 'قالب‌های پیام'],
          ...(canConfigure ? [['providers', 'تنظیمات درگاه‌ها'] as [Tab, string]] : []),
        ] as [Tab, string][]).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => { setTab(id); setError(null); }}
            className={`px-5 py-2.5 text-xs font-bold transition-colors ${
              tab === id
                ? 'text-sky-600 border-b-2 border-sky-600'
                : 'text-slate-500 hover:text-slate-700'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'outbox' && <Outbox onError={report} onNotice={flash} />}
      {tab === 'inbox' && <MessagingInbox onError={report} onNotice={flash} />}
      {tab === 'campaigns' && <CampaignsTab onError={report} onNotice={flash} />}
      {tab === 'templates' && <Templates settings={settings} onError={report} onNotice={flash} />}
      {tab === 'providers' && canConfigure && (
        <>
          <SendingBehaviour
            settings={settings}
            onUpdateSettings={onUpdateSettings}
            onNotice={flash}
          />
          <StaffNotifications
            settings={settings}
            onUpdateSettings={onUpdateSettings}
            onNotice={flash}
          />
          <Providers onError={report} onNotice={flash} />
        </>
      )}
    </div>
  );
}

/* --------------------------------- outbox --------------------------------- */

function Outbox({
  onError, onNotice,
}: { onError: (e: unknown, f: string) => void; onNotice: (t: string) => void }) {
  const [rows, setRows] = useState<MessageRow[]>([]);
  const [summary, setSummary] = useState<Record<string, number>>({});
  const [status, setStatus] = useState('all');
  const [channel, setChannel] = useState('all');
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [page, counts] = await Promise.all([
        messagingApi.list({ status, channel, pageSize: 50, sort: 'createdAt', order: 'desc' }),
        messagingApi.summary(),
      ]);
      setRows(page.rows);
      setSummary(counts);
    } catch (err) {
      onError(err, 'خواندن صف پیام‌ها با خطا مواجه شد.');
    } finally {
      setLoading(false);
    }
  }, [status, channel, onError]);

  useEffect(() => { void load(); }, [load]);

  const act = async (fn: () => Promise<unknown>, done: string) => {
    try {
      await fn();
      onNotice(done);
      await load();
    } catch (err) {
      onError(err, 'انجام این عملیات ممکن نشد.');
    }
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
        {(Object.keys(STATUS_LABELS) as (keyof typeof STATUS_LABELS)[]).map((key) => (
          <div key={key} className="border border-slate-150 rounded-xl p-3 bg-white">
            <div className="text-[10px] text-slate-500">{STATUS_LABELS[key]}</div>
            <div className="text-lg font-extrabold text-slate-800">
              {(summary[key] ?? 0).toLocaleString('fa-IR')}
            </div>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <select
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          className="border border-slate-200 rounded-lg px-2 py-1.5 text-xs bg-white"
        >
          <option value="all">همه وضعیت‌ها</option>
          {Object.entries(STATUS_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <select
          value={channel}
          onChange={(e) => setChannel(e.target.value)}
          className="border border-slate-200 rounded-lg px-2 py-1.5 text-xs bg-white"
        >
          <option value="all">همه روش‌ها</option>
          {ALL_CHANNELS.map((c) => <option key={c} value={c}>{CHANNEL_LABELS[c]}</option>)}
        </select>

        {/*
          The worker runs every minute on its own. This is for when somebody is
          standing there having just queued something and would rather not wait.
        */}
        <button
          type="button"
          onClick={() => act(() => messagingApi.runQueue(), 'صف ارسال اجرا شد.')}
          className="px-3 py-1.5 border border-slate-200 rounded-lg text-xs font-bold text-slate-600 hover:bg-slate-50 flex items-center gap-1.5"
        >
          <Send size={13} />
          اجرای صف
        </button>
      </div>

      {loading ? (
        <div className="py-12 text-center text-slate-400">
          <Loader2 size={20} className="animate-spin inline-block" />
        </div>
      ) : rows.length === 0 ? (
        <div className="py-12 text-center text-xs text-slate-400 bg-slate-50/60 rounded-2xl border border-slate-150">
          هنوز پیامی ثبت نشده است.
        </div>
      ) : (
        <div className="space-y-2">
          {rows.map((row) => (
            <div key={row.id} className="border border-slate-150 rounded-xl p-3 bg-white space-y-2">
              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                <span className={`px-2 py-0.5 rounded-full border font-bold flex items-center gap-1 ${
                  STATUS_STYLE[row.status] ?? STATUS_STYLE.CANCELLED
                }`}>
                  {STATUS_ICON[row.status]}
                  {STATUS_LABELS[row.status as keyof typeof STATUS_LABELS] ?? row.status}
                </span>
                <span className="text-slate-500">
                  {CHANNEL_LABELS[row.channel as Channel] ?? row.channel}
                </span>
                <span className="font-mono text-slate-700" dir="ltr">{row.recipient}</span>
                {row.recipientName && <span className="text-slate-400">({row.recipientName})</span>}
                {/* A dry run wrote the row and never called the provider. */}
                {row.dryRun && (
                  <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 border border-amber-100 font-bold">
                    آزمایشی
                  </span>
                )}
              </div>

              <p className="text-xs text-slate-700 leading-relaxed whitespace-pre-wrap">{row.body}</p>

              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-slate-400">
                {row.customer && <span>{row.customer.companyName}</span>}
                {row.project && <span>پروژه {row.project.code}</span>}
                {row.status === MESSAGE_STATUS.QUEUED ? (
                  /*
                   * A queued row is waiting for a moment, and the date alone
                   * hid it: a notice held until 19:30 by a quiet window set
                   * back to front read as «stuck» with nothing saying until when.
                   */
                  <span data-queued-until>
                    زمان ارسال: {scheduledLabel(row.scheduledAt)}
                  </span>
                ) : (
                  <span className="font-mono" dir="ltr">
                    {row.sentAtJalali || row.scheduledAtJalali || ''}
                  </span>
                )}
                {row.workflowRuleName
                  ? <span>قاعده: {row.workflowRuleName}</span>
                  : row.createdByName && <span>{row.createdByName}</span>}
                {row.attempts > 0 && <span>{row.attempts.toLocaleString('fa-IR')} تلاش</span>}
              </div>

              {row.lastError && (
                <p className="text-[10px] text-rose-700 bg-rose-50 border border-rose-100 rounded-lg px-2 py-1">
                  {row.lastError}
                </p>
              )}

              <div className="flex gap-2">
                {row.status === MESSAGE_STATUS.QUEUED && (
                  <button
                    type="button"
                    onClick={() => act(() => messagingApi.cancel(row.id), 'پیام لغو شد.')}
                    className="px-2.5 py-1 border border-slate-200 rounded-lg text-[10px] font-bold text-slate-600 hover:bg-slate-50"
                  >
                    لغو ارسال
                  </button>
                )}
                {row.status === MESSAGE_STATUS.FAILED && (
                  <button
                    type="button"
                    onClick={() => act(() => messagingApi.retry(row.id), 'پیام دوباره در صف قرار گرفت.')}
                    className="px-2.5 py-1 border border-sky-200 rounded-lg text-[10px] font-bold text-sky-700 hover:bg-sky-50 flex items-center gap-1"
                  >
                    <RotateCcw size={11} />
                    ارسال مجدد
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/* -------------------------------- templates ------------------------------- */

function Templates({
  settings, onError, onNotice,
}: {
  settings: ERPSettings;
  onError: (e: unknown, f: string) => void;
  onNotice: (t: string) => void;
}) {
  const [rows, setRows] = useState<MessageTemplateRow[]>([]);
  const [editing, setEditing] = useState<Partial<MessageTemplateRow> | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setRows(await messagingApi.templates());
    } catch (err) {
      onError(err, 'خواندن قالب‌ها با خطا مواجه شد.');
    } finally {
      setLoading(false);
    }
  }, [onError]);

  useEffect(() => { void load(); }, [load]);

  const save = async () => {
    if (!editing) return;
    if (!String(editing.body ?? '').trim()) {
      onError(new ApiError('متن قالب خالی است.', 400), '');
      return;
    }
    try {
      if (editing.id) await messagingApi.updateTemplate(editing.id, editing);
      else await messagingApi.createTemplate(editing);
      setEditing(null);
      onNotice('قالب ذخیره شد.');
      await load();
    } catch (err) {
      onError(err, 'ذخیره قالب با خطا مواجه شد.');
    }
  };

  const remove = async (id: string) => {
    if (!window.confirm('این قالب حذف شود؟')) return;
    try {
      await messagingApi.deleteTemplate(id);
      onNotice('قالب حذف شد.');
      await load();
    } catch (err) {
      onError(err, 'حذف قالب ممکن نشد.');
    }
  };

  const channel = isChannel(editing?.channel) ? editing.channel : CHANNELS.SMS;

  /*
   * The message as the customer will read it.
   *
   * Rendered against the sample values, which is also what the part counter
   * measures — counting the template instead misprices every send, and always
   * downwards where it matters: «{{customerName}}» is eighteen characters and
   * «شرکت پتروشیمی نمونه» is nineteen, so the template that looked like one SMS
   * goes out as two.
   */
  const bodyPreview = renderTemplate(editing?.body, SAMPLE_VARIABLE_VALUES);
  const length = smsLength(bodyPreview);

  return (
    <div className="space-y-4">
      <button
        type="button"
        onClick={() => setEditing({ channel: CHANNELS.SMS, body: '', active: true })}
        className="px-4 py-2 bg-sky-500 hover:bg-sky-600 text-white rounded-xl text-xs font-bold flex items-center gap-1.5"
      >
        <Plus size={14} />
        قالب جدید
      </button>

      {loading ? (
        <div className="py-12 text-center text-slate-400">
          <Loader2 size={20} className="animate-spin inline-block" />
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {rows.map((row) => (
            <div key={row.id} className="border border-slate-150 rounded-xl p-3 bg-white space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="font-bold text-xs text-slate-800">{row.name}</span>
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                    {CHANNEL_LABELS[row.channel as Channel] ?? row.channel}
                  </span>
                  {!row.active && (
                    <span className="text-[10px] text-slate-400">غیرفعال</span>
                  )}
                </div>
                <div className="flex gap-1">
                  <button type="button" onClick={() => setEditing(row)} className="p-1 text-slate-500 hover:text-sky-600">
                    <SettingsIcon size={13} />
                  </button>
                  <button type="button" onClick={() => remove(row.id)} className="p-1 text-slate-400 hover:text-rose-600">
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
              <p className="text-[11px] text-slate-600 leading-relaxed whitespace-pre-wrap line-clamp-3">
                {row.body}
              </p>
            </div>
          ))}
        </div>
      )}

      {editing && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center z-50 p-4" dir="rtl">
          <div className="bg-white rounded-2xl w-full max-w-xl shadow-xl border border-slate-100 max-h-[90vh] overflow-y-auto">
            <div className="px-5 py-3.5 border-b border-slate-100 bg-slate-50 flex justify-between items-center">
              <h3 className="font-bold text-slate-800 text-sm">
                {editing.id ? 'ویرایش قالب پیام' : 'قالب پیام جدید'}
              </h3>
              <button type="button" onClick={() => setEditing(null)} className="text-slate-400 hover:text-slate-600">
                <X size={16} />
              </button>
            </div>

            <div className="p-5 space-y-3.5 text-right">
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-[11px] font-bold text-slate-600">نام قالب</label>
                  <input
                    type="text"
                    value={editing.name ?? ''}
                    onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                    className="w-full border border-slate-200 rounded-lg px-3 py-2 text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-bold text-slate-600">روش ارسال</label>
                  <select
                    value={channel}
                    onChange={(e) => setEditing({ ...editing, channel: e.target.value })}
                    className="w-full border border-slate-200 rounded-lg px-3 py-2 text-xs bg-white"
                  >
                    {ALL_CHANNELS.map((c) => <option key={c} value={c}>{CHANNEL_LABELS[c]}</option>)}
                  </select>
                </div>
              </div>

              {channel === CHANNELS.EMAIL && (
                <div className="space-y-1">
                  <label className="text-[11px] font-bold text-slate-600">موضوع ایمیل</label>
                  <input
                    type="text"
                    value={editing.subject ?? ''}
                    onChange={(e) => setEditing({ ...editing, subject: e.target.value })}
                    className="w-full border border-slate-200 rounded-lg px-3 py-2 text-xs"
                  />
                </div>
              )}

              <div className="space-y-1">
                <label className="text-[11px] font-bold text-slate-600">متن پیام</label>
                <textarea
                  rows={6}
                  value={editing.body ?? ''}
                  onChange={(e) => setEditing({ ...editing, body: e.target.value })}
                  placeholder="مثال: {{customerName}} عزیز، سفارش پروژه {{projectCode}} وارد مرحله ترخیص گمرک شد."
                  className="w-full border border-slate-200 rounded-lg px-3 py-2 text-xs leading-relaxed"
                />
              </div>

              {/*
                The part counter is money, not decoration: Persian goes as UCS-2,
                so 70 characters fit in one part and 67 in each after that. Three
                characters over the line doubles the bill on every single send.
              */}
              {channel === CHANNELS.SMS && (
                <div className={`text-[10px] font-mono rounded-lg px-2 py-1.5 ${
                  length.parts > 1
                    ? 'bg-amber-50 text-amber-800 border border-amber-100'
                    : 'bg-slate-50 text-slate-500 border border-slate-150'
                }`}>
                  {length.characters.toLocaleString('fa-IR')} کاراکتر ·{' '}
                  {length.parts.toLocaleString('fa-IR')} پیامک ·{' '}
                  {length.charactersLeft.toLocaleString('fa-IR')} کاراکتر تا بخش بعد
                  {length.parts > 1 && ' — هزینه‌ی ارسال چند برابر می‌شود.'}
                </div>
              )}

              {/*
                The message as the customer will read it, so the spacing, the
                honorific and the length are visible before it is saved rather
                than after it has been sent.
              */}
              <div className="space-y-1">
                <label className="text-[11px] font-bold text-slate-600">
                  پیش‌نمایش (با مقادیر نمونه)
                </label>
                <TemplatePreview body={editing?.body} subject={editing?.subject} channel={channel} />
              </div>

              {/*
                One component, used by the messaging screen and the workflow
                rule editor alike: a second copy is a second answer to «which
                variables exist», and the rule editor is a different module.
              */}
              <TemplateVariablePalette
                onInsert={(key) => setEditing((current) => (current
                  ? { ...current, body: `${current.body ?? ''}{{${key}}}` }
                  : current))}
              />

              <label className="flex items-center gap-2 text-[11px] font-bold text-slate-600 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editing.active ?? true}
                  onChange={(e) => setEditing({ ...editing, active: e.target.checked })}
                  className="accent-sky-500"
                />
                فعال
              </label>
              {/* Settings are read for the module list only; nothing here needs them. */}
              <input type="hidden" value={settings?.customFields?.length ?? 0} readOnly />
            </div>

            <div className="px-5 py-3.5 border-t border-slate-100 flex justify-end gap-2 bg-slate-50">
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="px-4 py-2 border border-slate-200 rounded-xl text-xs font-bold text-slate-600"
              >
                انصراف
              </button>
              <button
                type="button"
                onClick={save}
                className="px-5 py-2 bg-sky-500 hover:bg-sky-600 text-white rounded-xl text-xs font-bold"
              >
                ذخیره
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ---------------------------- sending behaviour --------------------------- */

/**
 * The three switches that decide *how* messages go out, as opposed to *which*
 * provider carries them.
 *
 * They were read by the server from the start and set by nothing: `dryRun`,
 * the quiet window and the retry limit lived in `settings.messaging`, which no
 * screen ever wrote. A dry-run switch nobody can find is a dry-run switch
 * nobody can use, which is exactly what happened.
 */
function SendingBehaviour({
  settings, onUpdateSettings, onNotice,
}: {
  settings: ERPSettings;
  onUpdateSettings?: (next: ERPSettings) => void;
  onNotice: (t: string) => void;
}) {
  const messaging = settings.messaging ?? {};
  const dryRun = messaging.dryRun === true;
  const quietFrom = messaging.quietHours?.from ?? '';
  const quietTo = messaging.quietHours?.to ?? '';
  const maxAttempts = Number(messaging.maxAttempts) > 0 ? Number(messaging.maxAttempts) : 4;

  const patch = (change: Partial<NonNullable<ERPSettings['messaging']>>, notice: string) => {
    if (!onUpdateSettings) return;
    onUpdateSettings({
      ...settings,
      /*
       * Spread over what is stored, not rebuilt from the three fields this
       * panel knows. Rebuilding drops every other key in `settings.messaging`
       * — `staffSms` among them — so changing the retry limit would have
       * silently switched the staff notifications back to their defaults.
       */
      messaging: {
        ...messaging,
        quietHours: { from: quietFrom || null, to: quietTo || null },
        dryRun,
        maxAttempts,
        ...change,
      },
    });
    onNotice(notice);
  };

  return (
    <div className="border border-slate-150 rounded-2xl p-4 bg-white space-y-3">
      <h3 className="font-bold text-sm text-slate-800">رفتار ارسال</h3>

      {/*
        The switch the whole panel exists for. It is described by what it does
        to a message rather than by its name: "dry run" means nothing to
        somebody deciding whether it is safe to turn a new rule on.
      */}
      <label className={`flex items-start gap-2.5 rounded-xl border p-3 cursor-pointer ${
        dryRun ? 'border-amber-200 bg-amber-50' : 'border-slate-150 bg-slate-50/60'
      }`}>
        <input
          type="checkbox"
          checked={dryRun}
          disabled={!onUpdateSettings}
          onChange={(e) => patch(
            { dryRun: e.target.checked },
            e.target.checked
              ? 'حالت آزمایشی روشن شد؛ هیچ پیامی به مشتری ارسال نمی‌شود.'
              : 'حالت آزمایشی خاموش شد؛ پیام‌ها واقعاً ارسال می‌شوند.',
          )}
          className="accent-amber-500 mt-0.5"
        />
        <span className="text-[11px] leading-6">
          <span className="font-bold text-slate-800">حالت آزمایشی (بدون ارسال واقعی به مشتری)</span>
          <span className="block text-slate-500">
            پیام‌های مشتری مثل همیشه ساخته می‌شوند و در «صندوق خروجی» با برچسب «آزمایشی» و وضعیت
            «ارسال شده» دیده می‌شوند، اما هیچ‌چیز به پنل پیامک، بله یا ایمیل فرستاده نمی‌شود و
            هزینه‌ای هم ندارد. برای امتحان کردن یک قانون خودکار تازه: روشنش کنید، کاری که قانون
            به آن حساس است را انجام دهید، متن ساخته‌شده را در صندوق خروجی ببینید و بعد خاموشش کنید.
          </span>
          {/*
            The one thing this switch does *not* hold back, said where the
            decision is made: a rule that raises a task and notifies a colleague
            will really reach that colleague, which costs a text. The alternative
            — holding those too — means a week of handovers evaporating for
            whoever forgets to switch it off, with the board reading correctly.
          */}
          <span className="block text-slate-500 mt-1">
            <span className="font-bold">اعلان ارجاع کار به همکاران مستثناست</span> و در حالت
            آزمایشی هم واقعاً فرستاده می‌شود (و هزینهٔ پیامکش را دارد) — چون این حالت برای این است
            که به <span className="font-bold">مشتری</span> پیامی نرود، و اعلانی که بی‌صدا بخار شود
            یعنی همکار هیچ‌وقت خبردار نمی‌شود در حالی که تختهٔ کار درست به نظر می‌رسد.
          </span>
          {dryRun && (
            <span className="block mt-1 font-bold text-amber-800">
              الان روشن است — تا خاموش نشود هیچ پیامی به دست مشتری نمی‌رسد (اعلان همکاران می‌رود).
            </span>
          )}
        </span>
      </label>

      {/*
        A quiet **day**, beside the quiet hours and not inside them: an hour
        moves a message by hours and a day moves it past a date, and the two
        compose (Thursday 22:00 under a 21:00–08:00 window lands on Friday 08:00,
        which is a day nobody is written to, so it goes on to Saturday).

        It reads the holiday calendar rather than naming weekdays, which is what
        makes «این جمعه باز هستیم» work without a second place to say it.
      */}
      <label className="flex items-start gap-2.5 text-xs text-slate-700 mb-3">
        <input
          type="checkbox"
          data-quiet-days
          checked={messaging.quietDays === true}
          disabled={!onUpdateSettings}
          onChange={(e) => patch(
            { quietDays: e.target.checked },
            e.target.checked ? 'روزهای سکوت فعال شد.' : 'روزهای سکوت غیرفعال شد.',
          )}
          className="mt-0.5 w-4 h-4 accent-sky-600"
        />
        <span>
          <span className="font-bold">در روزهای تعطیل به مشتری پیام فرستاده نشود</span>
          <span className="block text-[10px] text-slate-500 mt-0.5">
            جمعه‌ها و تعطیلات رسمی، بر اساس همان تقویمی که تاریخ تحویل و سررسید
            وظیفه‌ها با آن شمرده می‌شود — پس اگر جمعه‌ای را باز اعلام کنید، پیام
            همان روز می‌رود. پیام نگه داشته می‌شود تا اولین روز کاری، نه حذف.
            <span className="block mt-0.5">
              اعلان ارجاع کار به همکاران از این قاعده مستثناست و در روز تعطیل هم
              می‌رود؛ ساعت سکوت برای آن هم برقرار است (ساعات سکوت جداگانهٔ همکاران در بخش «اعلان ارجاع کار» تنظیم می‌شود).
            </span>
          </span>
        </span>
      </label>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <div className="space-y-1">
          <label className="text-[11px] font-bold text-slate-600">شروع ساعات سکوت</label>
          <input
            type="time"
            value={quietFrom}
            disabled={!onUpdateSettings}
            onChange={(e) => patch(
              { quietHours: { from: e.target.value || null, to: quietTo || null } },
              'ساعات سکوت ذخیره شد.',
            )}
            dir="ltr"
            className="w-full border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono text-center"
          />
        </div>
        <div className="space-y-1">
          <label className="text-[11px] font-bold text-slate-600">پایان ساعات سکوت</label>
          <input
            type="time"
            value={quietTo}
            disabled={!onUpdateSettings}
            onChange={(e) => patch(
              { quietHours: { from: quietFrom || null, to: e.target.value || null } },
              'ساعات سکوت ذخیره شد.',
            )}
            dir="ltr"
            className="w-full border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono text-center"
          />
        </div>
        <div className="space-y-1">
          <label className="text-[11px] font-bold text-slate-600">حداکثر تلاش برای ارسال</label>
          <input
            type="number"
            min={1}
            max={10}
            value={maxAttempts}
            disabled={!onUpdateSettings}
            onChange={(e) => patch(
              { maxAttempts: Math.min(10, Math.max(1, Number(e.target.value) || 1)) },
              'تعداد تلاش ذخیره شد.',
            )}
            className="w-full border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono text-center"
          />
        </div>
      </div>
      <p className="text-[10px] text-slate-400 leading-5">
        در ساعات سکوت پیام حذف نمی‌شود؛ تا باز شدن پنجره نگه داشته می‌شود و زمان واقعی ارسالش
        در صندوق خروجی نوشته می‌شود. بازه می‌تواند از نیمه‌شب رد شود (مثلاً ۲۲:۰۰ تا ۰۸:۰۰).
        هر دو خانه را خالی بگذارید تا ساعات سکوتی در کار نباشد.
      </p>
    </div>
  );
}

/* --------------------------- staff notifications -------------------------- */

/**
 * Texting a colleague the work that has just been handed to them.
 *
 * Two events and no more: a task assigned to somebody, and a referral raised
 * for them in a project's feed. A sales follow-up is deliberately not one —
 * it is a call that person scheduled themselves and it arrives on their board
 * on the morning it is due — and neither are the category notices, which are
 * worth knowing and are not a request to anybody.
 *
 * The wording is editable because it is what a colleague reads, and because
 * Persian SMS is UCS-2: 70 characters and then 67 per part, which is money.
 * The counter beside each box is the same `smsLength` the outbox uses.
 */
function StaffNotifications({
  settings, onUpdateSettings, onNotice,
}: {
  settings: ERPSettings;
  onUpdateSettings?: (next: ERPSettings) => void;
  onNotice: (t: string) => void;
}) {
  const messaging = settings.messaging ?? {};
  const staff = messaging.staffSms ?? {};
  // Absent is on: a live settings document never sees a default added to the
  // seed, and this was asked for. `settingsPatches` writes the key in once.
  const enabled = staff.enabled !== false;

  const patch = (next: NonNullable<ERPSettings['messaging']>['staffSms'], notice: string) => {
    if (!onUpdateSettings) return;
    onUpdateSettings({ ...settings, messaging: { ...messaging, staffSms: next } });
    onNotice(notice);
  };

  const writeStaffQuiet = (
    next: NonNullable<ERPSettings['messaging']>['staffQuietHours'] | undefined,
    notice: string,
  ) => {
    if (!onUpdateSettings) return;
    const { staffQuietHours: _drop, ...rest } = messaging;
    void _drop;
    onUpdateSettings({ ...settings, messaging: next ? { ...rest, staffQuietHours: next } : rest });
    onNotice(notice);
  };

  const bodyFor = (kind: StaffNotificationKind) => staffTemplateFor(kind, staff);
  const channel = staffChannelChoice(staff);
  const fallback = staffFallsBackToSms(staff);

  return (
    <div className="border border-slate-150 rounded-2xl p-4 bg-white space-y-3">
      <h3 className="font-bold text-sm text-slate-800">اعلان ارجاع کار به همکاران</h3>

      <label className="flex items-start gap-2.5 rounded-xl border border-slate-150 bg-slate-50/60 p-3 cursor-pointer">
        <input
          type="checkbox"
          checked={enabled}
          disabled={!onUpdateSettings}
          onChange={(e) => patch(
            { ...staff, enabled: e.target.checked },
            e.target.checked ? 'اعلان ارجاع کار روشن شد.' : 'اعلان ارجاع کار خاموش شد.',
          )}
          className="accent-sky-500 mt-0.5"
          id="staff-sms-enabled"
        />
        <span className="text-[11px] leading-6">
          <span className="font-bold text-slate-800">اطلاع به همکار در لحظه ارجاع</span>
          <span className="block text-slate-500">
            فقط دو رویداد: وظیفه‌ای که مستقیم به یک همکار ارجاع می‌شود، و ارجاع کاری که در فید
            پروژه با نام بردن او ثبت می‌شود. <b>پیگیری فروش اعلان ندارد</b> — روز سررسیدش خودش
            به ستون «در حال انجام» می‌آید — و اعلان‌های دسته فعالیت هم اعلان جداگانه ندارند.
            هر دو روش به <b>شماره موبایل ثبت‌شده در «مدیریت کاربران»</b> می‌روند؛ کاربر بدون
            شماره، هیچ اعلانی دریافت نمی‌کند. ساعات سکوت و حالت آزمایشی بالا روی این پیام‌ها
            هم اعمال می‌شود.
          </span>
        </span>
      </label>

      {/*
        Which medium carries it.

        One choice for both events rather than one each: how this company
        reaches its own staff is a fact about the company, not about the kind of
        work, and two controls to express one answer is two things to keep in
        step. The hint under each is the trade being made — SMS costs money by
        the character, WhatsApp is paced at three a minute to keep the company's
        own line off WhatsApp's radar — because somebody choosing here cannot
        weigh that from the labels alone.
      */}
      <div className="space-y-1.5">
        <div className="text-[11px] font-bold text-slate-600">روش ارسال اعلان</div>
        <div className="flex flex-wrap gap-2">
          {STAFF_CHANNELS.map((option) => (
            <button
              key={option}
              type="button"
              data-staff-channel={option}
              aria-pressed={channel === option}
              disabled={!onUpdateSettings}
              onClick={() => patch(
                { ...staff, channel: option },
                `اعلان ارجاع کار از این پس با ${STAFF_CHANNEL_LABELS[option]} می‌رود.`,
              )}
              className={`px-3 py-1.5 rounded-lg text-[11px] font-bold border transition ${
                channel === option
                  ? 'bg-sky-500 text-white border-sky-500'
                  : 'bg-white text-slate-600 border-slate-200 hover:border-sky-300'
              }`}
            >
              {STAFF_CHANNEL_LABELS[option]}
            </button>
          ))}
        </div>
        <p className="text-[10px] text-slate-500 leading-5">{STAFF_CHANNEL_HINTS[channel]}</p>
      </div>

      {/*
        Colleagues' own quiet window. Off = the company's window above (the
        rule every installation had); on with both boxes blank = no quiet hours
        for colleagues at all (`quietHoursFor`).
      */}
      <div className="space-y-2 rounded-xl border border-slate-150 bg-slate-50/60 p-3" id="staff-quiet-hours">
        <label className="flex items-center gap-2 text-[11px] font-bold text-slate-700 cursor-pointer">
          <input
            type="checkbox"
            checked={!!messaging.staffQuietHours}
            disabled={!onUpdateSettings}
            onChange={(e) => writeStaffQuiet(
              e.target.checked
                ? { from: messaging.quietHours?.from ?? null, to: messaging.quietHours?.to ?? null }
                : undefined,
              e.target.checked ? 'ساعات سکوت جداگانه برای همکاران فعال شد.' : 'پیام همکاران از ساعات سکوت عمومی پیروی می‌کند.',
            )}
            className="accent-sky-500"
            id="staff-quiet-enabled"
          />
          ساعات سکوت جداگانه برای همکاران
        </label>
        {messaging.staffQuietHours ? (
          <div className="grid grid-cols-2 gap-3">
            {(['from', 'to'] as const).map((edge) => (
              <div key={edge} className="space-y-1">
                <label className="text-[11px] font-bold text-slate-600">
                  {edge === 'from' ? 'شروع سکوت همکاران' : 'پایان سکوت همکاران'}
                </label>
                <input
                  type="time"
                  value={messaging.staffQuietHours?.[edge] ?? ''}
                  disabled={!onUpdateSettings}
                  onChange={(e) => writeStaffQuiet(
                    { ...messaging.staffQuietHours, [edge]: e.target.value || null },
                    'ساعات سکوت همکاران ذخیره شد.',
                  )}
                  dir="ltr"
                  data-staff-quiet={edge}
                  className="w-full border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono text-center bg-white"
                />
              </div>
            ))}
            <p className="col-span-2 text-[10px] text-slate-500 leading-5">
              اعلان‌های ارجاع کار در این بازه نگه داشته می‌شوند و بعد از پایان آن ارسال می‌شوند. هر دو خانه خالی یعنی برای همکاران ساعت سکوتی نیست.
            </p>
          </div>
        ) : (
          <p className="text-[10px] text-slate-500 leading-5">
            خاموش: پیام همکاران همان ساعات سکوت عمومی بالا را رعایت می‌کند.
          </p>
        )}
      </div>

      {/*
        Drawn only under WhatsApp, and that is not the `stuckStateOwner` case:
        there a disowned row is still *counted somewhere* and hiding it would
        leave somebody hunting. Here, under SMS, there is simply no question to
        answer — a fallback from SMS to SMS is not a thing anybody can mean.
      */}
      {channel === 'WHATSAPP' && (
        <label className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50/60 p-3 cursor-pointer">
          <input
            type="checkbox"
            checked={fallback}
            disabled={!onUpdateSettings}
            id="staff-notify-fallback"
            onChange={(e) => patch(
              { ...staff, fallbackToSms: e.target.checked },
              e.target.checked
                ? 'اگر واتس‌اپ در دسترس نباشد، پیامک فرستاده می‌شود.'
                : 'اگر واتس‌اپ در دسترس نباشد، هیچ اعلانی فرستاده نمی‌شود.',
            )}
            className="accent-amber-500 mt-0.5"
          />
          <span className="text-[11px] leading-6">
            <span className="font-bold text-slate-800">اگر واتس‌اپ در دسترس نبود، با پیامک بفرست</span>
            <span className="block text-slate-600">
              وقتی کانال واتس‌اپ خاموش یا تنظیم‌نشده باشد، اعلان بی‌صدا از بین می‌رود و همه فکر
              می‌کنند همکار خبردار شده — که از نبودن این قابلیت بدتر است. اگر این را خاموش کنید،
              در آن حالت <b>هیچ اعلانی ارسال نمی‌شود</b> و دلیلش در صندوق خروجی ثبت می‌شود.
            </span>
          </span>
        </label>
      )}

      {STAFF_NOTIFICATION_KINDS.map((kind) => {
        const body = bodyFor(kind);
        const parts = smsLength(body);
        return (
          <div key={kind} className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <label className="text-[11px] font-bold text-slate-600">
                متن اعلان: {STAFF_NOTIFICATION_LABELS[kind]}
              </label>
              {/*
                The part count is money on SMS and nothing on WhatsApp, so it
                says which it is about rather than reading as a limit on both.
                The wording itself is shared: a staff notification is one
                sentence saying who asked, for what and by when, and that is the
                same sentence on either medium — four templates for two events
                would be four things to keep in step to say one thing.
              */}
              <span className="text-[10px] font-mono text-slate-500">
                {parts.characters} کاراکتر · {parts.parts} بخش پیامک
              </span>
            </div>
            <textarea
              rows={2}
              value={body}
              disabled={!onUpdateSettings}
              id={`staff-sms-template-${kind}`}
              onChange={(e) => patch(
                { ...staff, templates: { ...staff.templates, [kind]: e.target.value } },
                'متن اعلان ذخیره شد.',
              )}
              className="w-full border border-slate-200 rounded-lg px-3 py-2 text-xs text-right leading-6"
            />
          </div>
        );
      })}

      {/*
        The palette and the preview render from one list, so a variable cannot
        exist in one and not the other — the same rule the customer templates
        follow, and for the same reason: a name offered here that nothing fills
        in would reach a colleague as «{dueDate}».
      */}
      <div className="flex flex-wrap gap-1.5">
        {STAFF_VARIABLES.map((v) => (
          <span
            key={v.key}
            title={v.label}
            className="text-[10px] font-mono bg-slate-50 border border-slate-200 rounded-full px-2 py-0.5 text-slate-600"
          >
            {`{${v.key}}`}
          </span>
        ))}
      </div>
      <p className="text-[10px] text-slate-500 leading-5">
        نمونه با مقادیر آزمایشی: {renderTemplate(bodyFor('REFERRAL_RAISED'), STAFF_SAMPLE_VALUES)}
      </p>
    </div>
  );
}

/* -------------------------------- WhatsApp -------------------------------- */

/**
 * How often the panel re-asks, by what it is waiting for.
 *
 * The pairing code is not a fixed string: WhatsApp rotates it every few seconds
 * and the one on the screen stops working, so while a code is up the panel has
 * to follow or somebody scans a code that has already expired and concludes the
 * feature is broken. Nothing changes on its own once the line is linked or
 * unlinked, so the other interval is long — the status endpoint opens no socket,
 * but a panel left open on a second monitor should still not ask every three
 * seconds for ever.
 */
const WHATSAPP_POLL_MS = { waiting: 3_000, settled: 20_000 } as const;

const WHATSAPP_STATE_STYLE: Record<WhatsappState, string> = {
  UNLINKED: 'bg-slate-100 text-slate-500 border-slate-200',
  CONNECTING: 'bg-sky-50 text-sky-700 border-sky-200',
  AWAITING_SCAN: 'bg-amber-50 text-amber-800 border-amber-200',
  CONNECTED: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  DISCONNECTED: 'bg-rose-50 text-rose-700 border-rose-200',
};

/** Whole minutes since an ISO instant, for «قطع شده از ۱۲ دقیقه پیش». */
function minutesSince(iso: string): number | null {
  const then = new Date(iso).getTime();
  if (!Number.isFinite(then)) return null;
  return Math.max(0, Math.floor((Date.now() - then) / 60_000));
}

/**
 * What one messenger channel's panel needs to know about itself.
 *
 * **One panel, two channels**, rather than a second near-copy of a hundred and
 * eighty lines. The two are the same screen in every respect that matters — a
 * state chip, an age, a code to scan, a failure with a kind, three buttons — and
 * a copy is how the two come to disagree about what «قطع شده» looks like, which
 * is a screen somebody then has to learn twice. Everything that genuinely
 * differs is here: the words, the endpoints, the state vocabulary, and the one
 * sentence each channel has to say out loud about what using a personal account
 * this way costs.
 */
interface MessengerPanelSpec {
  /** For the render test, and for nothing else. */
  id: string;
  icon: LucideIcon;
  /** «وضعیت خط» for a phone line, «وضعیت حساب» for an account. */
  heading: string;
  /** What the link button says when nothing is linked yet. */
  linkLabel: string;
  unlinkLabel: string;
  unlinkNotice: string;
  qrAlt: string;
  /** The warning this channel must print, in its own words. */
  warning: string;
  stateLabels: Record<string, string>;
  stateAdvice: Record<string, string>;
  failureLabels: Record<string, string>;
  failureAdvice: Record<string, string>;
  status: () => Promise<MessengerStatus & { success: boolean }>;
  /**
   * `secret` is whatever this channel needs *at the moment of signing in* and
   * never afterwards — Telegram's two-step password, and nothing on WhatsApp.
   */
  link: (secret?: string) => Promise<MessengerStatus & { success: boolean }>;
  unlink: () => Promise<MessengerStatus & { success: boolean }>;
  /**
   * A one-time secret to ask for beside the link button, when the channel has
   * one. Absent draws no box at all — a field that is never needed teaches the
   * reader to skip the row it is in.
   *
   * What is typed here is sent with the link request and **kept by nothing**:
   * the box is cleared as the request goes, no provider row holds it, and it
   * reaches the library for the seconds of one sign-in. That is the whole reason
   * it is here rather than among the fields on the provider card above, which
   * are stored by design.
   */
  linkSecret?: { label: string; hint: string };
}

/**
 * The two statuses as the one shape the panel reads.
 *
 * `account` is the line or the username, whichever the channel reports — the
 * only field whose *name* differs between them, folded here rather than in two
 * components.
 */
interface MessengerStatus {
  state: string;
  linked: boolean;
  qrImage: string | null;
  lastError: string | null;
  since: string;
  relay?: boolean;
  failureKind?: string | null;
  account?: string | null;
  configProblem?: string | null;
}

const WHATSAPP_PANEL: MessengerPanelSpec = {
  id: 'whatsapp',
  icon: Smartphone,
  heading: 'وضعیت خط:',
  linkLabel: 'اتصال دستگاه',
  unlinkLabel: 'قطع اتصال',
  /*
   * The message says both halves, because the second is a change the person did
   * not ask for: unlinking also switches the channel off, since a line with no
   * device cannot send and the staff notification reads that flag rather than
   * the socket. Left on, every handover notice would fail quietly into the
   * outbox.
   */
  unlinkNotice:
    'اتصال واتس‌اپ قطع شد و کانال واتس‌اپ غیرفعال شد؛ اعلان‌ها تا اتصال دوباره با پیامک می‌رود.',
  qrAlt: 'کد اتصال واتس‌اپ',
  warning:
    'این ارسال از «خط خودتان» است و رسمی نیست؛ واتس‌اپ شماره‌هایی را که با آهنگ ماشینی پیام می‌دهند مسدود می‌کند و شماره در خطر، شماره خود شرکت است. به همین دلیل سرعت ارسال ثابت و قابل تغییر نیست: حداکثر ۳ پیام در هر دقیقه، با فاصله‌های نامنظم بین آن‌ها. بقیه پیام‌ها در صف می‌مانند و نوبتی فرستاده می‌شوند؛ برای فهرست‌های بزرگ پیامک را انتخاب کنید.',
  stateLabels: WHATSAPP_STATE_LABELS,
  stateAdvice: WHATSAPP_STATE_ADVICE,
  failureLabels: WHATSAPP_FAILURE_LABELS,
  failureAdvice: WHATSAPP_FAILURE_ADVICE,
  status: async () => {
    const r = await messagingApi.whatsappStatus();
    return { ...r, account: r.linkedNumber };
  },
  link: async () => {
    const r = await messagingApi.whatsappLink();
    return { ...r, account: r.linkedNumber };
  },
  unlink: async () => {
    const r = await messagingApi.whatsappUnlink();
    return { ...r, account: r.linkedNumber };
  },
};

const TELEGRAM_PANEL: MessengerPanelSpec = {
  id: 'telegram',
  icon: Send,
  heading: 'وضعیت حساب:',
  linkLabel: 'اتصال حساب',
  unlinkLabel: 'خروج از حساب',
  unlinkNotice:
    'از حساب تلگرام خارج شد و کانال تلگرام غیرفعال شد؛ اعلان‌ها تا اتصال دوباره با پیامک می‌رود.',
  qrAlt: 'کد ورود تلگرام',
  warning:
    'این ارسال از «حساب خودتان» است و ربات نیست؛ تلگرام حسابی را که با آهنگ ماشینی به افراد غریبه پیام بدهد محدود می‌کند و حساب در خطر، حساب خود شرکت است. سرعت ارسال ثابت و قابل تغییر نیست: حداکثر ۳ پیام در هر دقیقه با فاصله‌های نامنظم. اگر تلگرام محدودیت موقت اعلام کند، پیام‌ها همان‌قدر که خودش گفته صبر می‌کنند و بعد می‌روند — دوباره تلاش نکنید.',
  stateLabels: TELEGRAM_STATE_LABELS,
  stateAdvice: TELEGRAM_STATE_ADVICE,
  failureLabels: TELEGRAM_FAILURE_LABELS,
  failureAdvice: TELEGRAM_FAILURE_ADVICE,
  status: async () => {
    const r = await messagingApi.telegramStatus();
    return { ...r, account: r.linkedAccount };
  },
  link: async (secret?: string) => {
    const r = await messagingApi.telegramLink(secret);
    return { ...r, account: r.linkedAccount };
  },
  linkSecret: {
    label: 'رمز دومرحله‌ای (اگر حساب دارد)',
    hint: 'فقط اگر روی حساب «تأیید دو مرحله‌ای» فعال است. همین یک بار برای ورود استفاده می‌شود و هیچ‌جا ذخیره نمی‌شود؛ اگر حساب چنین رمزی ندارد خالی بگذارید.',
  },
  unlink: async () => {
    const r = await messagingApi.telegramUnlink();
    return { ...r, account: r.linkedAccount };
  },
};

/**
 * Linking the company's own messenger account, and saying where that link
 * stands.
 *
 * This is the whole of either channel's configuration, because there is no
 * credential to type on a screen: the authorisation is a device or a session on
 * the account, granted once by scanning a code with the phone that owns it.
 *
 * Two things it must say out loud, both on the screen rather than only in a
 * commit message. **This is unofficial use of a personal account** — not a
 * Business API and not a bot — and the account at risk is the company's own. And
 * **the pacing is not a setting**: three messages a minute, fixed in code,
 * because the cost of raising it is the account itself and a box on a screen is
 * an invitation to raise it the first afternoon somebody is in a hurry.
 */
function MessengerLinkPanel(
  { spec, onNotice }: { spec: MessengerPanelSpec; onNotice: (t: string) => void },
) {
  const [status, setStatus] = useState<MessengerStatus | null>(null);
  const [busy, setBusy] = useState(false);
  /**
   * A poll that could not be read, said here rather than through `onError`.
   *
   * This asks every few seconds while a code is up, so a failure routed to the
   * screen's notice bar would flash the same banner continuously — and the
   * panel is precisely where somebody can act on it.
   */
  const [unreadable, setUnreadable] = useState<string | null>(null);
  /**
   * The one-time secret, when this channel asks for one.
   *
   * Held in the component and nowhere else, and cleared the moment the request
   * carrying it is sent — including when the request fails, because a second
   * attempt is a second sign-in and the person can see whether the box is empty.
   * Nothing here writes it to storage, and no provider row has a field for it.
   */
  const [secret, setSecret] = useState('');

  const refresh = useCallback(async () => {
    try {
      setStatus(await spec.status());
      setUnreadable(null);
    } catch (err) {
      setUnreadable(err instanceof Error ? err.message : 'وضعیت اتصال خوانده نشد.');
    }
  }, [spec]);

  const waiting = status?.state === WHATSAPP_STATES.CONNECTING
    || status?.state === WHATSAPP_STATES.AWAITING_SCAN;

  useEffect(() => {
    void refresh();
    const id = setInterval(() => { void refresh(); }, waiting
      ? WHATSAPP_POLL_MS.waiting
      : WHATSAPP_POLL_MS.settled);
    return () => clearInterval(id);
  }, [refresh, waiting]);

  const act = async (
    run: () => Promise<MessengerStatus & { success: boolean }>,
    notice: string,
  ) => {
    setBusy(true);
    try {
      setStatus(await run());
      setSecret('');
      setUnreadable(null);
      onNotice(notice);
    } catch (err) {
      setUnreadable(err instanceof Error ? err.message : 'عملیات ممکن نشد.');
    } finally {
      setBusy(false);
    }
  };

  const state = status?.state ?? WHATSAPP_STATES.UNLINKED;
  const style = state in WHATSAPP_STATE_STYLE
    ? WHATSAPP_STATE_STYLE[state as WhatsappState]
    : 'bg-slate-100 text-slate-500 border-slate-200';
  const mins = status ? minutesSince(status.since) : null;
  const Icon = spec.icon;

  return (
    <div
      data-messenger-panel={spec.id}
      className="space-y-3 rounded-xl bg-emerald-50/40 border border-emerald-100 p-3"
    >
      <div className="flex flex-wrap items-center gap-2">
        <Icon size={14} className="text-emerald-700" />
        <span className="text-[11px] font-bold text-slate-700">{spec.heading}</span>
        <span className={`text-[10px] px-2 py-0.5 rounded-full border font-bold ${style}`}>
          {state in spec.stateLabels ? spec.stateLabels[state] : state}
        </span>
        {status?.account && (
          <code className="text-[11px] font-mono text-slate-500" dir="ltr">
            {status.account}
          </code>
        )}
        {/*
          Which machine holds the socket, and never its address. Somebody
          debugging a silent channel has to know whether to look at this server
          or at the relay; the host itself is no business of a browser.
        */}
        {status?.relay && (
          <span className="text-[10px] px-2 py-0.5 rounded-full border font-bold bg-sky-50 text-sky-700 border-sky-200">
            از طریق رله
          </span>
        )}
        {mins !== null && mins > 0 && (
          <span className="text-[10px] text-slate-400">
            از {mins.toLocaleString('fa-IR')} دقیقه پیش
          </span>
        )}
      </div>

      <p className="text-[11px] text-slate-600 leading-6">
        {state in spec.stateAdvice ? spec.stateAdvice[state] : ''}
      </p>

      {/*
        Not configured at all is **not** a failed connection, and is drawn apart
        from one: «TELEGRAM_API_ID تنظیم نشده» in a red box beside «قطع شده»
        would send somebody to check a network that is fine and to re-scan a code
        that will never appear. Nothing was tried; a variable is missing.
      */}
      {status?.configProblem && (
        <p
          data-messenger-config-problem
          className="text-[11px] text-slate-700 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-2 leading-6"
          dir="ltr"
        >
          {status.configProblem}
        </p>
      )}

      {/*
        The code, drawn by the server as a data URI. It is shown only while one
        is genuinely waiting — a stale square on the screen after the phone has
        scanned it is an invitation to scan it again.
      */}
      {status?.qrImage && (
        <div className="flex flex-col items-center gap-1.5 py-1">
          <img
            src={status.qrImage}
            alt={spec.qrAlt}
            width={200}
            height={200}
            className="rounded-lg border border-emerald-200 bg-white p-1.5"
          />
          <p className="text-[10px] text-slate-400 flex items-center gap-1">
            <QrCode size={11} />
            کد هر چند ثانیه عوض می‌شود؛ همین تصویر خودش تازه می‌شود.
          </p>
        </div>
      )}

      {/*
        A failure says which half it belongs to before it says what it said.
        The same «قطع شده» used to cover a filtered route, a device removed from
        the account and a half-written relay configuration, and those three are
        fixed by three different people in three different places — so the kind
        and its advice are in Persian above, and the provider's own text stays
        below in LTR because it is what gets pasted into a search or a ticket.
      */}
      {status?.lastError && state !== WHATSAPP_STATES.CONNECTED && (
        <div className="space-y-1 bg-rose-50 border border-rose-100 rounded-lg px-2 py-1.5">
          {status.failureKind && status.failureKind in spec.failureLabels && (
            <>
              <p className="text-[11px] font-bold text-rose-800">
                {spec.failureLabels[status.failureKind]}
              </p>
              <p className="text-[10px] text-rose-700 leading-5">
                {spec.id === 'whatsapp' && status.relay && status.failureKind === 'NETWORK'
                  ? 'دسترسی سامانه به رله و اتصال خروجی رله به واتس‌اپ را بررسی کنید.'
                  : spec.failureAdvice[status.failureKind]}
              </p>
            </>
          )}
          <p className="text-[10px] text-rose-700 font-mono" dir="ltr">{status.lastError}</p>
        </div>
      )}

      {unreadable && (
        <p className="text-[10px] text-amber-800 bg-amber-50 border border-amber-100 rounded-lg px-2 py-1.5">
          {unreadable}
        </p>
      )}

      {/*
        The secret this channel needs *while signing in*, drawn only for a
        channel that has one and kept by nothing — see `linkSecret`. It sits
        above the button rather than on the provider card, because that card's
        fields are stored by design and this one must not be.
      */}
      {spec.linkSecret && !status?.linked && (
        <div className="space-y-1">
          <label className="text-[11px] font-bold text-slate-600">
            {spec.linkSecret.label}
          </label>
          <input
            type="password"
            data-messenger-link-secret
            autoComplete="off"
            value={secret}
            onChange={(e) => setSecret(e.target.value)}
            className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg text-[11px] bg-white"
            dir="ltr"
          />
          <p className="text-[10px] text-slate-400 leading-5">{spec.linkSecret.hint}</p>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={busy || waiting}
          onClick={() => void act(() => spec.link(secret || undefined), 'درخواست اتصال ارسال شد.')}
          className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-[11px] font-bold disabled:opacity-50 flex items-center gap-1.5"
        >
          {busy ? <Loader2 size={12} className="animate-spin" /> : <Icon size={12} />}
          {status?.linked ? 'اتصال مجدد' : spec.linkLabel}
        </button>
        {status?.linked && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void act(spec.unlink, spec.unlinkNotice)}
            className="px-3 py-1.5 border border-rose-200 bg-white rounded-lg text-[11px] font-bold text-rose-700 hover:bg-rose-50 disabled:opacity-50 flex items-center gap-1.5"
          >
            <Unlink size={12} />
            {spec.unlinkLabel}
          </button>
        )}
        <button
          type="button"
          onClick={() => void refresh()}
          className="px-3 py-1.5 border border-slate-200 bg-white rounded-lg text-[11px] font-bold text-slate-600 hover:bg-slate-50 flex items-center gap-1.5"
        >
          <RotateCcw size={12} />
          بازخوانی وضعیت
        </button>
      </div>

      <p className="text-[11px] text-amber-900 bg-amber-50 border border-amber-100 rounded-lg px-2.5 py-2 leading-6">
        {spec.warning}
      </p>
    </div>
  );
}

/* -------------------------------- providers ------------------------------- */

function Providers({
  onError, onNotice,
}: { onError: (e: unknown, f: string) => void; onNotice: (t: string) => void }) {
  const [rows, setRows] = useState<ProviderSummary[]>([]);
  const [drafts, setDrafts] = useState<Record<string, Record<string, unknown>>>({});
  const [testTo, setTestTo] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  /** Bale's recent chats, once somebody has asked for them. */
  const [chats, setChats] = useState<BaleChatRow[] | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setRows(await messagingApi.providers());
    } catch (err) {
      onError(err, 'خواندن تنظیمات درگاه‌ها با خطا مواجه شد.');
    } finally {
      setLoading(false);
    }
  }, [onError]);

  useEffect(() => { void load(); }, [load]);

  const save = async (row: ProviderSummary, active: boolean) => {
    setBusy(row.channel);
    try {
      setRows(await messagingApi.saveProvider(row.channel, {
        active,
        config: drafts[row.channel] ?? {},
      }));
      setDrafts((d) => ({ ...d, [row.channel]: {} }));
      onNotice('تنظیمات ذخیره شد.');
    } catch (err) {
      onError(err, 'ذخیره تنظیمات ممکن نشد.');
    } finally {
      setBusy(null);
    }
  };

  /**
   * Asks Bale who has written to the bot lately.
   *
   * The numeric chat id is the only thing Bale will send to, and it exists
   * nowhere a person can look it up: not on the customer's phone, not in this
   * database, not derivable from their number. This is the one place it can be
   * read, so the setup is «ask the customer to message the bot, then press
   * this».
   */
  const loadChats = async (row: ProviderSummary) => {
    setBusy(row.channel);
    try {
      const result = await messagingApi.providerChats(row.channel);
      if (!result.ok) {
        onError(new ApiError(result.error ?? 'خواندن گفتگوهای بله ممکن نشد.', 400), '');
        return;
      }
      setChats(result.chats);
      if (result.chats.length === 0) {
        onNotice('هیچ گفتگوی تازه‌ای پیدا نشد. از مخاطب بخواهید یک پیام به ربات بفرستد و دوباره امتحان کنید.');
      }
    } catch (err) {
      onError(err, 'خواندن گفتگوهای بله ممکن نشد.');
    } finally {
      setBusy(null);
    }
  };

  const test = async (row: ProviderSummary) => {
    const to = (testTo[row.channel] ?? '').trim();
    if (!to) {
      onError(new ApiError('گیرنده پیام آزمایشی را وارد کنید.', 400), '');
      return;
    }
    setBusy(row.channel);
    try {
      const result = await messagingApi.testProvider(row.channel, to);
      if (result.ok) onNotice('پیام آزمایشی ارسال شد.');
      else onError(new ApiError(result.error ?? 'ارسال آزمایشی ناموفق بود.', 400), '');
      await load();
    } catch (err) {
      onError(err, 'ارسال آزمایشی ممکن نشد.');
    } finally {
      setBusy(null);
    }
  };

  if (loading) {
    return (
      <div className="py-12 text-center text-slate-400">
        <Loader2 size={20} className="animate-spin inline-block" />
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {rows.map((row) => {
        const draft = drafts[row.channel] ?? {};
        const setField = (key: string, value: unknown) =>
          setDrafts((d) => ({ ...d, [row.channel]: { ...(d[row.channel] ?? {}), [key]: value } }));
        // What is stored, with what has been typed but not saved laid over it.
        const effective = { ...row.config, ...draft };

        return (
          <div key={row.channel} className="border border-slate-150 rounded-2xl p-4 bg-white space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <h3 className="font-bold text-sm text-slate-800">{CHANNEL_LABELS[row.channel]}</h3>
                <span className={`text-[10px] px-2 py-0.5 rounded-full border font-bold ${
                  row.active
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : 'bg-slate-100 text-slate-500 border-slate-200'
                }`}>
                  {row.active ? 'فعال' : 'غیرفعال'}
                </span>
              </div>
              <label className="flex items-center gap-2 text-[11px] font-bold text-slate-600 cursor-pointer">
                <input
                  type="checkbox"
                  checked={row.active}
                  onChange={(e) => void save(row, e.target.checked)}
                  className="accent-emerald-500"
                />
                فعال باشد
              </label>
            </div>

            {/*
              Which panel carries our text messages. The channel stays «پیامک»
              whichever it is — the templates, the outbox history and the
              customer's own number are all about the medium, not the company
              behind it — so this is a field of the SMS configuration and not a
              fourth channel.
            */}
            {row.channel === CHANNELS.SMS && (
              <div className="space-y-1">
                <label className="text-[11px] font-bold text-slate-600">سرویس‌دهنده پیامک</label>
                <select
                  value={smsProviderOf(effective)}
                  onChange={(e) => setField('provider', e.target.value)}
                  className="w-full border border-slate-200 rounded-lg px-3 py-2 text-xs font-bold bg-white"
                >
                  {ALL_SMS_PROVIDERS.map((id) => (
                    <option key={id} value={id}>{SMS_PROVIDER_SPECS[id].label}</option>
                  ))}
                </select>
                <p className="text-[10px] text-slate-400">
                  با تغییر سرویس‌دهنده، اطلاعات سرویس قبلی پاک نمی‌شود؛ اگر برگردید دوباره در دسترس است.
                </p>
              </div>
            )}

            {/*
              Which door into Bale. The bot writes only to people who started
              it, by a chat id; Safir writes to a mobile number. Kept as a field
              of the one channel so templates and history stay «بله» either way.
            */}
            {row.channel === CHANNELS.BALE && (
              <div className="space-y-1">
                <label className="text-[11px] font-bold text-slate-600">روش ارسال در بله</label>
                <select
                  value={baleModeOf(effective)}
                  onChange={(e) => setField('mode', e.target.value)}
                  data-bale-mode
                  className="w-full border border-slate-200 rounded-lg px-3 py-2 text-xs font-bold bg-white"
                >
                  {Object.values(BALE_MODES).map((id) => (
                    <option key={id} value={id}>{BALE_MODE_LABELS[id]}</option>
                  ))}
                </select>
                <p className="text-[10px] text-slate-400">
                  با تغییر روش، اطلاعات روش قبلی پاک نمی‌شود؛ اگر برگردید دوباره در دسترس است.
                </p>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {fieldsFor(row.channel, effective).map((field) => (
                <div key={field.key} className="space-y-1">
                  {field.type === 'checkbox' ? (
                    <label className="flex items-start gap-2 text-[11px] font-bold text-slate-600 cursor-pointer pt-5">
                      <input
                        type="checkbox"
                        checked={!!(draft[field.key] ?? row.config[field.key] ?? false)}
                        onChange={(e) => setField(field.key, e.target.checked)}
                        className="accent-sky-500 mt-0.5"
                      />
                      {field.label}
                    </label>
                  ) : (
                    <>
                      <label className="text-[11px] font-bold text-slate-600">{field.label}</label>
                      <input
                        type={field.type ?? 'text'}
                        value={String(draft[field.key] ?? row.config[field.key] ?? '')}
                        onChange={(e) => setField(
                          field.key,
                          field.type === 'number' ? Number(e.target.value) || null : e.target.value,
                        )}
                        dir="ltr"
                        className="w-full border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono text-left"
                      />
                    </>
                  )}
                  {field.hint && <p className="text-[10px] text-slate-400">{field.hint}</p>}
                </div>
              ))}

              {/*
                A secret is never sent back from the server, so the box starts
                empty and an empty box means "leave it as it is" — the same rule
                a password field follows, for the same reason.
              */}
              {secretsFor(row.channel, effective, row.secrets).map((key) => (
                <div key={key} className="space-y-1">
                  <label className="text-[11px] font-bold text-slate-600">
                    {labelFor(row.channel, effective, key)}
                  </label>
                  <input
                    type="password"
                    value={String(draft[key] ?? '')}
                    onChange={(e) => setField(key, e.target.value)}
                    placeholder={row.secrets[key] ? `ثبت شده: ${row.secrets[key]}` : 'ثبت نشده'}
                    dir="ltr"
                    className="w-full border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono text-left"
                  />
                  <p className="text-[10px] text-slate-400">
                    خالی بگذارید تا مقدار فعلی حفظ شود.
                  </p>
                </div>
              ))}
            </div>

            {/*
              Bale addresses a person by a number, and the number is invisible
              to everyone involved until the bot has been written to. Saying so
              here — beside the credentials, where somebody is already setting
              this up — is the difference between a field people fill in and one
              they guess a phone number into.
            */}
            {/*
              Where the API key comes from, and the one thing about Kavenegar
              that is not obvious: the sender line is optional. Left blank the
              account's default line is used, which is what a company with one
              line wants — and a line typed in that the account may not send
              from is refused with code 412, which reads as the key being wrong.
            */}
            {row.channel === CHANNELS.SMS
              && smsProviderOf(effective) === SMS_PROVIDERS.KAVENEGAR && (
              <div className="rounded-xl bg-sky-50/60 border border-sky-100 p-3">
                <p className="text-[11px] text-sky-900 leading-6">
                  کلید API را از پنل کاوه‌نگار، بخش «تنظیمات ← حساب کاربری» بردارید.
                  برای ارسال می‌توانید شماره خط فرستنده را خالی بگذارید تا خط پیش‌فرض حساب استفاده شود.
                  برای دریافت پیامک در «صندوق دریافتی»، شماره خط دارای قابلیت دریافت را در همین فیلد ثبت کنید.
                  اگر حساب شما محدودیت IP دارد، آدرس IP این سرور را در پنل کاوه‌نگار مجاز کنید.
                </p>
              </div>
            )}

            {row.channel === CHANNELS.WHATSAPP && (
              <MessengerLinkPanel spec={WHATSAPP_PANEL} onNotice={onNotice} />
            )}

            {row.channel === CHANNELS.TELEGRAM && (
              <MessengerLinkPanel spec={TELEGRAM_PANEL} onNotice={onNotice} />
            )}

            {row.channel === CHANNELS.BALE && baleModeOf(effective) === BALE_MODES.SAFIR && (
              <div className="rounded-xl bg-sky-50/60 border border-sky-100 p-3">
                <p className="text-[11px] text-sky-900 leading-6">
                  سفیر با <strong>شماره موبایل</strong> مشتری پیام می‌فرستد و لازم نیست مشتری قبلاً به ربات پیام داده باشد؛
                  شناسه گفتگوی بله در پرونده مشتری در این روش خوانده نمی‌شود.
                  هر پیام طبق تعرفه سفیر از اعتبار حساب کسر می‌شود، و گیرنده باید در بله حساب داشته باشد.
                </p>
              </div>
            )}

            {row.channel === CHANNELS.BALE && baleModeOf(effective) === BALE_MODES.BOT && (
              <div className="space-y-2 rounded-xl bg-amber-50/60 border border-amber-100 p-3">
                <p className="text-[11px] text-amber-800 leading-6">
                  بله فقط با «شناسه عددی گفتگو» پیام می‌فرستد، نه با شماره موبایل.
                  مخاطب باید یک بار به ربات شرکت پیام بدهد تا این شناسه ساخته شود؛
                  سپس آن را از فهرست زیر بردارید و در پرونده مشتری ثبت کنید.
                </p>
                <button
                  type="button"
                  disabled={busy === row.channel}
                  onClick={() => void loadChats(row)}
                  className="px-3 py-1.5 border border-amber-200 bg-white rounded-lg text-[11px] font-bold text-amber-800 hover:bg-amber-50 disabled:opacity-50 flex items-center gap-1.5"
                >
                  {busy === row.channel ? <Loader2 size={12} className="animate-spin" /> : <Users size={12} />}
                  گفتگوهای اخیر ربات
                </button>

                {chats !== null && (
                  chats.length === 0 ? (
                    <p className="text-[10px] text-amber-700">
                      گفتگویی پیدا نشد. از مخاطب بخواهید یک پیام به ربات بفرستد و دوباره امتحان کنید.
                    </p>
                  ) : (
                    <ul className="space-y-1">
                      {chats.map((chat) => (
                        <li
                          key={chat.id}
                          className="flex items-center justify-between gap-2 bg-white border border-amber-100 rounded-lg px-2.5 py-1.5"
                        >
                          <span className="text-[11px] font-bold text-slate-700 truncate">{chat.name}</span>
                          <span className="flex items-center gap-1.5">
                            <code className="text-[11px] font-mono text-slate-500" dir="ltr">{chat.id}</code>
                            <button
                              type="button"
                              title="کپی شناسه"
                              onClick={() => {
                                void navigator.clipboard?.writeText(chat.id);
                                setTestTo((t) => ({ ...t, [row.channel]: chat.id }));
                                onNotice('شناسه گفتگو کپی شد.');
                              }}
                              className="p-1 rounded text-slate-400 hover:text-sky-600 hover:bg-sky-50"
                            >
                              <Copy size={12} />
                            </button>
                          </span>
                        </li>
                      ))}
                    </ul>
                  )
                )}
              </div>
            )}

            <div className="flex flex-wrap items-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                disabled={busy === row.channel}
                onClick={() => void save(row, row.active)}
                className="px-4 py-2 bg-sky-500 hover:bg-sky-600 text-white rounded-xl text-xs font-bold disabled:opacity-50"
              >
                ذخیره تنظیمات
              </button>

              <div className="flex-1 min-w-[180px] space-y-1">
                <label className="text-[10px] font-bold text-slate-500">گیرنده پیام آزمایشی</label>
                <input
                  type="text"
                  value={testTo[row.channel] ?? ''}
                  onChange={(e) => setTestTo((t) => ({ ...t, [row.channel]: e.target.value }))}
                  placeholder={
                    row.channel === CHANNELS.EMAIL ? 'name@example.com'
                      : row.channel === CHANNELS.BALE && baleModeOf(effective) === BALE_MODES.BOT
                        ? 'شناسه عددی گفتگو'
                        : '09121234567'
                  }
                  dir="ltr"
                  className="w-full border border-slate-200 rounded-lg px-3 py-1.5 text-xs font-mono text-left"
                />
              </div>
              <button
                type="button"
                disabled={busy === row.channel}
                onClick={() => void test(row)}
                className="px-4 py-2 border border-slate-200 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-50 flex items-center gap-1.5"
              >
                <Send size={13} />
                ارسال آزمایشی
              </button>
            </div>

            {row.lastTestAt && (
              <p className={`text-[10px] rounded-lg px-2 py-1.5 ${
                row.lastTestOk
                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-100'
                  : 'bg-rose-50 text-rose-700 border border-rose-100'
              }`}>
                {row.lastTestOk
                  ? 'آخرین ارسال آزمایشی موفق بود.'
                  : `آخرین ارسال آزمایشی ناموفق: ${row.lastTestError ?? ''}`}
              </p>
            )}
          </div>
        );
      })}
    </div>
  );
}
