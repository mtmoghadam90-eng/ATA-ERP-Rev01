import React, { useCallback, useEffect, useState } from 'react';

import { 
  Settings, 
  Building, 
  Save, 
  RefreshCw,
  Sliders,
  AlertTriangle,
  CheckCircle2,
  FileCheck,
  Lock,
  Plus,
  Trash2,
  Edit2,
  Check,
  XCircle,
  TrendingUp,
  CheckSquare,
  ArrowUp,
  ArrowDown,
  Menu,
  UserCog,
  Bell,
  History,
  GripVertical,
  Copy,
  ShieldAlert,
  Award,
  X,
  Bot,
  Plug,
  AlarmClock,
  CalendarDays,
  Globe,
  Sparkles
} from 'lucide-react';
import { ERPSettings, CustomField, User, Project, AuditLog, WorkflowRule } from '../types';
import { SIDEBAR_APP_MODULES, DEFAULT_MODULE_ORDER } from '../appModules';
import { MODULE_ICONS } from './moduleIcons';
import AssistantSettingsPanel from './AssistantSettingsPanel';
import ApiTokensPanel from './ApiTokensPanel';
import WebRfqPanel from './WebRfqPanel';
import { WEB_RFQ_SOURCES } from '../utils/webRfq';
import { MessageTemplateRow, messagingApi } from '../api/messaging';
import { ALL_CHANNELS, CHANNEL_LABELS, Channel, isChannel } from '../utils/messaging';
import { formatERPNumber } from '../numUtils';
import { ApiError, api } from '../api/client';
import { assistantApi } from '../api/assistant';
import { auditLogsApi } from '../api/auditLogs';
import { useAuditLogList } from '../api/useAuditLogList';
import { useUserDirectory } from '../api/useUserDirectory';
import { useEntitySearch } from '../api/useEntitySearch';
import type { ProjectRow } from '../api/projects';
import RatesView from './RatesView';
import { decompressLZW } from '../utils/compress';
import {
  DEADLINE_DELIVERY_LABELS, SCHEDULE_SUBJECTS, deadlineDelivery, describeSchedule,
  scheduleRepeats, supportsDeadlineMessenger, type DeadlineDelivery,
} from '../utils/workflowSchedule';
import { STAFF_CHANNELS, STAFF_CHANNEL_LABELS, isStaffChannel, staffChannelChoice } from '../utils/staffNotifications';
import StuckThresholdsPanel from './StuckThresholdsPanel';
import { escalationIsConfigured } from '../utils/workflowEscalation';
import { cloneWorkflowRule } from '../utils/workflowRules';
import { ConditionValueField } from './ConditionValueField';
import {
  NOTIFICATION_RECIPIENTS, RESPONSIBLE_MODULES, SCHEDULE_MODEL_FIELDS, WORKFLOW_ACTION_TYPES, WORKFLOW_OPERATORS,
  emptyInCondition,
  MESSAGE_ONCE_SCOPES, WORKFLOW_ASSIGNEE_TOKENS, WORKFLOW_TRIGGERS,
  actionLabel, conditionFieldLabel, isMessageOnceScope, operatorLabel,
  defaultConditionField, staleConditionField, triggerFields, triggerGroups, triggerLabel,
  templateVariablesFor, unresolvableTemplateTokens,
} from '../utils/workflowTriggers';
import ConfirmModal from './ConfirmModal';
import { uploadFile } from '../imageUtils';
import { REQUIRED_FIELDS_METADATA, DEFAULT_REQUIRED_FIELDS } from '../utils/requiredFields';
import { projectGapCatalogue, projectGapFields } from '../utils/projectDataGaps';
import CustomerValueSettingsPanel from './CustomerValueSettingsPanel';
import HolidayCalendarTab from './HolidayCalendarTab';
import CategoryMergePanel from './CategoryMergePanel';
import { FINANCIAL_FOLLOW_UP_KIND, TASK_KINDS, TASK_KIND_LABELS, type TaskKind } from '../utils/salesFollowUp';
import { TemplatePreview, TemplateVariablePalette } from './MessageTemplateHelp';
import { hasModulePermission } from '../utils/permissions';

interface SettingsViewProps {
  /**
   * A tab this screen was opened on, from another screen — see `tabJump` in
   * `App.tsx`. Applied once and then cleared by the caller, exactly as the
   * project jump is.
   */
  initialTab?: string;
  onInitialTabApplied?: () => void;
  settings: ERPSettings;
  updateSettings: (newSettings: ERPSettings) => void;
  /**
   * Takes a settings change an endpoint has already written, without posting
   * the document back — see the store's own note. The category merge rewrites
   * the dropdown list inside its transaction.
   */
  applyServerSettings: (patch: Partial<ERPSettings>) => void;
  userRole?: 'admin' | 'user';
  changeRole?: (role: 'admin' | 'user') => void;
  currentUser?: User | null;
  // The audit log, the colleague list and the exchange rates are read from the
  // API by this screen and the panels inside it, not handed down.
}

export default function SettingsView({
  initialTab, onInitialTabApplied,
  settings,
  updateSettings,
  applyServerSettings,
  userRole = 'admin',
  changeRole,
  currentUser = null,
}: SettingsViewProps) {
  // The colleague directory, for the "responsible person" pickers.
  const { users } = useUserDirectory();

  /* Projects, for the "notify me about these" picker. A page of them rather
     than all of them, searchable, since this is a chooser and not a report. */
  const projectPicker = useEntitySearch<ProjectRow>({
    path: '/api/projects', limit: 50,
    params: { withSummary: 'false' },
    getLabel: (row) => row.name,
  });
  const projects = projectPicker.matches as unknown as Project[];
  const template = settings?.proformaTemplates?.[0] || {
    name: 'قالب پیش‌فرض رسمی',
    companyName: 'ابزار تامین ارشیا (سهامی خاص)',
    registrationNumber: '۱۰۴۸۲۷',
    nationalCode: '۱۰۲۶۰۴۸۲۷۳۱',
    economicCode: '۴۱۱۴۸۳۹۲۷۴۸۲',
    phone: '02188899000',
    email: 'sales@abzartamin.com',
    website: 'www.abzartamin.com',
    address: 'تهران، خیابان ولیعصر، برج سپهر، طبقه ۸، واحد ۸۰۴',
    titleColor: '#0ea5e9',
    headerText: 'مفتخریم پیشنهاد قیمت تجهیزات ابزار دقیق مورد نیاز آن مجموعه محترم را به شرح زیر تقدیم داریم.',
    termsAndConditions: '۱. مدت اعتبار این پیشنهاد ۱۰ روز کاری از تاریخ صدور می‌باشد.\n۲. زمان تحویل کالاهای موجود در انبار، ۲ روز کاری و کالاهای سفارشی ۶ هفته پس از دریافت پیش‌پرداخت می‌باشد.\n۳. گارانتی کلیه تجهیزات به مدت ۱۲ ماه شمسی و خدمات پس از فروش به مدت ۵ سال ارائه می‌گردد.',
    footerText: 'از حسن توجه و اعتماد شما به شرکت ابزار تامین ارشیا صمیمانه سپاسگزاریم.',
    signatureLabel1: 'کارشناس فروش - محمد توکل مقدم',
    signatureLabel2: 'مدیرعامل - علیرضا ارشیا',
    showLogo: true,
    showTerms: true,
    showSignatures: true,
    showTotals: true
  };
  
  // Tab control
  const [activeTab, setActiveTab] = useState<'general' | 'customFields' | 'activityCategories' | 'dropdowns' | 'sidebarOrder' | 'adminNotifications' | 'deliveryChecklist' | 'auditLog' | 'workflows' | 'rates' | 'requiredFields' | 'customerValue' | 'assistant' | 'apiTokens' | 'holidays' | 'stuckWork' | 'webRfq'>('general');

  /*
   * Opened on a particular tab when another screen asked for it.
   *
   * «مشاهده و ویرایش نرخ ارزها» on the front page opened this screen on
   * «عمومی», leaving the reader to find the tab themselves. Applied once and
   * cleared by the caller — see `tabJump` in `App.tsx`.
   */
  useEffect(() => {
    if (!initialTab) return;
    setActiveTab(initialTab as typeof activeTab);
    onInitialTabApplied?.();
  }, [initialTab, onInitialTabApplied]);

  // Mandatory / optional fields state
  const [localRequiredFields, setLocalRequiredFields] = useState<Record<string, Record<string, boolean>>>(() => {
    return settings.requiredFields || DEFAULT_REQUIRED_FIELDS;
  });

  React.useEffect(() => {
    if (settings.requiredFields) {
      setLocalRequiredFields(settings.requiredFields);
    }
  }, [settings.requiredFields]);

  // Workflow builder states
  const [editingRule, setEditingRule] = useState<WorkflowRule | null>(null);

  /*
   * The assistant that fills this form in.
   *
   * It drafts; it never saves. The rule lands in the editor below and the
   * ordinary «ذخیره قانون ورک‌فلو» button is still the only thing that writes —
   * which is stricter than the assistant's propose-and-confirm path, not looser:
   * a workflow rule is configuration that fires for ever, and the form explains
   * it far better than a summary beside a confirm button could.
   */
  const [draftWish, setDraftWish] = useState('');
  const [draftBusy, setDraftBusy] = useState(false);
  const [draftError, setDraftError] = useState<string | null>(null);
  const [draftSummary, setDraftSummary] = useState('');
  const [draftWarnings, setDraftWarnings] = useState<string[]>([]);
  const [isRuleFormOpen, setIsRuleFormOpen] = useState(false);

  /*
   * The message templates, read once so a rule can pick one.
   *
   * A rule used to carry its own wording, which meant the same message was
   * editable in two places and the two drifted. The templates are authored in
   * the messaging module; this screen only refers to them.
   *
   * Loaded on mount with no dependencies, deliberately: this component
   * re-renders on every settings change, and an effect that depends on
   * anything rebuilt per render is how the provider screen came to refetch in
   * a loop.
   */
  const [messageTemplates, setMessageTemplates] = useState<MessageTemplateRow[]>([]);

  useEffect(() => {
    let cancelled = false;
    messagingApi.templates()
      .then((rows) => { if (!cancelled) setMessageTemplates(rows); })
      // A user without either permission simply gets no list; the rule editor
      // says where templates come from, which is the useful thing to show.
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, []);

  /**
   * Turns a rule's own leftover text into a real template and points the rule
   * at it.
   *
   * The one gesture that ends the split for a rule written before templates
   * were pickable, without anybody having to retype the wording into the
   * messaging module and then find this rule again.
   */
  const convertActionTextToTemplate = async (actIdx: number) => {
    if (!editingRule) return;
    const action = editingRule.actions[actIdx];
    const text = action?.messageConfig?.bodyTemplate?.trim();
    if (!text) return;

    try {
      const created = await messagingApi.createTemplate({
        name: `${editingRule.name} — متن قانون`,
        channel: action.messageConfig?.channel ?? 'SMS',
        subject: action.messageConfig?.subjectTemplate ?? null,
        body: text,
        active: true,
      });
      setMessageTemplates((rows) => [...rows, created]);

      const updatedActs = [...editingRule.actions];
      updatedActs[actIdx] = {
        ...updatedActs[actIdx],
        messageConfig: {
          ...updatedActs[actIdx].messageConfig,
          templateId: created.id,
          bodyTemplate: undefined,
          subjectTemplate: undefined,
        },
      };
      setEditingRule({ ...editingRule, actions: updatedActs });
    } catch (err) {
      alert(err instanceof ApiError ? err.message : 'ساخت قالب از متن این قانون ممکن نشد.');
    }
  };

  /**
   * A new template, written from here and saved into the messaging module.
   *
   * Asked for so a rule can be finished without leaving the settings screen,
   * finding the messaging module and coming back. The important half is that
   * it is **not** a second kind of template: it posts to the same
   * `messagingApi.createTemplate` the messaging screen posts to and gets back
   * the same `MessageTemplate` row, so the two lists are synced by
   * construction rather than by anything remembering to copy. A rule still
   * carries only the `templateId`; the wording lives in one place and editing
   * it there reaches every rule that uses it.
   *
   * Held per action index, because the rule editor draws one of these blocks
   * per action and two drafts sharing one state would type into each other.
   */
  const [templateDraft, setTemplateDraft] = useState<
    { actIdx: number; name: string; subject: string; body: string } | null>(null);
  const [savingTemplate, setSavingTemplate] = useState(false);

  /*
    Writing a template needs the messaging module's own write permission — the
    GET accepts `settings` as well, which is why the list is readable here at
    all, but the POST does not. Drawing the button for somebody who would get a
    403 is worse than not drawing it, so the form is replaced by the sentence
    saying where to ask.
  */
  const canWriteTemplates = hasModulePermission(currentUser, 'messaging');

  const saveTemplateDraft = async () => {
    if (!editingRule || !templateDraft) return;
    const { actIdx } = templateDraft;
    const name = templateDraft.name.trim();
    const body = templateDraft.body.trim();
    if (!name || !body) {
      alert('نام قالب و متن پیام هر دو لازم‌اند.');
      return;
    }
    const action = editingRule.actions[actIdx];
    const channel = action?.messageConfig?.channel ?? 'SMS';

    setSavingTemplate(true);
    try {
      const created = await messagingApi.createTemplate({
        name,
        channel,
        // A subject belongs to an email and is left null for the other two, so
        // a template written for SMS does not carry a field nothing reads.
        subject: channel === 'EMAIL' ? (templateDraft.subject.trim() || null) : null,
        body,
        active: true,
      });
      setMessageTemplates((rows) => [...rows, created]);

      const updatedActs = [...editingRule.actions];
      updatedActs[actIdx] = {
        ...updatedActs[actIdx],
        messageConfig: {
          ...updatedActs[actIdx].messageConfig,
          templateId: created.id,
          bodyTemplate: undefined,
          subjectTemplate: undefined,
        },
      };
      setEditingRule({ ...editingRule, actions: updatedActs });
      setTemplateDraft(null);
    } catch (err) {
      alert(err instanceof ApiError ? err.message : 'ذخیره‌ی قالب جدید ممکن نشد.');
    } finally {
      setSavingTemplate(false);
    }
  };

  // Audit log filters
  /* The audit log is paged and filtered by the server. This panel used to
     receive the whole log and filter it here, which is the same problem as the
     grids but on the one collection that only ever grows. */
  const auditList = useAuditLogList();
  const logSearch = auditList.search;
  const setLogSearch = auditList.setSearch;
  const logModuleFilter = auditList.filters.module;
  const setLogModuleFilter = (v: string) => auditList.setFilter('module', v);
  const logActionFilter = auditList.filters.action;
  const setLogActionFilter = (v: string) => auditList.setFilter('action', v);

  // Purging the audit log — system administrator only.
  const [purgeMode, setPurgeMode] = useState<'all' | 'filtered' | null>(null);
  const isSystemAdmin = !!currentUser?.isSystemAdmin;

  // Already filtered by the query; the rows that arrive are the answer.
  const filteredAuditLogs = auditList.rows as unknown as AuditLog[];

  const isFilterActive = auditList.hasActiveFilters;

  /* The before/after snapshots are the bulk of an entry and are left out of a
     list row on purpose, so the one being looked at is fetched on expand. */
  const [expandedEntry, setExpandedEntry] = useState<AuditLog | null>(null);
  const [expandedLogId, setExpandedLogId] = useState<string | null>(null);

  // Loss reasons state
  
  // Activity categories state
  const [newCategoryName, setNewCategoryName] = useState('');

  // Drag and drop state for sidebar ordering
  const [draggedModuleId, setDraggedModuleId] = useState<string | null>(null);

  // Dropdown items state
  const [selectedDropdownKey, setSelectedDropdownKey] = useState<keyof ERPSettings['dropdownItems'] | 'lossReasons'>('industries');
  const [newDropdownItem, setNewDropdownItem] = useState('');
  const [editingDropdownIndex, setEditingDropdownIndex] = useState<number | null>(null);
  const [editingDropdownValue, setEditingDropdownValue] = useState<string>('');

  // Delete confirm state
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [deleteType, setDeleteType] = useState<'dropdownItem' | 'activityCategory' | 'lossReason' | 'customField' | 'clearData' | 'workflow' | null>(null);
  const [deleteTargetId, setDeleteTargetId] = useState<string>('');
  const [deleteTargetName, setDeleteTargetName] = useState<string>('');

  const allowedDropdownKeys: (keyof ERPSettings['dropdownItems'] | 'lossReasons')[] = [
    'industries',
    'categories',
    'units',
    'paymentTerms',
    'marketingChannels',
    'leadQualities',
    'communicationMethods',
    'taskPriorities',
    'nextActionKinds',
    'contactResults',
    'positions',
    'receiptTypes',
    'shippingMethods',
    'packageTypes',
    'returnReasons',
    'equipmentTypes',
    'supplierInquirySteps',
    'proformaSentMethods',
    'followUpResults',
    'adChannels',
    'adAudiences',
    'lossReasons'
  ];

  const dropdownLabels: Partial<Record<keyof ERPSettings['dropdownItems'] | 'lossReasons', string>> = {
    industries: 'صنایع فعالیت مشتریان (مشتریان)',
    categories: 'دسته‌بندی‌های کالا و ابزار دقیق (کالا)',
    units: 'واحدهای سنجش و شمارش کالا (کالا)',
    paymentTerms: 'شرایط پرداخت و تسویه ارزی (پیش‌فاکتور/خرید)',
    salesExperts: 'کارشناسان فروش مسئول (مشتریان/پروژه‌ها)',
    marketingChannels: 'کانال‌های بازاریابی و جذب لید (مشتریان)',
    leadQualities: 'سطوح کیفیت سرنخ‌ها (مشتریان/پروژه‌ها)',
    communicationMethods: 'روش‌های اصلی ارتباط با مشتری (وظایف)',
    taskPriorities: 'اولویت‌های وظایف و پیگیری‌ها (وظایف)',
    nextActionKinds: 'انواع اقدام بعدی (دکمهٔ «ذخیره و اقدام بعدی»)',
    contactResults: 'نتایج تماس با مشتری (ثبت انجام وظیفهٔ مرتبط با مشتری)',
    positions: 'سمت‌های افراد حقیقی (کاربران)',
    receiptTypes: 'انواع دریافت و پرداخت (تراکنش‌ها)',
    shippingMethods: 'نحوه ارسال کالا (پکینگ لیست/خرید)',
    packageTypes: 'نوع بسته‌بندی (پکینگ لیست)',
    returnReasons: 'دلایل برگشت کالا (خدمات پس از فروش)',
    equipmentTypes: 'انواع پیش‌فرض تجهیزات ابزار دقیق (پروژه‌ها)',
    supplierInquirySteps: 'مراحل و رویدادهای استعلام (استعلام‌ها)',
    proformaSentMethods: 'طرق ارسال پیش‌فاکتور (پیش‌فاکتور)',
    followUpResults: 'نتایج پیگیری فروش (پیگیری پیش‌فاکتور)',
    adChannels: 'انواع کانال تبلیغاتی (اثربخشی تبلیغات)',
    adAudiences: 'مخاطبان کمپین‌ها (اثربخشی تبلیغات)',
    lossReasons: 'دلایل باخت پروژه/اقلام (پروژه‌ها/پیش‌فاکتور)'
  };

  const dropdownDescriptions: Partial<Record<keyof ERPSettings['dropdownItems'] | 'lossReasons', string>> = {
    industries: 'لیست صنایع اصلی که مشتریان شما در آن‌ها فعالیت می‌کنند (مثال: نفت و گاز، پتروشیمی، نیروگاهی).',
    categories: 'گروه‌های کالایی و ابزار دقیق برای دسته‌بندی کالاها و پیش‌فاکتورها.',
    units: 'واحدهای شمارش فیزیکی اقلام و تجهیزات.',
    paymentTerms: 'شرایط پیش‌فرض برای تسویه حساب با تأمین‌کنندگان خارجی.',
    salesExperts: 'لیست اسامی کارشناسان فروش شرکت جهت انتساب به پروژه‌ها.',
    marketingChannels: 'راه‌های مختلف ورود سرنخ و فرصت‌های فروش به سیستم برای تحلیل بازاریابی.',
    leadQualities: 'درجه‌بندی اهمیت و گرمای سرنخ‌های ورودی.',
    communicationMethods: 'روش‌های اصلی تعامل و ارتباط با کارفرما.',
    taskPriorities: 'درجات اهمیت پیگیری‌ها و اقدامات همکاران.',
    positions: 'لیست سمت‌های پیش‌فرض و انتخابی برای مخاطبین و افراد حقیقی در بخش مشتریان.',
    receiptTypes: 'دسته‌بندی‌ها و بابت‌های دریافت و پرداخت در دفتر صندوق.',
    shippingMethods: 'لیست روش‌ها و شرکت‌های حمل و نقل جهت انتخاب در زمان صدور پکینگ لیست و تحویل کالا.',
    packageTypes: 'لیست انواع پیش‌فرض بسته‌بندی کالاها در پکینگ لیست.',
    returnReasons: 'لیست دلایل و مشکلات خرابی یا برگشت کالا در بخش خدمات پس از فروش.',
    equipmentTypes: 'لیست انواع تجهیزات ابزار دقیق (مانند فلومتر کوریولیس، ترانسمیتر فشار، لول ترانسمیتر راداری و غیره) برای ثبت سریع درخواست‌های پروژه‌ها.',
    supplierInquirySteps: 'مراحل و رویدادهای پیش‌فرض برای ثبت گردش کار استعلام‌های قیمت از تأمین‌کنندگان خارجی.',
    proformaSentMethods: 'روش‌های ارسال پیش‌فاکتور به کارفرما جهت ثبت در زمان اعلام وضعیت ارسال‌شده.',
    followUpResults: 'نتیجه‌ای که کارشناس فروش هنگام بستن یک پیگیری ثبت می‌کند (مثال: در حال بررسی فنی، خرید به تعویق افتاد). این فهرست «دلیل باخت» نیست؛ دلایل باخت جدا مدیریت می‌شوند.',
    adChannels: 'کانال‌هایی که یک کمپین تبلیغاتی در آن‌ها اجرا می‌شود (پیامک، ایمیل، نمایشگاه، …). گزارش‌ها بر همین فهرست گروه‌بندی می‌شوند.',
    adAudiences: 'دیتابیس‌ها و گروه‌های مخاطبی که کمپین برایشان اجرا می‌شود.',
    lossReasons: 'دلایل باخت تعریف شده که کاربر می‌تواند هنگام مشخص کردن وضعیت بازنده یا لغو پروژه/پیش‌فاکتور انتخاب کند.'
  };

  const handleAddDropdownItem = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newDropdownItem.trim()) return;
    
    if (selectedDropdownKey === 'lossReasons') {
      const currentList = settings.lossReasons || [];
      if (currentList.map(item => item.toLowerCase()).includes(newDropdownItem.trim().toLowerCase())) {
        alert('این آیتم قبلاً در لیست وجود دارد.');
        return;
      }
      const updatedList = [...currentList, newDropdownItem.trim()];
      updateSettings({
        ...settings,
        lossReasons: updatedList
      });
      setNewDropdownItem('');
      return;
    }

    const currentList = settings.dropdownItems[selectedDropdownKey] || [];
    if (currentList.map(item => item.toLowerCase()).includes(newDropdownItem.trim().toLowerCase())) {
      alert('این آیتم قبلاً در لیست وجود دارد.');
      return;
    }
    
    const updatedList = [...currentList, newDropdownItem.trim()];
    
    updateSettings({
      ...settings,
      dropdownItems: {
        ...settings.dropdownItems,
        [selectedDropdownKey]: updatedList
      }
    });
    setNewDropdownItem('');
  };

  const handleDeleteDropdownItem = (itemToDelete: string) => {
    if (selectedDropdownKey === 'lossReasons') {
      setDeleteType('lossReason');
      setDeleteTargetId(itemToDelete);
      setDeleteTargetName(itemToDelete);
      setDeleteConfirmOpen(true);
      return;
    }

    const currentList = settings.dropdownItems[selectedDropdownKey] || [];
    if (currentList.length <= 1) {
      alert('لیست بازشو نمی‌تواند کاملاً خالی باشد. حداقل یک آیتم باید باقی بماند.');
      return;
    }
    setDeleteType('dropdownItem');
    setDeleteTargetId(itemToDelete);
    setDeleteTargetName(itemToDelete);
    setDeleteConfirmOpen(true);
  };

  const handleSaveDropdownEdit = (idx: number) => {
    if (!editingDropdownValue.trim()) return;
    
    if (selectedDropdownKey === 'lossReasons') {
      const currentList = settings.lossReasons || [];
      // check if it's a duplicate of another item
      if (currentList.some((item, i) => i !== idx && item.toLowerCase() === editingDropdownValue.trim().toLowerCase())) {
        alert('این آیتم قبلاً در لیست وجود دارد.');
        return;
      }
      const updatedList = [...currentList];
      updatedList[idx] = editingDropdownValue.trim();
      updateSettings({
        ...settings,
        lossReasons: updatedList
      });
    } else {
      const currentList = settings.dropdownItems[selectedDropdownKey] || [];
      // check if it's a duplicate of another item
      if (currentList.some((item, i) => i !== idx && item.toLowerCase() === editingDropdownValue.trim().toLowerCase())) {
        alert('این آیتم قبلاً در لیست وجود دارد.');
        return;
      }
      const updatedList = [...currentList];
      updatedList[idx] = editingDropdownValue.trim();
      updateSettings({
        ...settings,
        dropdownItems: {
          ...settings.dropdownItems,
          [selectedDropdownKey]: updatedList
        }
      });
    }
    setEditingDropdownIndex(null);
    setEditingDropdownValue('');
  };

  const handleMoveDropdownItem = (idx: number, direction: 'up' | 'down') => {
    if (selectedDropdownKey === 'lossReasons') {
      const currentList = [...(settings.lossReasons || [])];
      const targetIndex = direction === 'up' ? idx - 1 : idx + 1;
      if (targetIndex < 0 || targetIndex >= currentList.length) return;
      
      const temp = currentList[idx];
      currentList[idx] = currentList[targetIndex];
      currentList[targetIndex] = temp;
      
      updateSettings({
        ...settings,
        lossReasons: currentList
      });
    } else {
      const currentList = [...(settings.dropdownItems[selectedDropdownKey] || [])];
      const targetIndex = direction === 'up' ? idx - 1 : idx + 1;
      if (targetIndex < 0 || targetIndex >= currentList.length) return;
      
      const temp = currentList[idx];
      currentList[idx] = currentList[targetIndex];
      currentList[targetIndex] = temp;
      
      updateSettings({
        ...settings,
        dropdownItems: {
          ...settings.dropdownItems,
          [selectedDropdownKey]: currentList
        }
      });
    }
  };

  /*
   * How many projects use each activity category.
   *
   * The «وضعیت استفاده» column was hardcoded to «بدون استفاده» — a literal
   * `const isUsed = false` — so every category read as unused and the delete
   * button looked available on all of them. The count comes from the server in
   * one request, because it is a count across every project and this screen
   * holds none of them.
   */
  const [categoryUsage, setCategoryUsage] = useState<Record<string, number>>({});

  const refreshCategoryUsage = useCallback(async () => {
    try {
      const result = await api.get<{ usage: Record<string, number> }>(
        '/api/activity-categories/usage');
      setCategoryUsage(result.usage ?? {});
    } catch {
      // An unreadable count must not make the tab unusable; it reads as unused,
      // and the delete still asks the server before it does anything.
    }
  }, []);

  useEffect(() => {
    if (activeTab === 'activityCategories') void refreshCategoryUsage();
  }, [activeTab, refreshCategoryUsage]);

  /** The category being renamed, and the text so far. */
  const [renamingCategoryId, setRenamingCategoryId] = useState<string | null>(null);
  const [renamingCategoryName, setRenamingCategoryName] = useState('');

  /**
   * Renames a category, in the settings and in every project already using it.
   *
   * Both, deliberately: `categoryName` is denormalised onto each project group
   * so history survives a category being removed, and a rename that only
   * touched the settings would leave every existing project showing the old
   * wording for good.
   */
  const handleRenameCategory = async (catId: string) => {
    const name = renamingCategoryName.trim();
    if (!name) return;

    const clash = (settings.activityCategories || []).some(
      (c) => c.id !== catId && c.name.trim().toLowerCase() === name.toLowerCase());
    if (clash) {
      alert('دسته‌بندی دیگری با همین نام وجود دارد.');
      return;
    }

    try {
      await api.put(`/api/activity-categories/${catId}`, { name });
    } catch (err) {
      alert(err instanceof ApiError ? err.message : 'ویرایش نام دسته‌بندی با خطا مواجه شد.');
      return;
    }

    updateSettings({
      ...settings,
      activityCategories: (settings.activityCategories || []).map(
        (c) => (c.id === catId ? { ...c, name } : c)),
    });
    setRenamingCategoryId(null);
    setRenamingCategoryName('');
  };

  const handleAddCategory = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCategoryName.trim()) return;
    const exists = (settings.activityCategories || []).some(
      (cat) => cat.name.toLowerCase() === newCategoryName.trim().toLowerCase()
    );
    if (exists) {
      alert('این دسته‌بندی فعالیتی قبلاً تعریف شده است.');
      return;
    }
    const newCat = {
      id: `act-${Date.now()}`,
      name: newCategoryName.trim(),
      module: 'projects'
    };
    updateSettings({
      ...settings,
      activityCategories: [...(settings.activityCategories || []), newCat]
    });
    setNewCategoryName('');
  };

  const handleDeleteCategory = async (catId: string, catName: string) => {
    // Asked of the server: whether a category is in use is a count across every
    // project, which is not something this screen holds any more.
    try {
      const { projects } = await api.get<{ projects: number }>(
        `/api/activity-categories/${catId}/usage`);
      if (projects > 0) {
        alert(`دسته‌بندی "${catName}" در ${projects.toLocaleString('fa-IR')} پروژه فعال بوده و قابل حذف نیست.`);
        return;
      }
    } catch (err) {
      alert(err instanceof ApiError ? err.message : 'بررسی استفاده از این دسته‌بندی با خطا مواجه شد.');
      return;
    }
    setDeleteType('activityCategory');
    setDeleteTargetId(catId);
    setDeleteTargetName(catName);
    setDeleteConfirmOpen(true);
  };

  const handleToggleWorkflowActive = (ruleId: string) => {
    const rules = settings.workflows || [];
    const updated = rules.map(r => r.id === ruleId ? { ...r, active: !r.active } : r);
    updateSettings({
      ...settings,
      workflows: updated
    });
  };

  const handleDeleteWorkflowRule = (ruleId: string) => {
    const rules = settings.workflows || [];
    const rule = rules.find(r => r.id === ruleId);
    if (!rule) return;
    setDeleteType('workflow');
    setDeleteTargetId(ruleId);
    setDeleteTargetName(rule.name);
    setDeleteConfirmOpen(true);
  };

  const handleCopyWorkflowRule = (ruleId: string) => {
    const rules = settings.workflows || [];
    const rule = rules.find(r => r.id === ruleId);
    if (!rule) return;
    /*
      A **deep** copy. A spread is one level, so the copy and the original
      shared one `actions` array and one config object per action — and the
      editor writes into those in place, so editing the copy edited the
      original. Reported exactly that way.
    */
    const newRule: WorkflowRule = {
      ...cloneWorkflowRule(rule),
      id: `wf-${Date.now()}`,
      name: `${rule.name} - کپی`,
      active: false
    };
    updateSettings({
      ...settings,
      workflows: [...rules, newRule]
    });
  };

  /**
   * «دو روز بعد از ارسال پیش‌فاکتور به کارشناس فروش پیگیری بده» → a filled form.
   *
   * Everything the server hands back has already been checked against the
   * trigger catalogue, so what arrives here is a rule this application can
   * actually run; `warnings` says what was dropped on the way and is drawn
   * beside the form rather than swallowed — a condition silently removed is the
   * same silence the catalogue exists to end.
   *
   * Ids are stamped here because the pure rule is clock-free.
   */
  const handleDraftRule = async () => {
    const wish = draftWish.trim();
    if (!wish) return;
    setDraftBusy(true);
    setDraftError(null);
    setDraftWarnings([]);
    setDraftSummary('');
    try {
      const answer = await assistantApi.draftWorkflowRule(wish);
      if (!answer.ok) { setDraftError(answer.error || 'ساخت پیش‌نویس ممکن نشد.'); return; }
      if (answer.refusal || !answer.rule) {
        setDraftError(answer.refusal || 'از این توضیح قانونی ساخته نشد.');
        setDraftWarnings(answer.warnings || []);
        return;
      }
      const stamp = Date.now();
      setEditingRule({
        ...answer.rule,
        id: `new-${stamp}`,
        actions: answer.rule.actions.map((action, index) => ({
          ...action,
          id: `act-${stamp}-${index}`,
        })),
      });
      setIsRuleFormOpen(true);
      /*
        The wording the draft proposed, dropped into the template form that is
        already on this screen.

        A message action whose template does not exist yet arrives with an empty
        `templateId`, which the save handler refuses — so without this the
        person would read «قالب پیام را انتخاب کنید» about a message the
        assistant had just written for them and have to retype it. The form is
        the *existing* one and `messagingApi.createTemplate` is still the only
        writer; all that happens here is that its boxes arrive filled in.
      */
      setTemplateDraft(answer.templateDraft && canWriteTemplates
        ? {
          actIdx: answer.templateDraft.actionIndex,
          name: answer.templateDraft.name,
          subject: answer.templateDraft.subject,
          body: answer.templateDraft.body,
        }
        : null);
      setDraftSummary(answer.summary || '');
      setDraftWarnings(answer.warnings || []);
    } catch (err) {
      setDraftError(err instanceof ApiError ? err.message : 'ارتباط با دستیار برقرار نشد.');
    } finally {
      setDraftBusy(false);
    }
  };

  const handleSaveWorkflowRule = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingRule) return;
    if (!editingRule.name.trim()) {
      alert('لطفاً نام قانون را وارد کنید.');
      return;
    }

    /*
     * A message action with nothing to say does nothing at all — the engine
     * renders an empty body and skips the send without a word. Refusing the
     * save is the only place that can be noticed.
     */
    const speechless = editingRule.actions.some((a) =>
      a.type === 'send_message'
      && !a.messageConfig?.templateId
      && !a.messageConfig?.bodyTemplate?.trim());
    if (speechless) {
      alert('برای اقدام «ارسال پیام» باید یک قالب انتخاب کنید. قالب‌ها در ماژول ارسال پیام ساخته می‌شوند.');
      return;
    }

    /*
     * A condition on a field this rule's own record does not carry never fires.
     *
     * A scheduled rule's conditions are about the record its *date* belongs to,
     * and the subject control changes that record while leaving the conditions
     * where they were — so a rule written on «تاریخ ارسال پیش‌فاکتور» with a
     * condition on `settled`, re-pointed at a purchase order, stored `settled`
     * against a payload that never carries it. It saved, printed the condition on
     * its card, and never fired. The form could not show it either: a `<select>`
     * whose value matches no option renders the **first** one, so the screen read
     * «وضعیت سفارش خرید» while the rule held `settled`.
     *
     * Refusing the save is where it can be noticed, exactly as with a message
     * action that has nothing to say — and the field is named, because «یک شرط
     * نامعتبر» sends somebody hunting through six rows.
     */
    const staleField = staleConditionField(
      editingRule,
      editingRule.triggerType === 'time_elapsed'
        ? SCHEDULE_SUBJECTS[editingRule.schedule?.subject || 'proforma_sent']?.model ?? null
        : null,
    );
    if (staleField) {
      alert(
        `شرط «${staleField}» با «کدام تاریخ» انتخاب‌شده نمی‌خواند و این قانون هیچ‌وقت اجرا نمی‌شود. `
        + 'آن شرط را حذف کنید یا روی یکی از فیلدهای همین رکورد بگذارید.',
      );
      return;
    }

    /*
     * The same refusal from the other side: «یکی از این‌ها باشد» with nothing
     * ticked matches no record, so the rule would save, print on its card and
     * never fire.
     */
    const emptyField = emptyInCondition(editingRule);
    if (emptyField) {
      alert(
        `شرط «${emptyField}» روی «یکی از این‌ها باشد» است ولی هیچ مقداری برایش انتخاب نشده، `
        + 'و این قانون هیچ‌وقت اجرا نمی‌شود. حداقل یک مقدار را تیک بزنید.',
      );
      return;
    }
    
    const ruleToSave = {
      ...editingRule,
      actions: editingRule.actions.map((action) => {
        const config = action.notificationConfig;
        if (!config?.delivery || supportsDeadlineMessenger(editingRule, config.recipient)) return action;
        return { ...action, notificationConfig: { ...config, delivery: undefined, staffChannel: undefined } };
      }),
    };
    const rules = settings.workflows || [];
    let updatedRules: WorkflowRule[];
    
    if (editingRule.id.startsWith('new-')) {
      const newRule: WorkflowRule = {
        ...ruleToSave,
        id: `wf-${Date.now()}`
      };
      updatedRules = [...rules, newRule];
    } else {
      updatedRules = rules.map(r => r.id === editingRule.id ? ruleToSave : r);
    }
    
    updateSettings({
      ...settings,
      workflows: updatedRules
    });
    
    setEditingRule(null);
    setIsRuleFormOpen(false);
  };

  // General settings states
  const [companyName, setCompanyName] = useState(template?.companyName || 'ابزار تامین ارشیا');
  const [address, setAddress] = useState(template?.address || '');
  const [phone, setPhone] = useState(template?.phone || '');
  const [email, setEmail] = useState(template?.email || '');
  // Printed in bold at the foot of every proforma; the field existed on the
  // template from the start with nothing on any screen to edit it.
  const [website, setWebsite] = useState(template?.website || '');
  const [registrationNumber, setRegistrationNumber] = useState(template?.registrationNumber || '');
  const [nationalId, setNationalId] = useState(template?.nationalCode || '');
  const [logoUrl, setLogoUrl] = useState(template?.logoUrl || '');
  const [companySealUrl, setCompanySealUrl] = useState(template?.companySealUrl || '');
  const [termsAndConditions, setTermsAndConditions] = useState(template?.termsAndConditions || '');
  // Read-only here: the numbering formats below are what actually drive a
  // document number, and these two only appear beside them as a reminder.
  const [proformaPrefix] = useState(settings.documentFormats.proformaPrefix);
  const [purchaseOrderPrefix] = useState(settings.documentFormats.poPrefix);
  const [projectFormat, setProjectFormat] = useState(settings.documentFormats.projectFormat || 'ATA-{YYYY}-{SEQ:3}');
  const [projectStartSeq, setProjectStartSeq] = useState(settings.documentFormats.projectStartSeq || 1);
  const [proformaFormat, setProformaFormat] = useState(settings.documentFormats.proformaFormat || 'QT-{PROJECT}-{SEQ:2}');
  const [proformaStartSeq, setProformaStartSeq] = useState(settings.documentFormats.proformaStartSeq || 1);
  const [proformaTechnicalFormat, setProformaTechnicalFormat] = useState(settings.documentFormats.proformaTechnicalFormat || 'QT-TECH-{PROJECT}-{SEQ:2}');
  const [proformaAfterSalesFormat, setProformaAfterSalesFormat] = useState(settings.documentFormats.proformaAfterSalesFormat || 'QT-SERV-{PROJECT}-{SEQ:2}');
  const [poFormat, setPoFormat] = useState(settings.documentFormats.poFormat || 'PO-{PROJECT}-{SEQ:3}');
  const [poStartSeq, setPoStartSeq] = useState(settings.documentFormats.poStartSeq || 1);
  const [transactionFormat, setTransactionFormat] = useState(settings.documentFormats.transactionFormat || 'TR-{TYPE}-{YYYY}{MM}-{SEQ:3}');
  const [transactionStartSeq, setTransactionStartSeq] = useState(settings.documentFormats.transactionStartSeq || 1);
  const [productFormat, setProductFormat] = useState(settings.documentFormats.productFormat || 'EQ-{RAND:5}');
  const [productStartSeq, setProductStartSeq] = useState(settings.documentFormats.productStartSeq || 1);
  const [packingListFormat, setPackingListFormat] = useState(settings.documentFormats.packingListFormat || 'PL-{PROJECT}-{SEQ:3}');
  const [packingListStartSeq, setPackingListStartSeq] = useState(settings.documentFormats.packingListStartSeq || 1);
  const [showProductBrandInDocuments, setShowProductBrandInDocuments] = useState(!!settings.showProductBrandInDocuments);

  const [isSaved, setIsSaved] = useState(false);
  const [isRequiredFieldsSaved, setIsRequiredFieldsSaved] = useState(false);

  /*
   * Which blanks put a warning badge on a project card.
   *
   * A separate list from `requiredFields.projects` on purpose: a required
   * field is enforced when the form is submitted, so switching one on says
   * nothing about the projects already on the system and makes every one of
   * them unsavable the next time somebody opens it to fix a typo. This is the
   * other half — the blanks worth reporting on a record that already exists.
   */
  const [gapFields, setGapFields] = useState<string[]>(
    () => [...projectGapFields(settings.projectDataGapFields)]);

  // Custom Fields manager states
  const [selectedModule, setSelectedModule] = useState<'customers' | 'projects' | 'products' | 'proformas' | 'suppliers' | 'purchaseOrders' | 'transactions' | 'tasks' | 'packagingDelivery' | 'afterSalesServices'>('customers');
  const [newFieldName, setNewFieldName] = useState('');
  const [newFieldType, setNewFieldType] = useState<CustomField['type']>('text');
  const [newFieldRequired, setNewFieldRequired] = useState(false);
  const [newFieldUseSeparator, setNewFieldUseSeparator] = useState(false);
  const [newFieldOptions, setNewFieldOptions] = useState('');

  const modulesList = [
    { id: 'customers', name: 'مشتریان' },
    { id: 'projects', name: 'پروژه‌ها (فرصت‌ها)' },
    { id: 'products', name: 'کالاها و تجهیزات' },
    { id: 'proformas', name: 'پیش‌فاکتورها' },
    { id: 'suppliers', name: 'تأمین‌کنندگان' },
    { id: 'purchaseOrders', name: 'سفارشات خرید خارجی' },
    { id: 'packagingDelivery', name: 'بسته‌بندی و تحویل کالا' },
    { id: 'afterSalesServices', name: 'خدمات پس از فروش' },
    { id: 'transactions', name: 'دریافت و پرداخت ریالی' },
    { id: 'tasks', name: 'وظایف و پیگیری' },
  ] as const;

  const handleSaveGeneral = (e: React.FormEvent) => {
    e.preventDefault();
    
    const currentTemplates = settings?.proformaTemplates || [];
    const updatedTemplates = (currentTemplates.length > 0 ? currentTemplates : [template]).map((t, idx) => {
      if (idx === 0) {
        return {
          ...t,
          companyName,
          address,
          phone,
          email,
          website,
          registrationNumber,
          nationalCode: nationalId,
          logoUrl,
          companySealUrl,
          termsAndConditions
        };
      }
      return t;
    });

    updateSettings({
      ...settings,
      showProductBrandInDocuments,
      proformaTemplates: updatedTemplates,
      documentFormats: {
        ...settings.documentFormats,
        proformaPrefix,
        poPrefix: purchaseOrderPrefix,
        projectFormat,
        projectStartSeq,
        proformaFormat,
        proformaStartSeq,
        proformaTechnicalFormat,
        proformaAfterSalesFormat,
        poFormat,
        poStartSeq,
        transactionFormat,
        transactionStartSeq,
        productFormat,
        productStartSeq,
        packingListFormat,
        packingListStartSeq
      }
    });

    setIsSaved(true);
    setTimeout(() => setIsSaved(false), 3000);
  };

  const handleAddCustomField = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFieldName.trim()) {
      alert('لطفاً نام فیلد سفارشی را وارد کنید.');
      return;
    }

    let optionsArray: string[] | undefined = undefined;
    if (newFieldType === 'select') {
      const opts = newFieldOptions.split('\n').map(o => o.trim()).filter(o => o.length > 0);
      if (opts.length === 0) {
        alert('لطفاً حداقل یک گزینه برای لیست بازشو تعریف کنید (هر گزینه در یک خط).');
        return;
      }
      optionsArray = opts;
    }

    const newField: CustomField = {
      id: `cf-${Date.now()}`,
      module: selectedModule,
      name: newFieldName.trim(),
      type: newFieldType,
      required: newFieldRequired,
      useSeparator: newFieldType === 'number' ? newFieldUseSeparator : undefined,
      options: optionsArray
    };

    const currentFields = settings.customFields || [];
    updateSettings({
      ...settings,
      customFields: [...currentFields, newField]
    });

    // Reset Form
    setNewFieldName('');
    setNewFieldRequired(false);
    setNewFieldUseSeparator(false);
    setNewFieldOptions('');
    // The field joins the list below the form as soon as this returns.
  };

  const handleDeleteCustomField = (fieldId: string) => {
    const field = (settings.customFields || []).find(f => f.id === fieldId);
    const fieldName = field ? field.name : '';
    setDeleteType('customField');
    setDeleteTargetId(fieldId);
    setDeleteTargetName(fieldName);
    setDeleteConfirmOpen(true);
  };

  const currentFields = settings.customFields || [];
  const filteredFields = currentFields.filter(f => f.module === selectedModule);

  const handleConfirmDelete = () => {
    if (deleteType === 'dropdownItem') {
      const currentList = settings.dropdownItems[selectedDropdownKey] || [];
      const updatedList = currentList.filter(item => item !== deleteTargetId);
      updateSettings({
        ...settings,
        dropdownItems: {
          ...settings.dropdownItems,
          [selectedDropdownKey]: updatedList
        }
      });
    } else if (deleteType === 'activityCategory') {
      const updated = (settings.activityCategories || []).filter((cat) => cat.id !== deleteTargetId);
      updateSettings({
        ...settings,
        activityCategories: updated
      });
    } else if (deleteType === 'lossReason') {
      const updatedReasons = (settings.lossReasons || []).filter(r => r !== deleteTargetId);
      updateSettings({
        ...settings,
        lossReasons: updatedReasons
      });
    } else if (deleteType === 'customField') {
      const currentFields = settings.customFields || [];
      updateSettings({
        ...settings,
        customFields: currentFields.filter(f => f.id !== deleteTargetId)
      });
    } else if (deleteType === 'workflow') {
      const rules = settings.workflows || [];
      const updated = rules.filter(r => r.id !== deleteTargetId);
      updateSettings({
        ...settings,
        workflows: updated
      });
    } else if (deleteType === "clearData") {
      // One server-side purge, in an order the foreign keys allow. This used to
      // POST empty arrays to /api/data/:key, which emptied collections in
      // database.json — a store nothing reads any more — so it reported success
      // and cleared nothing at all.
      fetch('/api/admin/purge-business-data', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirm: 'DELETE-ALL-BUSINESS-DATA' })
      }).then(async (res) => {
        const body = await res.json().catch(() => ({}));
        if (!res.ok || !body.success) {
          throw new Error(body.message || 'پاک‌سازی داده‌ها با خطا مواجه شد.');
        }
      }).then(() => {
        const keysToRemove = [];
        for (let i = 0; i < localStorage.length; i++) {
          const key = localStorage.key(i);
          if (key && key.startsWith('read_notifications_')) {
            keysToRemove.push(key);
          }
        }
        keysToRemove.forEach(k => localStorage.removeItem(k));
        
        alert("تمامی داده‌ها با موفقیت پاک شدند. لطفاً صفحه را بارگذاری مجدد (Refresh) کنید.");
        window.location.reload();
      }).catch(err => {
        console.error("Failed to clear data on server:", err);
        alert("خطا در پاک کردن داده‌ها!");
      });
    }
    setDeleteConfirmOpen(false);
    setDeleteType(null);
    setDeleteTargetId('');
    setDeleteTargetName('');
  };

  const dummyProjectCode = formatERPNumber(projectFormat || 'ATA-{YYYY}-{SEQ:3}', { seq: projectStartSeq, customerName: 'مشتری نمونه' });

  const renderFormatField = (
    label: string, 
    formatValue: string, 
    setFormatValue: (v: string) => void, 
    startSeqValue: number, 
    setStartSeqValue: (v: number) => void, 
    defaultFormat: string, 
    dummyContext: any
  ) => {
    return (
      <div className="space-y-2 bg-white border border-slate-200 rounded-xl p-4 shadow-sm hover:border-slate-300 transition-colors">
        <label className="text-xs font-semibold text-slate-700 block">{label}</label>
        {/*
          Side by side only on a wide page, not from `md` up.

          These cards sit in a three-column grid from `lg`, so at 1180px the
          column is ~340px while the breakpoint says "plenty of room": the
          pattern box was coming out 47px wide. A breakpoint is about the
          window, and this element is nowhere near that wide.
        */}
        <div className="flex flex-col xl:flex-row gap-3">
          <div className="flex-1 space-y-1">
            <span className="text-[10px] text-slate-500 block">فرمت الگو</span>
            <input
              type="text"
              required
              value={formatValue}
              onChange={(e) => setFormatValue(e.target.value)}
              className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm font-mono text-left bg-slate-50 focus:bg-white transition focus:ring-2 focus:ring-sky-100 outline-none"
              placeholder={defaultFormat}
              dir="ltr"
            />
          </div>
          <div className="w-full md:w-32 space-y-1">
            <span className="text-[10px] text-slate-500 block">شروع سریال از</span>
            <input
              type="number"
              required
              min="1"
              value={startSeqValue}
              onChange={(e) => setStartSeqValue(parseInt(e.target.value, 10) || 1)}
              className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm font-mono text-center bg-slate-50 focus:bg-white transition focus:ring-2 focus:ring-sky-100 outline-none"
              dir="ltr"
            />
          </div>
        </div>
        <div className="bg-slate-50 p-2.5 rounded-lg border border-slate-100 mt-2 flex flex-col gap-1.5">
          <div className="flex justify-between items-center text-[10px]">
            <span className="text-slate-400">پیش‌فرض سیستم:</span>
            <code className="font-mono text-slate-600 bg-slate-100 px-1.5 py-0.5 rounded">{defaultFormat}</code>
          </div>
          <div className="flex justify-between items-center text-[10px] border-t border-slate-100 pt-1.5 mt-0.5">
            <span className="text-slate-500 font-medium">پیش‌نمایش خروجی:</span>
            <code className="font-mono text-emerald-600 font-bold bg-emerald-50/50 px-2 py-1 rounded-md text-xs border border-emerald-100 shadow-sm">
              {formatERPNumber(formatValue || defaultFormat, { seq: startSeqValue, ...dummyContext })}
            </code>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-6 animate-fade-in text-right" dir="rtl">
      
      {/* Header */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 bg-white p-6 rounded-2xl shadow-sm border border-slate-100">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">تنظیمات سیستم و شخصی‌سازی</h1>
          <p className="text-slate-500 text-sm mt-1">مدیریت هویت حقوقی شرکت و تعریف فیلدهای پویا سفارشی برای ماژول‌های مختلف ERP</p>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-2 md:gap-3 border-b border-slate-200 pb-4">
        <button
          onClick={() => setActiveTab('general')}
          className={`py-2 px-4 md:py-2.5 md:px-5 text-xs md:text-sm font-semibold transition-all duration-200 flex items-center justify-center gap-2 rounded-xl border flex-shrink-0 ${
            activeTab === 'general'
              ? 'bg-sky-50 text-sky-600 border-sky-300 shadow-sm shadow-sky-100'
              : 'bg-white text-slate-500 hover:text-slate-800 hover:bg-slate-50 border-slate-200'
          }`}
        >
          <Building size={16} />
          تنظیمات عمومی شرکت
        </button>
        <button
          onClick={() => setActiveTab('customFields')}
          className={`py-2 px-4 md:py-2.5 md:px-5 text-xs md:text-sm font-semibold transition-all duration-200 flex items-center justify-center gap-2 rounded-xl border flex-shrink-0 ${
            activeTab === 'customFields'
              ? 'bg-sky-50 text-sky-600 border-sky-300 shadow-sm shadow-sky-100'
              : 'bg-white text-slate-500 hover:text-slate-800 hover:bg-slate-50 border-slate-200'
          }`}
        >
          <Sliders size={16} />
          فیلدهای سفارشی
          <span className="bg-sky-100 text-sky-700 text-[9px] md:text-[10px] px-1.5 py-0.5 rounded-full font-bold">مدیر</span>
        </button>
        <button
          onClick={() => setActiveTab('requiredFields')}
          className={`py-2 px-4 md:py-2.5 md:px-5 text-xs md:text-sm font-semibold transition-all duration-200 flex items-center justify-center gap-2 rounded-xl border flex-shrink-0 ${
            activeTab === 'requiredFields'
              ? 'bg-sky-50 text-sky-600 border-sky-300 shadow-sm shadow-sky-100'
              : 'bg-white text-slate-500 hover:text-slate-800 hover:bg-slate-50 border-slate-200'
          }`}
        >
          <CheckSquare size={16} className="text-red-500" />
          تعیین فیلدهای اجباری
        </button>
        <button
          onClick={() => setActiveTab('activityCategories')}
          className={`py-2 px-4 md:py-2.5 md:px-5 text-xs md:text-sm font-semibold transition-all duration-200 flex items-center justify-center gap-2 rounded-xl border flex-shrink-0 ${
            activeTab === 'activityCategories'
              ? 'bg-sky-50 text-sky-600 border-sky-300 shadow-sm shadow-sky-100'
              : 'bg-white text-slate-500 hover:text-slate-800 hover:bg-slate-50 border-slate-200'
          }`}
        >
          <Sliders size={16} className="text-sky-500" />
          دسته‌بندی فعالیت‌ها
        </button>
        <button
          onClick={() => setActiveTab('dropdowns')}
          className={`py-2 px-4 md:py-2.5 md:px-5 text-xs md:text-sm font-semibold transition-all duration-200 flex items-center justify-center gap-2 rounded-xl border flex-shrink-0 ${
            activeTab === 'dropdowns'
              ? 'bg-sky-50 text-sky-600 border-sky-300 shadow-sm shadow-sky-100'
              : 'bg-white text-slate-500 hover:text-slate-800 hover:bg-slate-50 border-slate-200'
          }`}
        >
          <Settings size={16} className="text-amber-500" />
          لیست‌های بازشو
        </button>
        <button
          onClick={() => setActiveTab('sidebarOrder')}
          className={`py-2 px-4 md:py-2.5 md:px-5 text-xs md:text-sm font-semibold transition-all duration-200 flex items-center justify-center gap-2 rounded-xl border flex-shrink-0 ${
            activeTab === 'sidebarOrder'
              ? 'bg-sky-50 text-sky-600 border-sky-300 shadow-sm shadow-sky-100'
              : 'bg-white text-slate-500 hover:text-slate-800 hover:bg-slate-50 border-slate-200'
          }`}
        >
          <Menu size={16} className="text-teal-500" />
          ترتیب منوی سایدبار
        </button>
        {userRole === 'admin' && (
          <button
            onClick={() => setActiveTab('adminNotifications')}
            className={`py-2 px-4 md:py-2.5 md:px-5 text-xs md:text-sm font-semibold transition-all duration-200 flex items-center justify-center gap-2 rounded-xl border flex-shrink-0 ${
              activeTab === 'adminNotifications'
                ? 'bg-sky-50 text-sky-600 border-sky-300 shadow-sm shadow-sky-100'
                : 'bg-white text-slate-500 hover:text-slate-800 hover:bg-slate-50 border-slate-200'
            }`}
          >
            <Bell size={16} className="text-rose-500" />
            تنظیمات اعلان‌های مدیر
          </button>
        )}
        <button
          onClick={() => setActiveTab('deliveryChecklist')}
          className={`py-2 px-4 md:py-2.5 md:px-5 text-xs md:text-sm font-semibold transition-all duration-200 flex items-center justify-center gap-2 rounded-xl border flex-shrink-0 ${
            activeTab === 'deliveryChecklist'
              ? 'bg-sky-50 text-sky-600 border-sky-300 shadow-sm shadow-sky-100'
              : 'bg-white text-slate-500 hover:text-slate-800 hover:bg-slate-50 border-slate-200'
          }`}
        >
          <FileCheck size={16} className="text-emerald-500" />
          چک‌لیست تحویل کالا
        </button>
        <button
          onClick={() => setActiveTab('workflows')}
          className={`py-2 px-4 md:py-2.5 md:px-5 text-xs md:text-sm font-semibold transition-all duration-200 flex items-center justify-center gap-2 rounded-xl border flex-shrink-0 ${
            activeTab === 'workflows'
              ? 'bg-sky-50 text-sky-600 border-sky-300 shadow-sm shadow-sky-100'
              : 'bg-white text-slate-500 hover:text-slate-800 hover:bg-slate-50 border-slate-200'
          }`}
        >
          <RefreshCw size={16} className="text-emerald-600" />
          اتوماسیون و ورک‌فلوها
          <span className="bg-emerald-100 text-emerald-700 text-[9px] md:text-[10px] px-1.5 py-0.5 rounded-full font-bold">جدید</span>
        </button>
        <button
          onClick={() => setActiveTab('auditLog')}
          className={`py-2 px-4 md:py-2.5 md:px-5 text-xs md:text-sm font-semibold transition-all duration-200 flex items-center justify-center gap-2 rounded-xl border flex-shrink-0 ${
            activeTab === 'auditLog'
              ? 'bg-sky-50 text-sky-600 border-sky-300 shadow-sm shadow-sky-100'
              : 'bg-white text-slate-500 hover:text-slate-800 hover:bg-slate-50 border-slate-200'
          }`}
        >
          <History size={16} className="text-violet-500" />
          سابقه اقدامات (Audit Log)
        </button>

        <button
          onClick={() => setActiveTab('assistant')}
          className={`py-2 px-4 md:py-2.5 md:px-5 text-xs md:text-sm font-semibold transition-all duration-200 flex items-center justify-center gap-2 rounded-xl border flex-shrink-0 ${
            activeTab === 'assistant'
              ? 'bg-sky-50 text-sky-600 border-sky-300 shadow-sm shadow-sky-100'
              : 'bg-white text-slate-500 hover:text-slate-800 hover:bg-slate-50 border-slate-200'
          }`}
        >
          <Bot size={16} className="text-indigo-500" />
          دستیار هوشمند
        </button>

        <button
          onClick={() => setActiveTab('apiTokens')}
          className={`py-2 px-4 md:py-2.5 md:px-5 text-xs md:text-sm font-semibold transition-all duration-200 flex items-center justify-center gap-2 rounded-xl border flex-shrink-0 ${
            activeTab === 'apiTokens'
              ? 'bg-sky-50 text-sky-600 border-sky-300 shadow-sm shadow-sky-100'
              : 'bg-white text-slate-500 hover:text-slate-800 hover:bg-slate-50 border-slate-200'
          }`}
        >
          <Plug size={16} className="text-emerald-500" />
          دسترسی API
        </button>

        <button
          onClick={() => setActiveTab('customerValue')}
          className={`py-2 px-4 md:py-2.5 md:px-5 text-xs md:text-sm font-semibold transition-all duration-200 flex items-center justify-center gap-2 rounded-xl border flex-shrink-0 ${
            activeTab === 'customerValue'
              ? 'bg-sky-50 text-sky-600 border-sky-300 shadow-sm shadow-sky-100'
              : 'bg-white text-slate-500 hover:text-slate-800 hover:bg-slate-50 border-slate-200'
          }`}
        >
          <Award size={16} className="text-amber-500" />
          رتبه‌بندی ارزش مشتری
        </button>

        <button
          onClick={() => setActiveTab('rates')}
          className={`py-2 px-4 md:py-2.5 md:px-5 text-xs md:text-sm font-semibold transition-all duration-200 flex items-center justify-center gap-2 rounded-xl border flex-shrink-0 ${
            activeTab === 'rates'
              ? 'bg-sky-50 text-sky-600 border-sky-300 shadow-sm shadow-sky-100'
              : 'bg-white text-slate-500 hover:text-slate-800 hover:bg-slate-50 border-slate-200'
          }`}
        >
          <TrendingUp size={16} className="text-emerald-500" />
          نرخ ارز روزانه
        </button>

        <button
          onClick={() => setActiveTab('holidays')}
          className={`py-2 px-4 md:py-2.5 md:px-5 text-xs md:text-sm font-semibold transition-all duration-200 flex items-center justify-center gap-2 rounded-xl border flex-shrink-0 ${
            activeTab === 'holidays'
              ? 'bg-sky-50 text-sky-600 border-sky-300 shadow-sm shadow-sky-100'
              : 'bg-white text-slate-500 hover:text-slate-800 hover:bg-slate-50 border-slate-200'
          }`}
        >
          <CalendarDays size={16} className="text-rose-500" />
          تقویم تعطیلات
        </button>

        <button
          onClick={() => setActiveTab('stuckWork')}
          className={`py-2 px-4 md:py-2.5 md:px-5 text-xs md:text-sm font-semibold transition-all duration-200 flex items-center justify-center gap-2 rounded-xl border flex-shrink-0 ${
            activeTab === 'stuckWork'
              ? 'bg-sky-50 text-sky-600 border-sky-300 shadow-sm shadow-sky-100'
              : 'bg-white text-slate-500 hover:text-slate-800 hover:bg-slate-50 border-slate-200'
          }`}
        >
          <AlarmClock size={16} className="text-rose-500" />
          کارهای متوقف
        </button>

        <button
          onClick={() => setActiveTab('webRfq')}
          className={`py-2 px-4 md:py-2.5 md:px-5 text-xs md:text-sm font-semibold transition-all duration-200 flex items-center justify-center gap-2 rounded-xl border flex-shrink-0 ${
            activeTab === 'webRfq'
              ? 'bg-sky-50 text-sky-600 border-sky-300 shadow-sm shadow-sky-100'
              : 'bg-white text-slate-500 hover:text-slate-800 hover:bg-slate-50 border-slate-200'
          }`}
        >
          <Globe size={16} className="text-rose-500" />
          استعلام‌های وب‌سایت
        </button>
      </div>

      {activeTab === 'requiredFields' ? (
        <div className="bg-white rounded-2xl shadow-sm border border-slate-100 p-6 space-y-6">
          <div>
            <h3 className="text-lg font-bold text-slate-900">تنظیمات اجباری/اختیاری بودن فیلدهای اصلی</h3>
            <p className="text-slate-500 text-xs mt-1">
              در این بخش می‌توانید مشخص کنید کدام‌یک از فیلدهای اصلی هر ماژول در زمان ثبت یا ویرایش الزامی (اجباری) باشند. فیلدهایی که اجباری می‌شوند با علامت ستاره قرمز <span className="text-red-500 font-bold">*</span> در فرم‌ها نمایش داده خواهند شد و سیستم اجازه ثبت بدون آن‌ها را نخواهد داد.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {REQUIRED_FIELDS_METADATA.map((mod) => {
              const modFields = localRequiredFields[mod.key] || {};
              return (
                <div key={mod.key} className="bg-slate-50 border border-slate-200/60 rounded-2xl p-5 hover:shadow-md transition-all duration-300 flex flex-col justify-between">
                  <div>
                    <div className="flex items-center gap-2 border-b border-slate-200/80 pb-3 mb-4">
                      <div className="w-2 h-5 bg-sky-500 rounded-full"></div>
                      <h4 className="font-bold text-slate-800 text-sm">{mod.name}</h4>
                    </div>

                    <div className="space-y-3 pr-1">
                      {mod.fields.map((field) => {
                        const isRequired = !!modFields[field.key];
                        return (
                          <div key={field.key} className="flex justify-between items-center bg-white p-2.5 rounded-xl border border-slate-100 shadow-sm">
                            <span className="text-xs font-semibold text-slate-600">{field.label}</span>
                            <button
                              type="button"
                              onClick={() => {
                                setLocalRequiredFields((prev) => {
                                  const updatedModule = {
                                    ...(prev[mod.key] || {}),
                                    [field.key]: !isRequired,
                                  };
                                  return {
                                    ...prev,
                                    [mod.key]: updatedModule,
                                  };
                                });
                              }}
                              className={`w-12 h-6 flex items-center rounded-full p-1 cursor-pointer transition-all duration-300 outline-none ${
                                isRequired ? 'bg-red-500 justify-end' : 'bg-slate-200 justify-start'
                              }`}
                            >
                              <span className="bg-white w-4 h-4 rounded-full shadow-md transition-all duration-300"></span>
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  <div className="mt-4 pt-3 border-t border-slate-100 text-[10px] text-slate-400 text-left">
                    تعداد کل: {mod.fields.length} فیلد اصلی
                  </div>
                </div>
              );
            })}
          </div>

          {/*
            Warned about, not enforced.

            Making a field required blocks the *next save* of every project
            already on the system, which is why "these are the fields a project
            must have" and "these are the blanks worth a warning" cannot be the
            same switch. The fields are the same catalogue above; the effect is
            a small badge on the project card that names what is missing.
          */}
          <div className="bg-amber-50/40 border border-amber-100 rounded-2xl p-5 space-y-3">
            <div>
              <h4 className="font-bold text-slate-800 text-sm flex items-center gap-2">
                <AlertTriangle size={15} className="text-amber-500" />
                نقص اطلاعات پروژه (بج هشدار روی کارت پروژه)
              </h4>
              <p className="text-slate-500 text-[11px] mt-1 leading-relaxed">
                فیلدهایی که خالی بودنشان روی کارت پروژه با یک بج کوچک هشدار داده می‌شود. این فهرست
                جدا از فیلدهای اجباری بالاست: فیلد اجباری جلوی ثبت را می‌گیرد و پروژه‌های قبلی را
                غیرقابل ذخیره می‌کند، اما این فقط هشدار می‌دهد. اگر هیچ فیلدی انتخاب نشود، هیچ بجی
                نمایش داده نمی‌شود.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {projectGapCatalogue().map((field) => {
                const on = gapFields.includes(field.key);
                return (
                  <label
                    key={field.key}
                    className="flex items-center gap-2 bg-white border border-slate-150 rounded-xl px-3 py-2 cursor-pointer select-none"
                  >
                    <input
                      type="checkbox"
                      checked={on}
                      onChange={() => setGapFields((prev) => (
                        on ? prev.filter((k) => k !== field.key) : [...prev, field.key]
                      ))}
                      className="w-4 h-4 rounded border-slate-300 text-amber-500 focus:ring-amber-500"
                      id={`project-gap-${field.key}`}
                    />
                    <span className="text-xs font-semibold text-slate-600">{field.label}</span>
                  </label>
                );
              })}
            </div>
          </div>

          <div className="flex justify-between items-center border-t border-slate-100 pt-6">
            <div>
              {isRequiredFieldsSaved && (
                <span className="text-emerald-600 text-xs font-bold flex items-center gap-1.5 animate-bounce-short">
                  <CheckCircle2 size={16} />
                  تنظیمات فیلدهای اجباری با موفقیت ذخیره شد.
                </span>
              )}
            </div>
            <div className="flex gap-3">
              <button
                type="button"
                onClick={() => {
                  setLocalRequiredFields(settings.requiredFields || DEFAULT_REQUIRED_FIELDS);
                  setGapFields([...projectGapFields(settings.projectDataGapFields)]);
                  setIsRequiredFieldsSaved(false);
                }}
                className="px-5 py-2.5 text-xs font-bold text-slate-500 hover:text-slate-700 hover:bg-slate-50 border border-slate-200 rounded-xl transition"
              >
                لغو تغییرات
              </button>
              <button
                type="button"
                onClick={() => {
                  updateSettings({
                    ...settings,
                    requiredFields: localRequiredFields,
                    projectDataGapFields: gapFields,
                  });
                  setIsRequiredFieldsSaved(true);
                  setTimeout(() => setIsRequiredFieldsSaved(false), 4000);
                }}
                className="px-6 py-2.5 bg-sky-500 hover:bg-sky-600 text-white rounded-xl text-xs font-bold shadow-sm transition flex items-center gap-2"
              >
                <Save size={14} />
                ذخیره تنظیمات فیلدها
              </button>
            </div>
          </div>
        </div>
      ) : activeTab === 'assistant' ? (
        <AssistantSettingsPanel settings={settings} updateSettings={updateSettings} />
      ) : activeTab === 'apiTokens' ? (
        <ApiTokensPanel />
      ) : activeTab === 'customerValue' ? (
        <CustomerValueSettingsPanel settings={settings} updateSettings={updateSettings} />
      ) : activeTab === 'holidays' ? (
        <HolidayCalendarTab />
      ) : activeTab === 'stuckWork' ? (
        <StuckThresholdsPanel settings={settings} updateSettings={updateSettings} />
      ) : activeTab === 'webRfq' ? (
        /*
         * One card per plugin, from the catalogue rather than written out
         * twice: a source added there must appear here on the same commit, or
         * it is a feed nothing can configure and therefore nothing polls.
         */
        <div className="space-y-8">
          {WEB_RFQ_SOURCES.map((source) => (
            <WebRfqPanel key={source.id} source={source.id} />
          ))}
        </div>
      ) : activeTab === 'rates' ? (
        <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-6">
          <div className="mb-6">
            <h3 className="text-lg font-bold text-slate-800">نرخ ارز روزانه</h3>
            <p className="text-slate-500 text-sm mt-1">مدیریت نرخ‌های تسعیر ارز در سیستم</p>
          </div>
          {/* Loads and refreshes the rates itself now, so it needs nothing
              from this screen. */}
          <RatesView />
        </div>
      ) : activeTab === 'general' ? (
        <form onSubmit={handleSaveGeneral} className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            
            {/* Col 1: Company Profile settings */}
            <div className="bg-white p-6 rounded-2xl border border-slate-100 shadow-sm space-y-4 lg:col-span-2">
              <div className="flex items-center gap-2 pb-3 border-b border-slate-150 text-slate-800">
                <Building size={18} className="text-sky-500" />
                <h3 className="font-bold text-sm">مشخصات هویتی و ثبتی شرکت</h3>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                
                {/* Logo Upload & Preview */}
                <div className="space-y-1.5 bg-slate-50 p-4 rounded-xl border border-slate-200/60">
                  <label className="text-xs font-bold text-slate-700 block">تصویر لوگو جهت نمایش در سربرگ پیش‌فاکتورها</label>
                  <div className="flex flex-col sm:flex-row items-center gap-4 mt-2">
                    {logoUrl ? (
                      <div className="relative w-16 h-16 rounded-lg border border-slate-200 overflow-hidden bg-white shrink-0 shadow-sm flex items-center justify-center p-1">
                        <img src={logoUrl} alt="Company Logo" className="w-full h-full object-contain" referrerPolicy="no-referrer" />
                        <button
                          type="button"
                          onClick={() => setLogoUrl('')}
                          className="absolute -top-1 -right-1 p-0.5 bg-red-600 text-white rounded-full hover:bg-red-700 transition"
                          title="حذف لوگو"
                        >
                          <XCircle size={14} />
                        </button>
                      </div>
                    ) : (
                      <div className="w-16 h-16 rounded-lg border border-dashed border-slate-300 bg-white flex items-center justify-center text-slate-400 shrink-0 text-[10px] font-bold">
                        بدون لوگو
                      </div>
                    )}
                    
                    <div className="flex-1 w-full space-y-2">
                      <div className="relative border border-dashed border-slate-350 hover:border-sky-500 rounded-lg py-2 px-3 text-center cursor-pointer bg-white transition">
                        <input
                          type="file"
                          accept="image/*"
                          onChange={async (e: React.ChangeEvent<HTMLInputElement>) => {
                            const file = e.target.files?.[0];
                            if (file) {
                              try {
                                const url = await uploadFile(file);
                                setLogoUrl(url);
                              } catch (err: any) {
                                console.error(err);
                                alert(err.message || 'خطا در بارگذاری تصویر لوگو');
                              }
                            }
                            if (e.target) e.target.value = '';
                          }}
                          className="absolute inset-0 opacity-0 cursor-pointer w-full h-full z-10"
                        />
                        <span className="text-xs text-sky-600 font-semibold">بارگذاری فایل لوگو</span>
                      </div>
                      <input
                        type="text"
                        placeholder="یا آدرس اینترنتی (URL) لوگو را وارد کنید..."
                        value={logoUrl.startsWith('data:') ? '' : logoUrl}
                        onChange={(e) => setLogoUrl(e.target.value)}
                        className="w-full border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs focus:ring-2 focus:ring-sky-500/20 focus:border-sky-500 outline-none font-mono"
                      />
                    </div>
                  </div>
                </div>

                {/* Company Seal Upload & Preview */}
                <div className="space-y-1.5 bg-slate-50 p-4 rounded-xl border border-slate-200/60">
                  <label className="text-xs font-bold text-slate-700 block">تصویر مهر شرکت جهت مهر زدن زیر امضاها</label>
                  <div className="flex flex-col sm:flex-row items-center gap-4 mt-2">
                    {companySealUrl ? (
                      <div className="relative w-16 h-16 rounded-lg border border-slate-200 overflow-hidden bg-white shrink-0 shadow-sm flex items-center justify-center p-1">
                        <img src={companySealUrl} alt="Company Seal" className="w-full h-full object-contain" referrerPolicy="no-referrer" />
                        <button
                          type="button"
                          onClick={() => setCompanySealUrl('')}
                          className="absolute -top-1 -right-1 p-0.5 bg-red-600 text-white rounded-full hover:bg-red-700 transition"
                          title="حذف مهر شرکت"
                        >
                          <XCircle size={14} />
                        </button>
                      </div>
                    ) : (
                      <div className="w-16 h-16 rounded-lg border border-dashed border-slate-300 bg-white flex items-center justify-center text-slate-400 shrink-0 text-[10px] font-bold">
                        بدون مهر
                      </div>
                    )}
                    
                    <div className="flex-1 w-full space-y-2">
                      <div className="relative border border-dashed border-slate-350 hover:border-sky-500 rounded-lg py-2 px-3 text-center cursor-pointer bg-white transition">
                        <input
                          type="file"
                          accept="image/*"
                          onChange={async (e: React.ChangeEvent<HTMLInputElement>) => {
                            const file = e.target.files?.[0];
                            if (file) {
                              try {
                                const url = await uploadFile(file);
                                setCompanySealUrl(url);
                              } catch (err: any) {
                                console.error(err);
                                alert(err.message || 'خطا در بارگذاری تصویر مهر');
                              }
                            }
                            if (e.target) e.target.value = '';
                          }}
                          className="absolute inset-0 opacity-0 cursor-pointer w-full h-full z-10"
                        />
                        <span className="text-xs text-sky-600 font-semibold">بارگذاری فایل مهر شرکت</span>
                      </div>
                      <input
                        type="text"
                        placeholder="یا آدرس اینترنتی (URL) مهر را وارد کنید..."
                        value={companySealUrl.startsWith('data:') ? '' : companySealUrl}
                        onChange={(e) => setCompanySealUrl(e.target.value)}
                        className="w-full border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs focus:ring-2 focus:ring-sky-500/20 focus:border-sky-500 outline-none font-mono"
                      />
                    </div>
                  </div>
                </div>

                {/* Name */}
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-slate-500">نام رسمی شخصیت حقوقی *</label>
                  <input
                    type="text"
                    required
                    value={companyName}
                    onChange={(e) => setCompanyName(e.target.value)}
                    className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-sky-500/20 focus:border-sky-500 outline-none"
                  />
                </div>

                {/* Registration */}
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-slate-500">شماره ثبت شرکت</label>
                  <input
                    type="text"
                    value={registrationNumber}
                    onChange={(e) => setRegistrationNumber(e.target.value)}
                    className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-sky-500/20 focus:border-sky-500 outline-none font-mono text-left"
                  />
                </div>

                {/* National ID */}
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-slate-500">شناسه ملی حقوقی</label>
                  <input
                    type="text"
                    value={nationalId}
                    onChange={(e) => setNationalId(e.target.value)}
                    className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-sky-500/20 focus:border-sky-500 outline-none font-mono text-left"
                  />
                </div>

                {/* Phone */}
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-slate-500">شماره تلفن دفتر مرکزی *</label>
                  <input
                    type="text"
                    required
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-sky-500/20 focus:border-sky-500 outline-none font-mono text-left"
                  />
                </div>

                {/* Email */}
                <div className="space-y-1.5 md:col-span-2">
                  <label className="text-xs font-semibold text-slate-500">پست الکترونیکی عمومی *</label>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-sky-500/20 focus:border-sky-500 outline-none font-mono text-left"
                  />
                </div>

                {/* Website — printed in bold in the proforma's footer. */}
                <div className="space-y-1.5 md:col-span-2">
                  <label className="text-xs font-semibold text-slate-500">وب‌سایت شرکت</label>
                  <input
                    type="text"
                    value={website}
                    onChange={(e) => setWebsite(e.target.value)}
                    placeholder="www.example.com"
                    className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-sky-500/20 focus:border-sky-500 outline-none font-mono text-left"
                    id="settings-company-website"
                  />
                  <p className="text-[10px] text-slate-400">در پاورقی پیش‌فاکتور چاپ می‌شود.</p>
                </div>

                {/* Address */}
                <div className="space-y-1.5 md:col-span-2">
                  <label className="text-xs font-semibold text-slate-500">آدرس دقیق پستی دفتر مرکزی *</label>
                  <textarea
                    rows={2}
                    required
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-sky-500/20 focus:border-sky-500 outline-none"
                  />
                </div>

                {/* Default Terms & Conditions (شرایط و توضیحات) */}
                <div className="space-y-1.5 md:col-span-2 border-t border-slate-100 pt-4">
                  <label className="text-xs font-bold text-slate-700 block">شرایط و توضیحات (پیش‌فرض پیش‌فاکتورها)</label>
                  <span className="text-[10px] text-slate-400 block mb-1">
                    این متن به صورت خودکار به عنوان شرایط و مفاد عمومی در زمان ساخت پیش‌فاکتور جدید قرار می‌گیرد.
                  </span>
                  <textarea
                    rows={4}
                    value={termsAndConditions}
                    onChange={(e) => setTermsAndConditions(e.target.value)}
                    className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-sky-500/20 focus:border-sky-500 outline-none text-right"
                    placeholder="مفاد عمومی، مدت اعتبار پیشنهاد، شرایط گارانتی و غیره..."
                  />
                </div>

              </div>
            </div>

            {/* Col 2: Variables and advanced document numbering formats settings */}
            <div className="bg-white p-6 rounded-2xl border border-slate-100 shadow-sm space-y-4">
              <div className="flex items-center gap-2 pb-3 border-b border-slate-150 text-slate-800">
                <Sliders size={18} className="text-sky-500" />
                <h3 className="font-bold text-sm">تنظیمات کالا و فرمت‌ها</h3>
              </div>

              <div className="space-y-4">

                {/* Brand display toggle */}
                <div className="p-3 bg-indigo-50/50 rounded-xl border border-indigo-100/80 flex items-start gap-3">
                  <input
                    type="checkbox"
                    id="showProductBrandInDocuments"
                    checked={showProductBrandInDocuments}
                    onChange={(e) => setShowProductBrandInDocuments(e.target.checked)}
                    className="w-4 h-4 text-indigo-600 border-slate-300 rounded focus:ring-indigo-500 mt-0.5 cursor-pointer"
                  />
                  <div className="space-y-0.5">
                    <label htmlFor="showProductBrandInDocuments" className="text-xs font-bold text-slate-800 cursor-pointer">
                      نمایش برند کالا در اسناد و فرم‌ها
                    </label>
                    <p className="text-[10px] text-slate-500 leading-normal">
                      در صورت فعال‌سازی، برند کالاها در پیش‌فاکتور، پکینگ لیست، رسیدهای خدمات پس از فروش و سایر فرم‌های برنامه نمایش داده می‌شود.
                    </p>
                  </div>
                </div>

                {/* Advanced Numbering Formats Header */}
                <div className="pt-2 border-t border-slate-100">
                  <span className="text-xs font-bold text-slate-700 block mb-1.5">فرمت پیشرفته شماره‌گذاری خودکار اسناد (ERP Standard)</span>
                  <p className="text-[10px] text-slate-400 leading-relaxed mb-4 text-justify">
                    با ترکیب متغیرها و کلمات ثابت، سیستم کدگذاری منحصربه‌فرد خود را بسازید. متغیرهای مجاز:
                    <br />
                    <span className="font-mono text-sky-600 bg-sky-50 px-1 py-0.5 rounded inline-block text-left my-1" style={{ direction: 'ltr' }}>
                      {"{YYYY}"} (سال شمسی)، {"{YY}"} (سال دورقمی)، {"{MM}"} (ماه)، {"{DD}"} (روز)، {"{SEQ:3}"} (سریال ۳ رقمی)، {"{PROJECT}"} (پروژه)، {"{TYPE}"} (نوع دریافت/پرداخت)، {"{RAND:5}"} (تصادفی)
                    </span>
                  </p>
                </div>
                {renderFormatField('ساختار کدگذاری پروژه‌ها', projectFormat, setProjectFormat, projectStartSeq, setProjectStartSeq, 'ATA-{YYYY}-{SEQ:3}', { projectCode: 'ATA' })}
                {renderFormatField('ساختار کدگذاری پیش‌فاکتورهای مالی', proformaFormat, setProformaFormat, proformaStartSeq, setProformaStartSeq, 'QT-{PROJECT}-{SEQ:2}', { projectCode: dummyProjectCode })}
                {renderFormatField('ساختار کدگذاری پیش‌فاکتورهای فنی', proformaTechnicalFormat, setProformaTechnicalFormat, proformaStartSeq, setProformaStartSeq, 'QT-TECH-{PROJECT}-{SEQ:2}', { projectCode: dummyProjectCode })}
                {renderFormatField('ساختار کدگذاری پیش‌فاکتورهای خدمات پس از فروش', proformaAfterSalesFormat, setProformaAfterSalesFormat, proformaStartSeq, setProformaStartSeq, 'QT-SERV-{PROJECT}-{SEQ:2}', { projectCode: dummyProjectCode })}
                {renderFormatField('ساختار کدگذاری سفارشات خرید ارزی', poFormat, setPoFormat, poStartSeq, setPoStartSeq, 'PO-{PROJECT}-{SEQ:3}', { projectCode: dummyProjectCode })}
                {renderFormatField('ساختار شماره اسناد دریافت/پرداخت صندوق', transactionFormat, setTransactionFormat, transactionStartSeq, setTransactionStartSeq, 'TR-{TYPE}-{YYYY}{MM}-{SEQ:3}', { transactionType: 'دریافت' })}
                {renderFormatField('ساختار پیش‌فرض کدهای کالا و تجهیزات', productFormat, setProductFormat, productStartSeq, setProductStartSeq, 'EQ-{RAND:5}', { category: 'CAT' })}
                {renderFormatField('ساختار شماره‌گذاری پکینگ لیست‌ها', packingListFormat, setPackingListFormat, packingListStartSeq, setPackingListStartSeq, 'PL-{PROJECT}-{SEQ:3}', { projectCode: dummyProjectCode })}


              </div>
            </div>

          </div>

          {/* Form save footer */}
          <div className="flex justify-between items-center bg-white p-4 rounded-xl border border-slate-100">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setDeleteType('clearData');
                  setDeleteConfirmOpen(true);
                }}
                className="px-4 py-2.5 bg-red-50 hover:bg-red-100 text-red-600 rounded-xl text-sm font-bold transition flex items-center gap-2 border border-red-200"
              >
                <Trash2 size={16} />
                پاکسازی کامل داده‌ها
              </button>
              {isSaved && (
                <span className="text-emerald-600 text-xs font-bold flex items-center gap-1.5 animate-bounce-short">
                  <CheckCircle2 size={16} />
                  تنظیمات با موفقیت در فضای ابری محلی (LocalStorage) ذخیره شد.
                </span>
              )}
            </div>
            <button
              type="submit"
              className="px-6 py-2.5 bg-sky-500 hover:bg-sky-600 text-white rounded-xl text-sm font-bold transition shadow-lg shadow-sky-500/15 flex items-center gap-2"
            >
              <Save size={16} />
              ذخیره کل پیکربندی
            </button>
          </div>
        </form>
      ) : (
        /* Dynamic Custom Fields Tab contents */
        userRole !== 'admin' ? (
          /* Locked State for non-admin */
          <div className="bg-amber-50 border border-amber-200 rounded-2xl p-8 text-center space-y-4 animate-fade-in">
            <div className="w-14 h-14 bg-amber-100 rounded-full flex items-center justify-center mx-auto text-amber-600">
              <Lock size={28} />
            </div>
            <div className="space-y-1.5">
              <h3 className="text-lg font-bold text-slate-900">عدم دسترسی به تنظیمات فیلدهای سفارشی</h3>
              <p className="text-slate-500 text-xs max-w-md mx-auto leading-relaxed">
                تعریف، تغییر یا حذف ساختار فیلدهای سفارشی ماژول‌ها فقط برای کاربران با نقش <span className="font-bold text-slate-800">مدیر سیستم</span> مجاز است. شما با نقش کاربر عادی وارد شده‌اید.
              </p>
            </div>
            {changeRole && (
              <button
                type="button"
                onClick={() => changeRole('admin')}
                className="px-4 py-2 bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold rounded-lg transition shadow-md shadow-amber-500/10"
              >
                شبیه‌سازی و ورود با نقش مدیر سیستم
              </button>
            )}
          </div>
        ) : activeTab === 'customFields' ? (
          /* Authorized Custom Fields Designer */
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 animate-fade-in">
            
            {/* Sidebar module selector */}
            <div className="bg-white p-5 rounded-2xl border border-slate-100 shadow-sm space-y-3">
              <h3 className="font-bold text-slate-800 text-sm border-b border-slate-100 pb-2.5">انتخاب ماژول هدف</h3>
              <p className="text-slate-400 text-[11px]">ماژولی که مایل به مدیریت فیلدهای سفارشی آن هستید را انتخاب کنید:</p>
              
              <div className="space-y-1 pt-1">
                {modulesList.map((m) => {
                  const count = currentFields.filter(f => f.module === m.id).length;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setSelectedModule(m.id)}
                      className={`w-full flex justify-between items-center px-3.5 py-2.5 rounded-lg text-xs font-bold transition ${
                        selectedModule === m.id
                          ? 'bg-sky-500 text-white shadow-md shadow-sky-500/10'
                          : 'bg-slate-50 text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      <span>{m.name}</span>
                      <span className={`px-1.5 py-0.5 rounded-full text-[10px] ${selectedModule === m.id ? 'bg-sky-600 text-white' : 'bg-slate-200 text-slate-600'}`}>
                        {count} فیلد
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Custom Field designer workspace */}
            <div className="lg:col-span-2 space-y-6">
              
              {/* Add Custom Field Form */}
              <div className="bg-white p-6 rounded-2xl border border-slate-100 shadow-sm">
                <div className="flex items-center gap-2 pb-3.5 border-b border-slate-100 mb-4 text-slate-800">
                  <Plus size={18} className="text-emerald-500" />
                  <h3 className="font-bold text-sm">
                    تعریف فیلد جدید برای ماژول «{modulesList.find(m => m.id === selectedModule)?.name}»
                  </h3>
                </div>

                <form onSubmit={handleAddCustomField} className="space-y-4">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    
                    {/* Field Label / Name */}
                    <div className="space-y-1.5">
                      <label className="text-xs font-semibold text-slate-500">عنوان فیلد (نام نمایشی) *</label>
                      <input
                        type="text"
                        required
                        value={newFieldName}
                        onChange={(e) => setNewFieldName(e.target.value)}
                        placeholder="مثال: برند موتور، تاریخ ترخیص، کد فنی قطعه"
                        className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-sky-500/20 focus:border-sky-500 outline-none text-right"
                      />
                    </div>

                    {/* Field Type */}
                    <div className="space-y-1.5">
                      <label className="text-xs font-semibold text-slate-500">نوع فیلد ورودی *</label>
                      <select
                        value={newFieldType}
                        onChange={(e) => {
                          setNewFieldType(e.target.value as any);
                          setNewFieldUseSeparator(false);
                          setNewFieldOptions('');
                        }}
                        className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm bg-white focus:ring-2 focus:ring-sky-500/20 focus:border-sky-500 outline-none text-right"
                      >
                        <option value="text">متن کوتاه (یک خطی)</option>
                        <option value="textarea">متن بلند (چند خطی)</option>
                        <option value="number">عددی (با قابلیت فیلترینگ)</option>
                        <option value="select">لیست بازشو (گزینه‌ای)</option>
                        <option value="date">تاریخ شمسی (Shamsi Calendar)</option>
                        <option value="file">پیوست فایل (تصویر یا سند فنی)</option>
                        <option value="boolean">بله / خیر (چک‌باکس)</option>
                      </select>
                    </div>

                    {/* Conditional Select options config */}
                    {newFieldType === 'select' && (
                      <div className="space-y-1.5 md:col-span-2 bg-slate-50 p-4 rounded-xl border border-slate-150">
                        <label className="text-xs font-bold text-slate-700 block mb-1">
                          تعریف آیتم‌های لیست بازشو *
                        </label>
                        <p className="text-[10px] text-slate-400 mb-2 leading-relaxed">
                          آیتم‌هایی که کاربر نهایی در فرم قادر به انتخاب آنهاست را تعریف کنید. <strong>هر گزینه را در یک خط جداگانه بنویسید.</strong>
                        </p>
                        <textarea
                          rows={4}
                          required
                          value={newFieldOptions}
                          onChange={(e) => setNewFieldOptions(e.target.value)}
                          placeholder="مثال:&#10;آلمان&#10;ژاپن&#10;ایتالیا&#10;سوئیس"
                          className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-sky-500/20 focus:border-sky-500 outline-none text-right font-mono"
                        />
                      </div>
                    )}

                    {/* Numeric special options */}
                    {newFieldType === 'number' && (
                      <div className="space-y-1.5 md:col-span-2 bg-slate-50 p-3 rounded-xl border border-slate-150 flex items-center gap-2">
                        <input
                          id="newFieldUseSeparator"
                          type="checkbox"
                          checked={newFieldUseSeparator}
                          onChange={(e) => setNewFieldUseSeparator(e.target.checked)}
                          className="w-4 h-4 text-sky-600 border-slate-300 rounded focus:ring-sky-500 cursor-pointer"
                        />
                        <label htmlFor="newFieldUseSeparator" className="text-xs font-semibold text-slate-700 cursor-pointer select-none">
                          فعال‌سازی جداکننده سه رقمی برای مبالغ و مقادیر عددی
                        </label>
                      </div>
                    )}

                    {/* Field Required */}
                    <div className="space-y-1.5 md:col-span-2 flex items-center gap-2 pt-2">
                      <input
                        id="newFieldRequired"
                        type="checkbox"
                        checked={newFieldRequired}
                        onChange={(e) => setNewFieldRequired(e.target.checked)}
                        className="w-4 h-4 text-sky-600 border-slate-300 rounded focus:ring-sky-500 cursor-pointer"
                      />
                      <label htmlFor="newFieldRequired" className="text-xs font-semibold text-slate-700 cursor-pointer select-none">
                        این فیلد اجباری است و تکمیل آن برای ثبت الزامی است (*)
                      </label>
                    </div>

                  </div>

                  <div className="flex justify-end pt-2">
                    <button
                      type="submit"
                      className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-semibold flex items-center gap-1.5 transition shadow-sm"
                    >
                      <Plus size={14} />
                      ثبت و اضافه کردن فیلد سفارشی
                    </button>
                  </div>
                </form>
              </div>

              {/* Fields List Table */}
              <div className="bg-white rounded-2xl border border-slate-100 shadow-sm overflow-hidden p-6 space-y-4">
                <h4 className="font-bold text-slate-800 text-xs border-b border-slate-100 pb-2">فیلدهای تعریف شده فعلی ({filteredFields.length} فیلد)</h4>
                
                {filteredFields.length === 0 ? (
                  <div className="text-center py-8 text-slate-400 text-xs">
                    هیچ فیلد سفارشی برای این ماژول تعریف نشده است.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-right text-xs divide-y divide-slate-150">
                      <thead>
                        <tr className="text-slate-400 font-semibold bg-slate-50">
                          <th className="py-2.5 px-3">نام فیلد (برچسب)</th>
                          <th className="py-2.5 px-3">نوع فیلد</th>
                          <th className="py-2.5 px-3">وضعیت اعتبار سنجی</th>
                          <th className="py-2.5 px-3 text-left">عملیات</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {filteredFields.map((field) => (
                          <tr key={field.id} className="hover:bg-slate-50/50">
                            <td className="py-3 px-3 font-bold text-slate-800">{field.name}</td>
                            <td className="py-3 px-3">
                              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-sky-50 text-sky-700 text-[10px] font-semibold">
                                {field.type === 'text' && 'متن کوتاه'}
                                {field.type === 'textarea' && 'متن بلند'}
                                {field.type === 'number' && `عددی ${field.useSeparator ? '(با جداکننده هزارگان)' : ''}`}
                                {field.type === 'select' && `لیست بازشو (${field.options?.length || 0} گزینه)`}
                                {field.type === 'date' && 'تاریخ شمسی'}
                                {field.type === 'file' && 'پیوست فایل'}
                                {field.type === 'boolean' && 'بله/خیر (چک‌باکس)'}
                              </span>
                            </td>
                            <td className="py-3 px-3">
                              {field.required ? (
                                <span className="inline-flex px-2 py-0.5 rounded bg-rose-50 text-rose-600 text-[10px] font-bold">
                                  اجباری (*)
                                </span>
                              ) : (
                                <span className="inline-flex px-2 py-0.5 rounded bg-slate-100 text-slate-500 text-[10px]">
                                  اختیاری
                                </span>
                              )}
                            </td>
                            <td className="py-3 px-3 text-left">
                              <button
                                type="button"
                                onClick={() => handleDeleteCustomField(field.id)}
                                className="p-1 text-rose-500 hover:text-rose-700 hover:bg-rose-50 rounded transition"
                                title="حذف فیلد سفارشی"
                              >
                                <Trash2 size={15} />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

              </div>

            </div>

          </div>
        ) : activeTab === 'dropdowns' ? (
          /* Dropdowns Tab */
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 animate-fade-in text-right" dir="rtl">
            
            {/* Sidebar dropdown selector */}
            <div className="bg-white p-5 rounded-2xl border border-slate-100 shadow-sm space-y-3">
              <h3 className="font-bold text-slate-800 text-sm border-b border-slate-100 pb-2.5">انتخاب لیست بازشو</h3>
              <p className="text-slate-400 text-[11px]">لیستی که مایل به مدیریت آیتم‌های آن هستید را انتخاب کنید:</p>
              
              <div className="space-y-1 pt-1 max-h-[60vh] overflow-y-auto">
                {allowedDropdownKeys.map((key) => {
                  const count = key === 'lossReasons' 
                    ? (settings.lossReasons || []).length 
                    : (settings.dropdownItems[key as keyof ERPSettings['dropdownItems']] || []).length;
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setSelectedDropdownKey(key)}
                      className={`w-full flex justify-between items-center px-3.5 py-2.5 rounded-lg text-xs font-bold transition ${
                        selectedDropdownKey === key
                          ? 'bg-sky-500 text-white shadow-md shadow-sky-500/10'
                          : 'bg-slate-50 text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      <span>{dropdownLabels[key]}</span>
                      <span className={`px-1.5 py-0.5 rounded-full text-[10px] ${selectedDropdownKey === key ? 'bg-sky-600 text-white' : 'bg-slate-200 text-slate-600'}`}>
                        {count} مورد
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* List manager workspace */}
            <div className="lg:col-span-2 space-y-6">
              
              {/* Add Dropdown Item Form */}
              <div className="bg-white p-6 rounded-2xl border border-slate-100 shadow-sm">
                <div className="flex items-center gap-2 pb-3.5 border-b border-slate-100 mb-4 text-slate-800">
                  <Plus size={18} className="text-amber-500" />
                  <h3 className="font-bold text-sm">
                    مدیریت «{dropdownLabels[selectedDropdownKey]}»
                  </h3>
                </div>

                <p className="text-slate-500 text-xs leading-relaxed mb-4">
                  {dropdownDescriptions[selectedDropdownKey]}
                </p>

                <form onSubmit={handleAddDropdownItem} className="flex gap-3 max-w-lg">
                  <input
                    type="text"
                    required
                    placeholder="عنوان آیتم جدید را وارد کنید..."
                    value={newDropdownItem}
                    onChange={(e) => setNewDropdownItem(e.target.value)}
                    className="flex-1 border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500/20 focus:border-sky-500 text-right"
                  />
                  <button
                    type="submit"
                    className="px-5 py-2 bg-sky-500 hover:bg-sky-600 text-white rounded-lg text-xs font-semibold flex items-center gap-1.5 transition shadow-sm"
                  >
                    <Plus size={14} />
                    افزودن به لیست
                  </button>
                </form>
              </div>

              {/*
                Only for the product taxonomy. It is the one list whose entries
                are copied onto records — a project status or a unit is read
                back through a picker, but a product's category is a string on
                the row, so two spellings are two categories in every report.
              */}
              {selectedDropdownKey === 'categories' && (
                <CategoryMergePanel
                  known={settings.dropdownItems.categories || []}
                  onMerged={(removed) => {
                    // The server removed it inside the merge transaction, so
                    // this only brings the local copy into step — posting the
                    // document again would race with what was just written.
                    if (!removed) return;
                    applyServerSettings({
                      dropdownItems: {
                        ...settings.dropdownItems,
                        categories: (settings.dropdownItems.categories || [])
                          .filter((c) => c !== removed),
                      },
                    });
                  }}
                />
              )}

              {/* Items List Table */}
              <div className="bg-white rounded-2xl border border-slate-100 shadow-sm overflow-hidden p-6 space-y-4">
                <h4 className="font-bold text-slate-800 text-xs border-b border-slate-100 pb-2">
                  آیتم‌های تعریف شده فعلی ({selectedDropdownKey === 'lossReasons' ? (settings.lossReasons || []).length : (settings.dropdownItems[selectedDropdownKey as keyof ERPSettings['dropdownItems']] || []).length} مورد)
                </h4>
                
                <div className="border border-slate-150 rounded-xl overflow-hidden max-w-2xl bg-slate-50/50">
                  <table className="w-full text-right border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-150 text-slate-500 font-bold">
                        <th className="py-3 px-4 w-16">ردیف</th>
                        <th className="py-3 px-4">عنوان آیتم</th>
                        <th className="py-3 px-4 text-left w-32">عملیات</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 bg-white">
                      {(selectedDropdownKey === 'lossReasons' ? (settings.lossReasons || []) : (settings.dropdownItems[selectedDropdownKey as keyof ERPSettings['dropdownItems']] || [])).map((item, idx) => {
                        const isEditing = editingDropdownIndex === idx;
                        const itemsCount = (selectedDropdownKey === 'lossReasons' ? (settings.lossReasons || []) : (settings.dropdownItems[selectedDropdownKey as keyof ERPSettings['dropdownItems']] || [])).length;
                        return (
                          <tr key={idx} className="hover:bg-slate-50/50 transition">
                            <td className="py-3 px-4 font-mono text-slate-400">{idx + 1}</td>
                            <td className="py-3 px-4 font-semibold text-slate-800">
                              {isEditing ? (
                                <input
                                  type="text"
                                  value={editingDropdownValue}
                                  onChange={(e) => setEditingDropdownValue(e.target.value)}
                                  className="w-full max-w-md border border-slate-300 rounded px-2.5 py-1 text-xs focus:ring-1 focus:ring-sky-500 focus:border-sky-500 outline-none text-right font-semibold bg-white"
                                  autoFocus
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      handleSaveDropdownEdit(idx);
                                    } else if (e.key === 'Escape') {
                                      setEditingDropdownIndex(null);
                                    }
                                  }}
                                />
                              ) : (
                                item
                              )}
                            </td>
                            <td className="py-3 px-4 text-left">
                              <div className="flex items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  disabled={idx === 0}
                                  onClick={() => handleMoveDropdownItem(idx, 'up')}
                                  className={`p-1 rounded transition ${idx === 0 ? 'text-slate-200 cursor-not-allowed' : 'text-slate-400 hover:text-slate-600 hover:bg-slate-100'}`}
                                  title="انتقال به بالا"
                                >
                                  <ArrowUp size={14} />
                                </button>
                                <button
                                  type="button"
                                  disabled={idx === itemsCount - 1}
                                  onClick={() => handleMoveDropdownItem(idx, 'down')}
                                  className={`p-1 rounded transition ${idx === itemsCount - 1 ? 'text-slate-200 cursor-not-allowed' : 'text-slate-400 hover:text-slate-600 hover:bg-slate-100'}`}
                                  title="انتقال به پایین"
                                >
                                  <ArrowDown size={14} />
                                </button>

                                {isEditing ? (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => handleSaveDropdownEdit(idx)}
                                      className="p-1 rounded text-emerald-500 hover:text-emerald-700 hover:bg-emerald-50 transition"
                                      title="ذخیره"
                                    >
                                      <Check size={14} />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setEditingDropdownIndex(null)}
                                      className="p-1 rounded text-rose-500 hover:text-rose-700 hover:bg-rose-50 transition"
                                      title="انصراف"
                                    >
                                      <XCircle size={14} />
                                    </button>
                                  </>
                                ) : (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setEditingDropdownIndex(idx);
                                        setEditingDropdownValue(item);
                                      }}
                                      className="p-1 rounded text-slate-400 hover:text-sky-600 hover:bg-sky-50 transition"
                                      title="ویرایش"
                                    >
                                      <Edit2 size={14} />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleDeleteDropdownItem(item)}
                                      className="p-1 rounded text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition"
                                      title="حذف"
                                    >
                                      <Trash2 size={14} />
                                    </button>
                                  </>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                      {(selectedDropdownKey === 'lossReasons' ? (settings.lossReasons || []) : (settings.dropdownItems[selectedDropdownKey as keyof ERPSettings['dropdownItems']] || [])).length === 0 && (
                        <tr>
                          <td colSpan={3} className="text-center py-6 text-slate-400 bg-white">
                            هیچ آیتمی در این لیست تعریف نشده است.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

            </div>

          </div>
        ) : activeTab === 'activityCategories' ? (
          /* Activity Categories & System Categories Tab */
          <div className="space-y-6">
            {/* Custom Activity Categories Card */}
            <div className="bg-white rounded-2xl border border-slate-100 shadow-sm overflow-hidden p-6 space-y-6">
              <div className="flex items-center gap-2 pb-3 border-b border-slate-150 text-slate-800">
                <Sliders size={18} className="text-sky-500" />
                <h3 className="font-bold text-sm">۱. دسته‌بندی‌های اختصاصی فعالیت پروژه</h3>
              </div>
              
              <p className="text-slate-500 text-xs leading-relaxed">
                دسته‌بندی‌های مشخص‌شده در این بخش، ساختار ثبت فعالیت‌های روزانه، گزارش کار، تماس‌ها و ارجاعات همکاران در هر پروژه را تشکیل می‌دهند. کاربران برای هر پروژه فقط قادر به ثبت فعالیت در این دسته‌های مشخص خواهند بود و از ایجاد دسته‌بندی تکراری و متفرقه ممانعت به عمل می‌آید.
              </p>

              <form onSubmit={handleAddCategory} className="flex gap-3 max-w-lg">
                <input
                  type="text"
                  placeholder="مثال: پیگیری استعلام قیمت، تست فنی کارگاهی، ارسال مدارک نهایی"
                  value={newCategoryName}
                  onChange={(e) => setNewCategoryName(e.target.value)}
                  required
                  className="flex-1 border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500/20 focus:border-sky-500 text-right"
                />
                <button
                  type="submit"
                  className="px-4 py-2 bg-sky-500 hover:bg-sky-600 text-white rounded-lg text-xs font-semibold flex items-center gap-1.5 transition"
                >
                  <Plus size={14} />
                  افزودن دسته‌بندی جدید
                </button>
              </form>

              {/* Desktop View */}
              <div className="hidden md:block border border-slate-150 rounded-xl overflow-hidden max-w-2xl bg-slate-50/50">
                <table className="w-full text-right border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-150 text-slate-500 font-bold">
                      <th className="py-3 px-4">ردیف</th>
                      <th className="py-3 px-4">نام دسته‌بندی فعالیت</th>
                      <th className="py-3 px-4">مسئول (تایید کننده اقدامات)</th>
                      <th className="py-3 px-4">وضعیت استفاده در پروژه‌ها</th>
                      <th className="py-3 px-4 text-left">عملیات</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(settings.activityCategories || []).map((cat, idx) => {
                      const usedIn = categoryUsage[cat.id] ?? 0;
                      const isUsed = usedIn > 0;
                      const isRenaming = renamingCategoryId === cat.id;
                      return (
                        <tr key={cat.id} className="hover:bg-white transition bg-white/40">
                          <td className="py-3 px-4 font-mono text-slate-400">{idx + 1}</td>
                          <td className="py-3 px-4 font-semibold text-slate-800">
                            {/*
                              Renamable whatever its usage. The new wording
                              follows into every project already using it — the
                              name is stored on each group so history survives a
                              category being removed, and leaving those behind
                              would make the two disagree for good.
                            */}
                            {isRenaming ? (
                              <div className="flex items-center gap-1">
                                <input
                                  type="text"
                                  autoFocus
                                  value={renamingCategoryName}
                                  onChange={(e) => setRenamingCategoryName(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') void handleRenameCategory(cat.id);
                                    if (e.key === 'Escape') setRenamingCategoryId(null);
                                  }}
                                  className="flex-1 border border-sky-300 rounded px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-sky-500 text-right"
                                />
                                <button
                                  type="button"
                                  onClick={() => void handleRenameCategory(cat.id)}
                                  className="p-1 rounded text-emerald-600 hover:bg-emerald-50"
                                  title="ذخیره نام"
                                >
                                  <Check size={14} />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setRenamingCategoryId(null)}
                                  className="p-1 rounded text-slate-400 hover:bg-slate-100"
                                  title="انصراف"
                                >
                                  <X size={14} />
                                </button>
                              </div>
                            ) : (
                              <span className="flex items-center gap-1.5">
                                {cat.name}
                                <button
                                  type="button"
                                  onClick={() => {
                                    setRenamingCategoryId(cat.id);
                                    setRenamingCategoryName(cat.name);
                                  }}
                                  className="p-1 rounded text-slate-400 hover:text-sky-600 hover:bg-sky-50"
                                  title="ویرایش نام دسته‌بندی"
                                >
                                  <Edit2 size={12} />
                                </button>
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-4">
                            <select
                              className="bg-slate-50 border border-slate-200 text-slate-700 text-xs rounded-lg px-2 py-1 outline-none focus:border-sky-500 bg-white"
                              value={cat.responsibleUserId || ''}
                              onChange={(e) => {
                                const updatedCats = (settings.activityCategories || []).map(c => 
                                  c.id === cat.id ? { ...c, responsibleUserId: e.target.value } : c
                                );
                                updateSettings({ ...settings, activityCategories: updatedCats });
                              }}
                            >
                              <option value="">بدون مسئول خاص</option>
                              {users?.map(u => (
                                <option key={u.id} value={u.fullName}>{u.fullName}</option>
                              ))}
                            </select>
                          </td>
                          <td className="py-3 px-4">
                            {isUsed ? (
                              <span className="text-amber-600 bg-amber-50 px-2 py-0.5 rounded-full font-bold text-[10px]">
                                در {usedIn.toLocaleString('fa-IR')} پروژه (غیرقابل حذف)
                              </span>
                            ) : (
                              <span className="text-slate-400 font-medium">بدون استفاده</span>
                            )}
                          </td>
                          <td className="py-3 px-4 text-left">
                            <button
                              type="button"
                              onClick={() => handleDeleteCategory(cat.id, cat.name)}
                              disabled={isUsed}
                              className={`p-1 rounded transition ${
                                isUsed 
                                  ? 'text-slate-300 cursor-not-allowed bg-slate-50' 
                                  : 'text-rose-500 hover:text-rose-700 hover:bg-rose-50'
                              }`}
                              title={isUsed ? 'این دسته‌بندی در پروژه‌ها استفاده شده و قابل حذف نیست.' : 'حذف دسته‌بندی'}
                            >
                              <Trash2 size={15} />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                    {(settings.activityCategories || []).length === 0 && (
                      <tr>
                        <td colSpan={5} className="text-center py-6 text-slate-400 bg-white">
                          هیچ دسته‌بندی فعالیتی تعریف نشده است. لطفاً حداقل یک مورد را بیفزایید.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              {/* Mobile View */}
              <div className="md:hidden space-y-4">
                {(settings.activityCategories || []).map((cat, idx) => {
                  const usedIn = categoryUsage[cat.id] ?? 0;
                  const isUsed = usedIn > 0;
                  const isRenaming = renamingCategoryId === cat.id;
                  return (
                    <div key={`mob-${cat.id}`} className="bg-white rounded-xl border border-slate-200 p-4 space-y-4 shadow-sm relative">
                      <div className="flex items-start justify-between">
                        <div className="space-y-1 flex-1 min-w-0">
                          <span className="text-slate-400 font-mono text-[10px]">ردیف {idx + 1}</span>
                          {isRenaming ? (
                            <div className="flex items-center gap-1">
                              <input
                                type="text"
                                autoFocus
                                value={renamingCategoryName}
                                onChange={(e) => setRenamingCategoryName(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') void handleRenameCategory(cat.id);
                                  if (e.key === 'Escape') setRenamingCategoryId(null);
                                }}
                                className="flex-1 border border-sky-300 rounded px-2 py-1 text-sm focus:outline-none focus:ring-1 focus:ring-sky-500 text-right"
                              />
                              <button
                                type="button"
                                onClick={() => void handleRenameCategory(cat.id)}
                                className="p-1 rounded text-emerald-600 hover:bg-emerald-50"
                              >
                                <Check size={14} />
                              </button>
                              <button
                                type="button"
                                onClick={() => setRenamingCategoryId(null)}
                                className="p-1 rounded text-slate-400 hover:bg-slate-100"
                              >
                                <X size={14} />
                              </button>
                            </div>
                          ) : (
                            <h4 className="font-bold text-slate-800 text-sm flex items-center gap-1.5">
                              {cat.name}
                              <button
                                type="button"
                                onClick={() => {
                                  setRenamingCategoryId(cat.id);
                                  setRenamingCategoryName(cat.name);
                                }}
                                className="p-1 rounded text-slate-400 hover:text-sky-600 hover:bg-sky-50"
                                title="ویرایش نام دسته‌بندی"
                              >
                                <Edit2 size={12} />
                              </button>
                            </h4>
                          )}
                          {isUsed && (
                            <span className="inline-block text-amber-600 bg-amber-50 px-2 py-0.5 rounded-full font-bold text-[10px]">
                              در {usedIn.toLocaleString('fa-IR')} پروژه (غیرقابل حذف)
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => handleDeleteCategory(cat.id, cat.name)}
                          disabled={isUsed}
                          className={`p-1.5 rounded-lg transition ${
                            isUsed 
                              ? 'text-slate-300 cursor-not-allowed bg-slate-50' 
                              : 'text-rose-500 hover:text-rose-700 hover:bg-rose-50'
                          }`}
                          title={isUsed ? 'این دسته‌بندی در پروژه‌ها استفاده شده و قابل حذف نیست.' : 'حذف دسته‌بندی'}
                        >
                          <Trash2 size={16} />
                        </button>
                      </div>

                      <div className="grid grid-cols-1 gap-3">
                        <div>
                          <span className="text-xs text-slate-500 block mb-1 font-semibold">مسئول (تایید کننده اقدامات)</span>
                          <select
                            className="w-full bg-slate-50 border border-slate-200 text-slate-700 text-xs rounded-lg px-3 py-2 outline-none focus:border-sky-500 bg-white"
                            value={cat.responsibleUserId || ''}
                            onChange={(e) => {
                              const updatedCats = (settings.activityCategories || []).map(c => 
                                c.id === cat.id ? { ...c, responsibleUserId: e.target.value } : c
                              );
                              updateSettings({ ...settings, activityCategories: updatedCats });
                            }}
                          >
                            <option value="">بدون مسئول خاص</option>
                            {users?.map(u => (
                              <option key={u.id} value={u.fullName}>{u.fullName}</option>
                            ))}
                          </select>
                        </div>

                        <div className="flex items-center justify-between bg-slate-50 p-2 rounded-lg border border-slate-100">
                          <span className="text-xs text-slate-500 font-semibold">وضعیت</span>
                          {isUsed ? (
                            <span className="text-amber-600 bg-amber-100 px-2.5 py-1 rounded-md font-bold text-[10px]">
                              استفاده شده
                            </span>
                          ) : (
                            <span className="text-slate-400 font-medium text-[10px]">بدون استفاده</span>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
                {(settings.activityCategories || []).length === 0 && (
                  <div className="text-center py-6 text-slate-400 bg-white border border-slate-200 rounded-xl text-xs font-medium">
                    هیچ دسته‌بندی فعالیتی تعریف نشده است. لطفاً حداقل یک مورد را بیفزایید.
                  </div>
                )}
              </div>
            </div>

            {/* System Categories Card */}
            <div className="bg-white rounded-2xl border border-slate-100 shadow-sm overflow-hidden p-6 space-y-6">
              <div className="flex items-center gap-2 pb-3 border-b border-slate-150 text-slate-800">
                <UserCog size={18} className="text-indigo-500" />
                <h3 className="font-bold text-sm">۲. دسته‌بندی‌های سیستمی نرم‌افزار (مسئولین ماژول‌ها)</h3>
              </div>
              
              <p className="text-slate-500 text-xs leading-relaxed">
                این دسته‌بندی‌ها به صورت پیش‌فرض در هسته سیستم تعریف شده‌اند و فرآیندهای اصلی نرم‌افزار را پوشش می‌دهند. با تعیین مسئول برای هر کدام، اعلان‌ها و وظایف خودکار آن ماژول به شخص مشخص شده ارجاع داده خواهد شد.
              </p>

              {/* Desktop View */}
              <div className="hidden md:block border border-slate-150 rounded-xl overflow-hidden max-w-2xl bg-slate-50/50">
                <table className="w-full text-right border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-150 text-slate-500 font-bold">
                      <th className="py-3 px-4">ردیف</th>
                      <th className="py-3 px-4">نام دسته‌بندی سیستمی</th>
                      <th className="py-3 px-4">توضیحات فرآیند</th>
                      <th className="py-3 px-4">نوع</th>
                      <th className="py-3 px-4">مسئول (دریافت‌کننده ارجاعات و اعلان‌ها)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {RESPONSIBLE_MODULES.map((mod, idx) => {
                      return (
                        <tr key={mod.id} className="hover:bg-white transition bg-white/40">
                          <td className="py-3 px-4 font-mono text-slate-400">{idx + 1}</td>
                          <td className="py-3 px-4 font-semibold text-slate-800">{mod.name}</td>
                          <td className="py-3 px-4 text-slate-500">{mod.description}</td>
                          <td className="py-3 px-4">
                            <span className="text-indigo-600 bg-indigo-50 px-2 py-0.5 rounded-full font-bold text-[10px]">
                              سیستمی
                            </span>
                          </td>
                          <td className="py-3 px-4">
                            <select
                              value={settings.moduleResponsibles?.[mod.id] || ''}
                              onChange={(e) => {
                                updateSettings({
                                  ...settings,
                                  moduleResponsibles: {
                                    ...(settings.moduleResponsibles || {}),
                                    [mod.id]: e.target.value
                                  }
                                });
                              }}
                              className="bg-slate-50 border border-slate-200 text-slate-700 text-xs rounded-lg px-2 py-1 outline-none focus:border-indigo-500 bg-white"
                            >
                              <option value="">بدون مسئول مشخص</option>
                              {users.map(u => (
                                <option key={u.id} value={u.fullName}>
                                  {u.fullName}{u.position ? ` — ${u.position}` : ''}
                                </option>
                              ))}
                            </select>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Mobile View */}
              <div className="md:hidden space-y-4">
                {RESPONSIBLE_MODULES.map((mod, idx) => {
                  return (
                    <div key={`sys-mob-${mod.id}`} className="bg-white rounded-xl border border-slate-200 p-4 space-y-4 shadow-sm relative">
                      <div className="flex items-start justify-between">
                        <div className="space-y-1">
                          <span className="text-slate-400 font-mono text-[10px]">ردیف {idx + 1}</span>
                          <h4 className="font-bold text-slate-800 text-sm">{mod.name}</h4>
                          <p className="text-[11px] text-slate-500">{mod.description}</p>
                        </div>
                        <span className="text-indigo-600 bg-indigo-50 px-2 py-0.5 rounded-full font-bold text-[9px]">
                          سیستمی
                        </span>
                      </div>

                      <div className="grid grid-cols-1 gap-3">
                        <div>
                          <span className="text-xs text-slate-500 block mb-1 font-semibold">مسئول (دریافت‌کننده ارجاعات و اعلان‌ها)</span>
                          <select
                            value={settings.moduleResponsibles?.[mod.id] || ''}
                            onChange={(e) => {
                              updateSettings({
                                ...settings,
                                moduleResponsibles: {
                                  ...(settings.moduleResponsibles || {}),
                                  [mod.id]: e.target.value
                                }
                              });
                            }}
                            className="w-full bg-slate-50 border border-slate-200 text-slate-700 text-xs rounded-lg px-3 py-2 outline-none focus:border-indigo-500 bg-white"
                          >
                            <option value="">بدون مسئول مشخص</option>
                            {users.map(u => (
                              <option key={u.id} value={u.fullName}>
                                {u.fullName}{u.position ? ` — ${u.position}` : ''}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        ) : activeTab === 'sidebarOrder' ? (
          /* Sidebar Module Order Tab */
          <div className="bg-white rounded-2xl border border-slate-100 shadow-sm overflow-hidden p-6 space-y-6">
            <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 border-b border-slate-150 pb-4">
              <div className="flex items-center gap-2 text-slate-800">
                <Menu size={18} className="text-sky-500" />
                <div>
                  <h3 className="font-bold text-sm">ترتیب چیدمان منوی سایدبار</h3>
                  <p className="text-slate-400 text-[11px] mt-0.5">ترتیب نمایش ماژول‌ها در سایدبار سمت راست را به سلیقه خود تنظیم کنید.</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  if (confirm('آیا مایلید ترتیب منو به حالت پیش‌فرض سیستم بازگردد؟')) {
                    updateSettings({
                      ...settings,
                      sidebarModuleOrder: [...DEFAULT_MODULE_ORDER]
                    });
                  }
                }}
                className="px-3 py-1.5 text-xs text-rose-600 hover:text-rose-700 hover:bg-rose-50 border border-rose-200 hover:border-rose-300 rounded-lg transition font-semibold"
              >
                بازنشانی به چیدمان پیش‌فرض
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              {(() => {
                /*
                  One catalogue, shared with the sidebar. This tab used to keep
                  its own copy and looked each stored id up in it, so a module
                  the copy had never heard of — messaging — rendered as nothing
                  and could not be moved.
                */
                const ALL_MODULES = SIDEBAR_APP_MODULES.map((m) => ({
                  id: m.id,
                  name: m.name,
                  desc: m.description,
                  icon: MODULE_ICONS[m.id],
                }));

                const currentOrder = (settings.sidebarModuleOrder || []).filter(id => ALL_MODULES.some(m => m.id === id));
                ALL_MODULES.forEach(m => {
                  if (!currentOrder.includes(m.id)) {
                    currentOrder.push(m.id);
                  }
                });

                return currentOrder.map((id, index) => {
                  const mod = ALL_MODULES.find(m => m.id === id);
                  if (!mod) return null;
                  const IconComponent = mod.icon;
                  const isFirst = index === 0;
                  const isLast = index === currentOrder.length - 1;

                  const handleMoveModule = (direction: 'up' | 'down') => {
                    const newOrder = [...currentOrder];
                    const targetIndex = direction === 'up' ? index - 1 : index + 1;
                    if (targetIndex < 0 || targetIndex >= newOrder.length) return;
                    
                    // Swap elements
                    const temp = newOrder[index];
                    newOrder[index] = newOrder[targetIndex];
                    newOrder[targetIndex] = temp;

                    updateSettings({
                      ...settings,
                      sidebarModuleOrder: newOrder
                    });
                  };

                  const handleDragStart = (e: React.DragEvent) => {
                    e.dataTransfer.effectAllowed = 'move';
                    e.dataTransfer.setData('text/plain', index.toString());
                    setDraggedModuleId(id);
                  };

                  const handleDragOver = (e: React.DragEvent) => {
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'move';
                  };

                  const handleDrop = (e: React.DragEvent) => {
                    e.preventDefault();
                    const sourceIndex = parseInt(e.dataTransfer.getData('text/plain'), 10);
                    if (sourceIndex === index || isNaN(sourceIndex)) return;

                    const newOrder = [...currentOrder];
                    const [removed] = newOrder.splice(sourceIndex, 1);
                    newOrder.splice(index, 0, removed);

                    updateSettings({
                      ...settings,
                      sidebarModuleOrder: newOrder
                    });
                    setDraggedModuleId(null);
                  };

                  const handleDragEnd = () => {
                    setDraggedModuleId(null);
                  };

                  const isDragging = draggedModuleId === id;

                  return (
                    <div 
                      key={id} 
                      draggable
                      onDragStart={handleDragStart}
                      onDragOver={handleDragOver}
                      onDrop={handleDrop}
                      onDragEnd={handleDragEnd}
                      className={`flex items-center justify-between p-4 bg-slate-50 border rounded-xl transition duration-150 group cursor-move ${
                        isDragging ? 'opacity-40 border-sky-400 bg-sky-50' : 'border-slate-200/80 hover:border-sky-200 hover:bg-sky-50/10'
                      }`}
                    >
                      <div className="flex items-start gap-3 min-w-0">
                        {/* Drag Handle */}
                        <div className="flex items-center justify-center mt-1 text-slate-300 group-hover:text-sky-500 transition">
                          <GripVertical size={16} />
                        </div>
                        
                        {/* Order Badge */}
                        <div className="flex items-center justify-center w-6 h-6 rounded-lg bg-slate-200/60 group-hover:bg-sky-100 text-[11px] font-extrabold text-slate-500 group-hover:text-sky-700 transition">
                          {index + 1}
                        </div>

                        {/* Module Icon & Info */}
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-1.5">
                            <div className="p-1 rounded-md bg-white border border-slate-200 text-slate-600">
                              <IconComponent size={14} />
                            </div>
                            <span className="text-xs font-bold text-slate-800">{mod.name}</span>
                          </div>
                          <p className="text-[10px] text-slate-400 mt-1 leading-relaxed truncate" title={mod.desc}>
                            {mod.desc}
                          </p>
                        </div>
                      </div>

                      {/* Control Buttons (Fallback for accessibility) */}
                      <div className="flex flex-col gap-1 shrink-0 ml-1 opacity-0 group-hover:opacity-100 transition">
                        <button
                          type="button"
                          disabled={isFirst}
                          onClick={() => handleMoveModule('up')}
                          className={`p-1 rounded-md border transition ${
                            isFirst 
                              ? 'text-slate-300 border-slate-100 bg-slate-50/50 cursor-not-allowed' 
                              : 'text-slate-600 border-slate-200 bg-white hover:bg-sky-50 hover:text-sky-600 hover:border-sky-200'
                          }`}
                          title="انتقال به بالا"
                        >
                          <ArrowUp size={13} />
                        </button>
                        <button
                          type="button"
                          disabled={isLast}
                          onClick={() => handleMoveModule('down')}
                          className={`p-1 rounded-md border transition ${
                            isLast 
                              ? 'text-slate-300 border-slate-100 bg-slate-50/50 cursor-not-allowed' 
                              : 'text-slate-600 border-slate-200 bg-white hover:bg-sky-50 hover:text-sky-600 hover:border-sky-200'
                          }`}
                          title="انتقال به پایین"
                        >
                          <ArrowDown size={13} />
                        </button>
                      </div>
                    </div>
                  );
                });
              })()}
            </div>
          </div>
        ) : activeTab === 'adminNotifications' && userRole === 'admin' && currentUser ? (
          <div className="bg-white rounded-2xl border border-slate-100 shadow-sm overflow-hidden p-6 space-y-6">
            <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 border-b border-slate-150 pb-4">
              <div className="flex items-center gap-2 text-slate-800">
                <Bell size={18} className="text-rose-500" />
                <div>
                  <h3 className="font-bold text-sm">تنظیمات اعلان‌های سیستم (مخصوص مدیر)</h3>
                  <p className="text-slate-400 text-[11px] mt-0.5">مدیریت دریافت اعلان‌های تمام ماژول‌ها و پروژه‌ها</p>
                </div>
              </div>
            </div>

            <div className="space-y-6 max-w-xl">
              <div className="flex items-center justify-between bg-slate-50 p-4 rounded-xl border border-slate-100">
                <div className="space-y-1">
                  <span className="text-sm font-bold text-slate-700 block">دریافت همه اعلان‌ها</span>
                  <span className="text-xs text-slate-500 block">آیا می‌خواهید اعلان تمامی بخش‌ها و پروژه‌ها را دریافت کنید؟</span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const currentPrefs = settings.adminNotificationPreferences || {};
                    const userPrefs = currentPrefs[currentUser.id] || { receiveAll: true, importantProjectIds: [] };
                    
                    updateSettings({
                      ...settings,
                      adminNotificationPreferences: {
                        ...currentPrefs,
                        [currentUser.id]: {
                          ...userPrefs,
                          receiveAll: !userPrefs.receiveAll
                        }
                      }
                    });
                  }}
                  className={`w-12 h-6 rounded-full transition-colors relative ${
                    (settings.adminNotificationPreferences?.[currentUser.id]?.receiveAll ?? true) 
                      ? 'bg-emerald-500' 
                      : 'bg-slate-300'
                  }`}
                >
                  <div className={`absolute top-1/2 -translate-y-1/2 w-4 h-4 rounded-full bg-white shadow-sm transition-all ${
                    (settings.adminNotificationPreferences?.[currentUser.id]?.receiveAll ?? true) 
                      ? 'left-1' 
                      : 'left-7'
                  }`} />
                </button>
              </div>

              {!(settings.adminNotificationPreferences?.[currentUser.id]?.receiveAll ?? true) && (
                <div className="bg-white p-4 rounded-xl border border-slate-100 space-y-4">
                  <div className="space-y-1">
                    <span className="text-sm font-bold text-slate-700 block">پروژه‌های مهم</span>
                    <span className="text-xs text-slate-500 block">در صورتی که دریافت همه اعلان‌ها غیرفعال باشد، فقط اعلان‌های مربوط به پروژه‌های انتخاب شده زیر را دریافت خواهید کرد.</span>
                  </div>
                  
                  {/* Searchable, because only a page of projects is loaded —
                      an already-ticked project outside it stays ticked. */}
                  <input
                    type="text"
                    value={projectPicker.term}
                    onChange={(e) => projectPicker.setTerm(e.target.value)}
                    placeholder="جستجوی پروژه..."
                    className="w-full border border-slate-200 rounded-lg px-3 py-2 text-xs focus:ring-2 focus:ring-sky-500/20 focus:border-sky-500 outline-none text-right"
                  />

                  <div className="space-y-2 mt-4 max-h-[300px] overflow-y-auto pr-2 custom-scrollbar">
                    {projects.map(proj => {
                      const userPrefs = settings.adminNotificationPreferences?.[currentUser.id] || { receiveAll: false, importantProjectIds: [] };
                      const isSelected = userPrefs.importantProjectIds.includes(proj.id);
                      
                      return (
                        <label key={proj.id} className="flex items-center gap-3 p-3 rounded-lg border border-slate-100 hover:bg-slate-50 cursor-pointer transition">
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={(e) => {
                              const newImportant = e.target.checked
                                ? [...userPrefs.importantProjectIds, proj.id]
                                : userPrefs.importantProjectIds.filter(id => id !== proj.id);
                                
                              updateSettings({
                                ...settings,
                                adminNotificationPreferences: {
                                  ...(settings.adminNotificationPreferences || {}),
                                  [currentUser.id]: {
                                    ...userPrefs,
                                    importantProjectIds: newImportant
                                  }
                                }
                              });
                            }}
                            className="rounded text-sky-500 focus:ring-sky-500 w-4 h-4"
                          />
                          <div className="flex-1">
                            <span className="text-sm font-bold text-slate-700 block">{proj.name} ({proj.code})</span>
                            <span className="text-[10px] text-slate-500">{proj.code} - {proj.customerName}</span>
                          </div>
                        </label>
                      );
                    })}
                    {projects.length === 0 && (
                      <div className="text-center p-4 text-xs text-slate-500 bg-slate-50 rounded-lg">
                        هیچ پروژه‌ای در سیستم ثبت نشده است.
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        ) : activeTab === 'deliveryChecklist' ? (
          <div className="bg-white rounded-2xl border border-slate-100 shadow-sm overflow-hidden p-6 space-y-6">
            <div className="flex items-center gap-2 pb-3 border-b border-slate-150 text-slate-800">
              <FileCheck size={18} className="text-emerald-500" />
              <h3 className="font-bold text-sm">چک‌لیست تحویل کالا (الگو)</h3>
            </div>
            
            <p className="text-slate-500 text-xs leading-relaxed">
              در این بخش می‌توانید آیتم‌های پیش‌فرضی که همکاران باید هنگام بسته‌بندی و تحویل کالا بررسی و تیک بزنند را تعریف کنید.
            </p>
            
            <div className="space-y-4 max-w-xl">
              <form 
                onSubmit={(e) => {
                  e.preventDefault();
                  const form = e.currentTarget;
                  const formData = new FormData(form);
                  const text = formData.get('itemText') as string;
                  if (!text.trim()) return;
                  
                  const currentTemplate = settings.deliveryChecklistTemplate || [];
                  const newItem = text.trim();
                  
                  updateSettings({
                    ...settings,
                    deliveryChecklistTemplate: [...currentTemplate, newItem]
                  });
                  form.reset();
                }}
                className="flex gap-2"
              >
                <input 
                  type="text" 
                  name="itemText"
                  required
                  placeholder="آیتم جدید چک‌لیست (مثال: بررسی صحت پلاک مشخصات کالا)"
                  className="flex-1 border border-slate-200 rounded-xl px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-sky-500/20"
                />
                <button 
                  type="submit"
                  className="bg-sky-500 hover:bg-sky-600 text-white rounded-xl px-4 py-2 text-xs font-bold transition flex items-center gap-1 shrink-0"
                >
                  <Plus size={14} />
                  افزودن به الگو
                </button>
              </form>

              <div className="border border-slate-150 rounded-xl overflow-hidden bg-slate-50/30">
                {settings.deliveryChecklistTemplate && settings.deliveryChecklistTemplate.length > 0 ? (
                  <div className="divide-y divide-slate-150">
                    {settings.deliveryChecklistTemplate.map((item, index) => (
                      <div key={index} className="flex items-center justify-between p-3 bg-white text-slate-700 hover:bg-slate-50 transition">
                        <div className="flex items-center gap-3">
                          <span className="text-xs font-mono text-slate-400">{index + 1}.</span>
                          <span className="text-xs font-medium text-slate-700">{item}</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            const updated = settings.deliveryChecklistTemplate.filter((_, idx) => idx !== index);
                            updateSettings({
                              ...settings,
                              deliveryChecklistTemplate: updated
                            });
                          }}
                          className="text-rose-500 hover:text-rose-600 hover:bg-rose-50 p-1.5 rounded-lg transition"
                          title="حذف آیتم"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="p-8 text-center text-xs text-slate-400">
                    آیتمی در چک‌لیست تعریف نشده است. لطفاً آیتم‌های مورد نیاز خود را به الگو اضافه کنید.
                  </div>
                )}
              </div>
            </div>
          </div>
        ) : activeTab === 'auditLog' ? (
          <div className="bg-white rounded-2xl border border-slate-100 shadow-sm overflow-hidden p-6 space-y-6">
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 pb-4 border-b border-slate-150">
              <div className="flex items-center gap-2 text-slate-800">
                <History size={18} className="text-violet-500" />
                <div>
                  <h3 className="font-bold text-sm text-slate-900">دفتر ثبت سوابق و لاگ تغییرات سیستم (System Audit Log)</h3>
                  <p className="text-[11px] text-slate-500 mt-0.5">ثبت و بایگانی تمام اقدامات کاربران به همراه تغییرات فیلدها با فشرده‌سازی فشرده LZW</p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="text-[10px] bg-slate-100 border border-slate-200/80 px-2.5 py-1 rounded font-bold text-slate-600">
                  مجموع لاگ‌های ثبت شده: {auditList.total.toLocaleString('fa-IR')} مورد
                </div>

                {/* Purge controls — system administrator only */}
                {isSystemAdmin && auditList.total > 0 && (
                  <>
                    {isFilterActive && filteredAuditLogs.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setPurgeMode('filtered')}
                        className="text-[10px] font-bold px-2.5 py-1 rounded border border-amber-200 bg-amber-50 text-amber-700 hover:bg-amber-100 transition flex items-center gap-1"
                        title="حذف تنها سوابقی که با فیلترهای فعلی نمایش داده می‌شوند"
                      >
                        <Trash2 size={11} />
                        حذف {filteredAuditLogs.length.toLocaleString('fa-IR')} مورد فیلترشده
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setPurgeMode('all')}
                      className="text-[10px] font-bold px-2.5 py-1 rounded border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100 transition flex items-center gap-1"
                      title="پاک‌سازی کامل دفتر سوابق"
                    >
                      <Trash2 size={11} />
                      پاک‌سازی کل سوابق
                    </button>
                  </>
                )}
              </div>
            </div>

            {!isSystemAdmin && (
              <div className="flex items-start gap-2 bg-slate-50 border border-slate-200 rounded-xl p-3">
                <ShieldAlert size={14} className="text-slate-400 shrink-0 mt-0.5" />
                <p className="text-[11px] text-slate-500 leading-relaxed">
                  حذف سوابق اقدامات تنها در اختیار مدیر ارشد سیستم است.
                </p>
              </div>
            )}

            {/* Filter controls */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-slate-50 p-4 rounded-xl border border-slate-200/50">
              <div className="space-y-1">
                <label className="text-[10px] font-bold text-slate-500">جستجو در توضیحات</label>
                <input
                  type="text"
                  placeholder="جستجوی کلمه کلیدی..."
                  value={logSearch}
                  onChange={(e) => setLogSearch(e.target.value)}
                  className="w-full border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs focus:ring-2 focus:ring-sky-500/20 focus:border-sky-500 outline-none"
                />
              </div>

              <div className="space-y-1">
                <label className="text-[10px] font-bold text-slate-500">فیلتر بخش/ماژول</label>
                <select
                  value={logModuleFilter}
                  onChange={(e) => setLogModuleFilter(e.target.value)}
                  className="w-full border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs focus:ring-2 focus:ring-sky-500/20 focus:border-sky-500 outline-none bg-white font-medium"
                >
                  <option value="all">همه بخش‌ها</option>
                  <option value="مشتریان">مشتریان</option>
                  <option value="پروژه‌ها">پروژه‌ها</option>
                  <option value="کالاها و تجهیزات">کالاها و تجهیزات</option>
                  <option value="تأمین‌کنندگان">تأمین‌کنندگان</option>
                  <option value="پیش‌فاکتورها">پیش‌فاکتورها</option>
                  <option value="فعالیت پروژه‌ها">فعالیت پروژه‌ها</option>
                  <option value="وظایف/پیگیری‌ها">وظایف/پیگیری‌ها</option>
                  <option value="بسته‌بندی و ارسال">بسته‌بندی و ارسال</option>
                  <option value="خدمات پس از فروش">خدمات پس از فروش</option>
                  <option value="ارز و نرخ برابری">ارز و نرخ برابری</option>
                </select>
              </div>

              <div className="space-y-1">
                <label className="text-[10px] font-bold text-slate-500">فیلتر نوع تغییر</label>
                <select
                  value={logActionFilter}
                  onChange={(e) => setLogActionFilter(e.target.value)}
                  className="w-full border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs focus:ring-2 focus:ring-sky-500/20 focus:border-sky-500 outline-none bg-white font-medium"
                >
                  <option value="all">همه تغییرات</option>
                  <option value="CREATE">ایجاد جدید (CREATE)</option>
                  <option value="UPDATE">ویرایش و تغییرات (UPDATE)</option>
                  <option value="DELETE">حذف اطلاعات (DELETE)</option>
                </select>
              </div>
            </div>

            {/* List of Logs */}
            <div className="space-y-3">
              {(() => {
                const filtered = filteredAuditLogs;

                if (filtered.length === 0) {
                  return (
                    <div className="text-center py-12 bg-slate-50 border border-dashed border-slate-200 rounded-xl text-slate-400 text-xs">
                      هیچ لاگ یا سابقه‌ای یافت نشد.
                    </div>
                  );
                }

                // Internal human-readable field comparison helper
                const renderObjectDiff = (compressedBefore?: string, compressedAfter?: string, action?: string) => {
                  let beforeObj: any = null;
                  let afterObj: any = null;

                  if (compressedBefore) {
                    try {
                      const raw = decompressLZW(compressedBefore);
                      beforeObj = raw ? JSON.parse(raw) : null;
                    } catch (e) {
                      console.error("Failed to parse decompressed beforeState:", e);
                    }
                  }

                  if (compressedAfter) {
                    try {
                      const raw = decompressLZW(compressedAfter);
                      afterObj = raw ? JSON.parse(raw) : null;
                    } catch (e) {
                      console.error("Failed to parse decompressed afterState:", e);
                    }
                  }

                  if (!beforeObj && !afterObj) {
                    return (
                      <span className="text-slate-400 text-[10px]">اطلاعات جزئی بیشتری برای این عملیات موجود نیست.</span>
                    );
                  }

                  if (action === 'DELETE' && beforeObj) {
                    return (
                      <div className="bg-rose-50/40 border border-rose-100 rounded-lg p-3 text-xs space-y-2 text-right">
                        <span className="font-bold text-rose-800 flex items-center gap-1.5">
                          <span className="w-1.5 h-1.5 bg-rose-500 rounded-full"></span>
                          مشخصات رکورد حذف شده:
                        </span>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-[11px] bg-white p-2.5 rounded border border-rose-100/50 text-slate-600 font-medium leading-relaxed">
                          {Object.entries(beforeObj)
                            .filter(([_, v]) => v !== null && v !== undefined && typeof v !== 'object')
                            .map(([k, v]) => {
                              const labelMap: Record<string, string> = {
                                name: 'نام', title: 'عنوان', code: 'کد سند', description: 'توضیحات',
                                customerName: 'مشتری', totalAmount: 'مبلغ کل', phone: 'تلفن'
                              };
                              return (
                                <div key={k} className="flex justify-between border-b border-slate-100 pb-1">
                                  <span className="text-slate-400">{labelMap[k] || k}:</span>
                                  <span className="text-slate-700 font-mono" style={{ unicodeBidi: 'plaintext' }}>{String(v)}</span>
                                </div>
                              );
                            })
                          }
                        </div>
                      </div>
                    );
                  }

                  if (action === 'CREATE' && afterObj) {
                    return (
                      <div className="bg-emerald-50/40 border border-emerald-100 rounded-lg p-3 text-xs space-y-2 text-right">
                        <span className="font-bold text-emerald-800 flex items-center gap-1.5">
                          <span className="w-1.5 h-1.5 bg-emerald-500 rounded-full"></span>
                          مشخصات رکورد ثبت شده:
                        </span>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-[11px] bg-white p-2.5 rounded border border-emerald-100/50 text-slate-600 font-medium leading-relaxed">
                          {Object.entries(afterObj)
                            .filter(([_, v]) => v !== null && v !== undefined && typeof v !== 'object')
                            .map(([k, v]) => {
                              const labelMap: Record<string, string> = {
                                name: 'نام', title: 'عنوان', code: 'کد سند', description: 'توضیحات',
                                customerName: 'مشتری', totalAmount: 'مبلغ کل', phone: 'تلفن'
                              };
                              return (
                                <div key={k} className="flex justify-between border-b border-slate-100 pb-1">
                                  <span className="text-slate-400">{labelMap[k] || k}:</span>
                                  <span className="text-slate-700 font-mono" style={{ unicodeBidi: 'plaintext' }}>{String(v)}</span>
                                </div>
                              );
                            })
                          }
                        </div>
                      </div>
                    );
                  }

                  if (action === 'UPDATE' && (beforeObj || afterObj)) {
                    const diffs: { field: string; from: string; to: string }[] = [];
                    const fieldMap: Record<string, string> = {
                      name: 'نام',
                      title: 'عنوان',
                      text: 'متن',
                      status: 'وضعیت',
                      description: 'توضیحات',
                      phone: 'تلفن',
                      email: 'ایمیل',
                      address: 'آدرس',
                      industry: 'صنعت',
                      financialContact: 'رابط مالی',
                      technicalContact: 'رابط فنی',
                      salesExpert: 'کارشناس فروش',
                      price: 'قیمت',
                      quantity: 'تعداد',
                      stockLevel: 'موجودی انبار',
                      buyingPrice: 'قیمت خرید',
                      sellingPrice: 'قیمت فروش',
                      currency: 'واحد پولی',
                      totalAmount: 'مبلغ کل',
                      assignedTo: 'ارجاع به / کارشناس مسئول',
                      actionRequired: 'اقدام مورد نیاز',
                      assignedBy: 'ارجاع‌دهنده',
                      companyName: 'نام شرکت',
                      economicCode: 'کد اقتصادی',
                      nationalCode: 'شناسه ملی',
                      registrationNumber: 'شماره ثبت'
                    };

                    const bKeys = beforeObj ? Object.keys(beforeObj) : [];
                    const aKeys = afterObj ? Object.keys(afterObj) : [];
                    const allKeys = Array.from(new Set([...bKeys, ...aKeys]));

                    for (const key of allKeys) {
                      if (['id', 'createdAt', 'updatedAt', 'creationDate', 'lastActive', 'password'].includes(key)) continue;
                      const valBefore = beforeObj?.[key];
                      const valAfter = afterObj?.[key];
                      
                      if (typeof valBefore === 'object' || typeof valAfter === 'object') continue;

                      if (valBefore !== valAfter) {
                        diffs.push({
                          field: fieldMap[key] || key,
                          from: valBefore !== undefined && valBefore !== null && valBefore !== '' ? String(valBefore) : '—',
                          to: valAfter !== undefined && valAfter !== null && valAfter !== '' ? String(valAfter) : '—'
                        });
                      }
                    }

                    if (diffs.length === 0) {
                      return (
                        <span className="text-slate-400 text-[10px]">تغییراتی در فیلدهای اصلی شناسایی نشد یا تغییرات مربوط به جداول فرعی است.</span>
                      );
                    }

                    return (
                      <div className="bg-amber-50/30 border border-amber-100 rounded-lg p-3 text-xs space-y-2 text-right">
                        <span className="font-bold text-amber-800 flex items-center gap-1.5">
                          <span className="w-1.5 h-1.5 bg-amber-500 rounded-full animate-ping"></span>
                          فیلدهای تغییر یافته:
                        </span>
                        <div className="space-y-2">
                          {diffs.map((d, index) => (
                            <div key={index} className="flex flex-wrap items-center gap-1.5 bg-white p-2 rounded-lg border border-slate-100 font-medium">
                              <span className="bg-slate-100 text-slate-700 px-2 py-0.5 rounded text-[10px] font-bold">{d.field}</span>
                              <span className="text-slate-400">از</span>
                              <span className="text-rose-600 line-through bg-rose-50/50 px-1 rounded font-mono">{d.from}</span>
                              <span className="text-slate-400">← به</span>
                              <span className="text-emerald-700 bg-emerald-50 px-1 rounded font-bold font-mono">{d.to}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  }

                  return null;
                };

                return (
                  <div className="border border-slate-200 rounded-xl overflow-hidden divide-y divide-slate-150">
                    {filtered.map((log) => {
                      const isExpanded = expandedLogId === log.id;
                      return (
                        <div key={log.id} className="bg-white hover:bg-slate-50/50 transition duration-150">
                          {/* Log Main Bar */}
                          <div
                            onClick={async () => {
                              if (isExpanded) {
                                setExpandedLogId(null);
                                setExpandedEntry(null);
                                return;
                              }
                              setExpandedLogId(log.id);
                              setExpandedEntry(null);
                              try {
                                setExpandedEntry(await auditLogsApi.get(log.id) as unknown as AuditLog);
                              } catch {
                                // The row still expands; only the snapshots are missing.
                              }
                            }}
                            className="p-4 flex flex-col md:flex-row justify-between items-start md:items-center gap-3 cursor-pointer select-none"
                          >
                            <div className="flex items-center gap-3">
                              {/* Action Badge */}
                              <span className={`px-2 py-1 rounded text-[9px] font-bold tracking-wider font-mono shrink-0 ${
                                log.action === 'CREATE' ? 'bg-emerald-100 text-emerald-800 border border-emerald-200' :
                                log.action === 'UPDATE' ? 'bg-amber-100 text-amber-800 border border-amber-200' :
                                'bg-rose-100 text-rose-800 border border-rose-200'
                              }`}>
                                {log.action}
                              </span>

                              {/* Module Badge */}
                              <span className="bg-slate-100 text-slate-600 border border-slate-200 px-2 py-0.5 rounded text-[10px] font-bold shrink-0">
                                {log.module}
                              </span>

                              {/* Action Description */}
                              <span className="text-slate-700 font-semibold text-xs leading-relaxed">
                                {log.description}
                              </span>
                            </div>

                            {/* Metadata */}
                            <div className="flex items-center gap-3 text-[10px] text-slate-400 mr-auto shrink-0 font-medium">
                              {/* User Info */}
                              <span className="bg-slate-100 text-slate-600 px-2 py-0.5 rounded flex items-center gap-1 font-bold">
                                <UserCog size={10} className="text-slate-500" />
                                {log.userFullName}
                              </span>

                              {/* Date Time */}
                              <span className="font-mono bg-slate-50 border border-slate-200 px-2 py-0.5 rounded">
                                {log.timestamp}
                              </span>
                            </div>
                          </div>

                          {/* Expanded Details Diff */}
                          {isExpanded && (
                            <div className="px-4 pb-4 pt-1 bg-slate-50/30 border-t border-slate-150 animate-fade-in space-y-3">
                              {expandedEntry?.id === log.id
                                ? renderObjectDiff(expandedEntry.beforeState, expandedEntry.afterState, log.action)
                                : <div className="text-xs text-slate-400 py-4 text-center">در حال دریافت جزئیات…</div>}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                );
              })()}
            </div>
          </div>
        ) : activeTab === 'workflows' ? (
          <div className="bg-white p-6 rounded-2xl border border-slate-100 shadow-sm space-y-6">
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 pb-4 border-b border-slate-100">
              <div>
                <h3 className="font-bold text-lg text-slate-800">قوانین گردش‌کار هوشمند (ورک‌فلو)</h3>
                <p className="text-slate-500 text-xs mt-1">
                  اتوماسیون اقدامات سیستمی مانند ایجاد وظایف یا ارسال اعلان‌های خودکار بر اساس رویدادهای سیستم
                </p>
              </div>
              {!isRuleFormOpen && (
                <div className="flex items-center gap-2">
                {/* Scheduled rules sweep themselves once a day, at the first
                    sign-in. This is for the person who has just written one and
                    wants to see it work today. */}
                <button
                  onClick={async () => {
                    try {
                      const res = await api.post<{ success: boolean; fired: number }>(
                        '/api/workflows/run-due', {});
                      alert(res.fired > 0
                        ? `${res.fired} قانون زمان‌بندی‌شده اجرا شد.`
                        : 'هیچ قانون زمان‌بندی‌شده‌ای سررسید نشده بود.');
                    } catch (err) {
                      alert(err instanceof ApiError ? err.message : 'اجرای قوانین زمان‌بندی‌شده با خطا مواجه شد.');
                    }
                  }}
                  className="border border-slate-200 hover:bg-slate-50 text-slate-600 font-bold py-2 px-4 rounded-xl text-xs md:text-sm flex items-center gap-2 transition-all"
                  title="قوانین زمان‌بندی‌شده‌ای که سررسیدشان رسیده، همین حالا اجرا می‌شوند"
                >
                  اجرای قوانین زمان‌بندی‌شده
                </button>
                <button
                  onClick={() => {
                    setEditingRule({
                      id: `new-${Date.now()}`,
                      name: '',
                      active: true,
                      triggerType: 'proforma_outcome_change',
                      conditions: [
                        { field: 'newOutcome', operator: 'equals', value: 'تأیید شده (برنده)' }
                      ],
                      actions: [
                        {
                          id: `act-${Date.now()}`,
                          type: 'create_task',
                          taskConfig: {
                            titleTemplate: 'پیگیری سفارش خرید پروژه {projectName}',
                            descTemplate: 'پیش‌فاکتور شماره {proformaNumber} برنده شده است. لطفا هماهنگی‌های لازم جهت ثبت سفارش خرید خارجی را انجام دهید.',
                            assignedTo: 'MODULE_RESPONSIBLE_purchaseOrders',
                            priority: 'بالا',
                            dueDaysOffset: 3
                          }
                        }
                      ]
                    });
                    setIsRuleFormOpen(true);
                  }}
                  className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold py-2 px-4 rounded-xl text-xs md:text-sm flex items-center gap-2 transition-all shadow-sm"
                >
                  <Plus size={16} />
                  ایجاد قانون جدید
                </button>
                </div>
              )}
            </div>

            {isRuleFormOpen && editingRule ? (() => {
              /*
                Which record this rule's variables are about.

                For a scheduled rule that is the record its **date** belongs to
                rather than the trigger, exactly as a condition's fields are —
                the same resolution the save's own `staleConditionField` check
                does, and the same one the condition rows below do.
              */
              const ruleScheduleModel = editingRule.triggerType === 'time_elapsed'
                ? SCHEDULE_SUBJECTS[editingRule.schedule?.subject || 'proforma_sent']?.model ?? null
                : null;
              return (
              <form onSubmit={handleSaveWorkflowRule} className="space-y-6 bg-slate-50/50 p-6 rounded-2xl border border-slate-200 animate-fade-in">
                {/*
                  Describe the rule; the assistant fills the form in.

                  Building one by hand means knowing which of twenty-four
                  triggers reports the event you mean and which values its
                  fields can hold — and getting either wrong produces a rule
                  that saves, reads correctly on its card and never fires. The
                  draft is checked against that catalogue on the server, so what
                  lands here is runnable; everything it had to drop is printed
                  under the box rather than swallowed.
                */}
                <div className="bg-white border border-sky-200 rounded-2xl p-4 space-y-3">
                  <div className="flex items-center gap-2">
                    <Sparkles size={15} className="text-sky-600" />
                    <span className="text-xs font-extrabold text-slate-800">ساخت قانون با توضیح ساده</span>
                  </div>
                  <textarea
                    value={draftWish}
                    onChange={(e) => setDraftWish(e.target.value)}
                    rows={2}
                    id="workflow-draft-wish"
                    placeholder="مثال: دو روز بعد از اینکه پیش‌فاکتور برای مشتری ارسال شد، به کارشناس فروش پروژه وظیفه پیگیری بده"
                    className="w-full text-xs md:text-sm border border-slate-200 rounded-xl p-3 focus:outline-none focus:border-sky-500 bg-white leading-relaxed"
                  />
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => { void handleDraftRule(); }}
                      disabled={draftBusy || !draftWish.trim()}
                      id="workflow-draft-run"
                      className="bg-sky-600 hover:bg-sky-700 text-white font-bold py-2 px-4 rounded-xl text-xs transition disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      {draftBusy ? 'در حال ساخت…' : 'پیش‌نویس قانون'}
                    </button>
                    <span className="text-[10px] text-slate-500">
                      فرم پر می‌شود؛ ذخیره همچنان با دکمهٔ پایین صفحه و پس از بازبینی شماست.
                    </span>
                  </div>

                  {draftError && (
                    <p className="text-[11px] text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2 leading-relaxed">
                      {draftError}
                    </p>
                  )}
                  {draftSummary && (
                    <p className="text-[11px] text-slate-700 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 leading-relaxed">
                      {draftSummary}
                    </p>
                  )}
                  {draftWarnings.length > 0 && (
                    <ul className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2 space-y-1 leading-relaxed">
                      {draftWarnings.map((note, i) => <li key={i}>• {note}</li>)}
                    </ul>
                  )}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-slate-700 text-xs font-bold mb-2">نام قانون ورک‌فلو <span className="text-red-500">*</span></label>
                    <input
                      type="text"
                      value={editingRule.name}
                      onChange={(e) => setEditingRule({ ...editingRule, name: e.target.value })}
                      placeholder="مثال: ایجاد خودکار تسک سفارش خرید پس از برنده شدن پیش‌فاکتور"
                      className="w-full text-xs md:text-sm border border-slate-200 rounded-xl p-3 focus:outline-none focus:border-sky-500 bg-white"
                      required
                    />
                  </div>

                  <div>
                    <label className="block text-slate-700 text-xs font-bold mb-2">نوع رویداد تحریک‌کننده (Trigger)</label>
                    <select
                      value={editingRule.triggerType}
                      onChange={(e) => {
                        const val = e.target.value as any;
                        // The trigger's own first field, from the catalogue —
                        // not a chain of suffix guesses with `status` as the
                        // fallback, which was wrong for most triggers.
                        const defaultField = defaultConditionField(val);
                        const defaultValue = '';
                        setEditingRule({
                          ...editingRule,
                          triggerType: val,
                          // A scheduled rule needs a date and a number of days
                          // from the moment it is chosen, or it would be saved
                          // with nothing to count from.
                          schedule: val === 'time_elapsed'
                            ? (editingRule.schedule || { subject: 'proforma_sent', days: 3, direction: 'after' as const })
                            : undefined,
                          conditions: val === 'time_elapsed'
                            ? [{ field: 'status', operator: 'equals', value: 'ارسال شده' }]
                            : [{ field: defaultField, operator: 'equals', value: defaultValue }],
                        });
                      }}
                      className="w-full text-xs md:text-sm border border-slate-200 rounded-xl p-3 focus:outline-none focus:border-sky-500 bg-white"
                    >
                      {/*
                        Built from `WORKFLOW_TRIGGERS`, which is also what the
                        condition editor and the rule cards read. There were
                        three hand-written copies of this list and they drifted:
                        `task_completed` was fired by the engine and appeared in
                        none of them.
                      */}
                      {triggerGroups().map((group) => (
                        <optgroup key={group.group} label={group.group}>
                          {group.triggers.map((id) => (
                            <option key={id} value={id}>{WORKFLOW_TRIGGERS[id].label}</option>
                          ))}
                        </optgroup>
                      ))}

                    </select>
                  </div>
                </div>

                {/* A time-based rule: which date, and how many days after it. */}
                {editingRule.triggerType === 'time_elapsed' && (
                  <div className="border border-sky-200 bg-sky-50/60 rounded-2xl p-4 space-y-3">
                    <div className="text-[11px] text-slate-600 leading-5">
                      این قانون با هیچ رویدادی اجرا نمی‌شود؛ هر روز یک بار بررسی می‌شود و برای
                      هر رکوردی که تاریخ سررسیدش فرا رسیده باشد <strong>فقط یک بار</strong> اجرا می‌گردد.
                      شرط‌های پایین همچنان اعمال می‌شوند — مثلاً «وضعیت برابر است با ارسال شده».
                    </div>
                    {(() => {
                      // One place builds the schedule, so the three controls
                      // cannot drift apart — and `days` stays a count, with the
                      // side of the date held separately: «۳ روز قبل از تاریخ
                      // اعتبار» reads as a rule, «−۳ روز پس از» reads as a bug.
                      const schedule = editingRule.schedule
                        || { subject: 'proforma_sent', days: 3, direction: 'after' as const };
                      const setSchedule = (patch: Partial<typeof schedule>) =>
                        setEditingRule({ ...editingRule, schedule: { ...schedule, ...patch } });

                      return (
                        <>
                          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                            <div className="md:col-span-1">
                              <label className="block text-slate-700 text-xs font-bold mb-2">تعداد روز</label>
                              <input
                                type="number"
                                min={0}
                                value={schedule.days}
                                onChange={(e) => setSchedule({ days: Math.max(0, Number(e.target.value) || 0) })}
                                className="w-full text-xs md:text-sm border border-slate-200 rounded-xl p-3 focus:outline-none focus:border-sky-500 bg-white text-center font-mono"
                              />
                            </div>
                            <div className="md:col-span-1">
                              <label className="block text-slate-700 text-xs font-bold mb-2">قبل یا بعد</label>
                              <select
                                value={schedule.direction || 'after'}
                                onChange={(e) => setSchedule({ direction: e.target.value as 'after' | 'before' })}
                                className="w-full text-xs md:text-sm border border-slate-200 rounded-xl p-3 focus:outline-none focus:border-sky-500 bg-white"
                              >
                                <option value="after">پس از</option>
                                <option value="before">قبل از</option>
                              </select>
                            </div>
                            <div className="md:col-span-2">
                              <label className="block text-slate-700 text-xs font-bold mb-2">کدام تاریخ</label>
                              <select
                                value={schedule.subject}
                                onChange={(e) => setSchedule({ subject: e.target.value })}
                                className="w-full text-xs md:text-sm border border-slate-200 rounded-xl p-3 focus:outline-none focus:border-sky-500 bg-white"
                              >
                                {Object.entries(SCHEDULE_SUBJECTS).map(([key, subject]) => (
                                  <option key={key} value={key}>{subject.label}</option>
                                ))}
                              </select>
                            </div>
                          </div>
                          {/*
                            The repeat, beside the schedule it belongs to rather
                            than in the action below: it decides how often the
                            *rule* fires, and every action on it repeats with it
                            — including a message to the customer, which is the
                            one worth saying out loud.
                          */}
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                            <div>
                              <label className="block text-slate-700 text-xs font-bold mb-2">تکرار هر چند روز یک‌بار</label>
                              <input
                                type="number"
                                min={0}
                                value={schedule.repeatEveryDays || 0}
                                onChange={(e) => setSchedule({ repeatEveryDays: Math.max(0, Number(e.target.value) || 0) })}
                                className="w-full text-xs md:text-sm border border-slate-200 rounded-xl p-3 focus:outline-none focus:border-sky-500 bg-white text-center font-mono"
                              />
                              <p className="text-[10px] text-slate-500 mt-1 leading-relaxed">
                                ۰ یعنی فقط یک بار — رفتار همیشگی. عددی بزرگ‌تر یعنی تا وقتی شرط قانون برقرار است، هر این تعداد روز دوباره اجرا شود.
                              </p>
                            </div>
                            <div>
                              <label className="block text-slate-700 text-xs font-bold mb-2">حداکثر دفعات (۰ = بی‌نهایت)</label>
                              <input
                                type="number"
                                min={0}
                                disabled={!scheduleRepeats(schedule)}
                                value={schedule.maxOccurrences || 0}
                                onChange={(e) => setSchedule({ maxOccurrences: Math.max(0, Number(e.target.value) || 0) })}
                                className="w-full text-xs md:text-sm border border-slate-200 rounded-xl p-3 focus:outline-none focus:border-sky-500 bg-white text-center font-mono disabled:bg-slate-50 disabled:text-slate-400"
                              />
                              <p className="text-[10px] text-slate-500 mt-1 leading-relaxed">
                                راه اصلی پایان تکرار این نیست؛ راه اصلی این است که رکورد از آن وضعیت خارج شود.
                              </p>
                            </div>
                          </div>
                          {scheduleRepeats(schedule) && (
                            <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2 leading-5">
                              <strong>تکرار روی همه اقدام‌های این قانون اعمال می‌شود.</strong> اگر اقدام «ارسال پیام» دارد،
                              پیام هم به همان فاصله برای مشتری تکرار می‌شود. برای یادآوری داخلی، اقدام «ایجاد وظیفه» را
                              همراه با «بستن خودکار» فعال کنید تا وقتی مشکل حل شد تکرار هم قطع شود.
                            </div>
                          )}
                          <div className="text-xs font-bold text-sky-800 bg-white border border-sky-200 rounded-xl px-3 py-2">
                            این قانون اجرا می‌شود: {describeSchedule(schedule)}
                          </div>
                          {schedule.direction === 'before' && (
                            <div className="text-[11px] text-slate-500 leading-5">
                              برای حالت «قبل از»، تاریخ مبنا باید در آینده ثبت شده باشد؛ رکوردی که آن تاریخ را
                              ندارد اصلاً سررسید نمی‌شود.
                            </div>
                          )}
                        </>
                      );
                    })()}
                  </div>
                )}

                {/* Status Switch */}
                <div className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    id="workflow_active_checkbox"
                    checked={editingRule.active}
                    onChange={(e) => setEditingRule({ ...editingRule, active: e.target.checked })}
                    className="rounded text-sky-500 focus:ring-sky-500 h-4 w-4"
                  />
                  <label htmlFor="workflow_active_checkbox" className="text-slate-700 text-xs font-bold cursor-pointer select-none">
                    این قانون فعال باشد
                  </label>
                </div>

                {/* Conditions Block */}
                <div className="border border-slate-200 rounded-2xl bg-white p-4 space-y-4">
                  <div className="flex justify-between items-center pb-2 border-b border-slate-100">
                    <h4 className="font-bold text-xs text-slate-800 flex items-center gap-2">
                      <Sliders size={14} className="text-sky-500" />
                      شرط‌های اجرا (Conditions) - اجرای قانون در صورت برقراری همه شرایط
                    </h4>
                    <button
                      type="button"
                      onClick={() => {
                        const conds = editingRule.conditions || [];
                        setEditingRule({
                          ...editingRule,
                          conditions: [
                            ...conds,
                            // The trigger's own first field. The map this
                            // replaced was a fourth copy of the catalogue and
                            // named `newStatus` for triggers whose payload has
                            // no such key.
                            { field: defaultConditionField(editingRule.triggerType), operator: 'equals', value: '' },
                          ],
                        });
                      }}
                      className="text-sky-600 hover:text-sky-700 text-xs font-bold flex items-center gap-1"
                    >
                      <Plus size={14} />
                      افزودن شرط جدید
                    </button>
                  </div>

                  {editingRule.conditions.length === 0 ? (
                    <div className="text-center py-4 text-slate-400 text-xs">
                      هیچ شرطی تعریف نشده است. این قانون در صورت وقوع رویداد همواره اجرا خواهد شد.
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {editingRule.conditions.map((cond, condIdx) => {
                        /*
                          One catalogue, not a forty-branch chain of hand-typed
                          lists beside it.

                          Every list here was written out by hand and drifted
                          from what the services actually emit: the purchase
                          order offered three statuses this application has
                          never stored, the project four that do not exist, the
                          delivery seven where the engine emits two. A condition
                          on any of them matched nothing — silently, because a
                          rule that never fires looks exactly like a rule
                          waiting for its event.
                        */
                        const fieldOptions = editingRule.triggerType === 'time_elapsed'
                          /*
                            A scheduled rule matches the record itself, so its
                            fields depend on which record the date belongs to.

                            And **no fallback**: this used to end in
                            `?? SCHEDULE_MODEL_FIELDS.delivery`, which meant a
                            model the catalogue does not name silently offered
                            the packing list's «تاریخ تحویل قطعی» — a condition
                            on a field that record does not have, which is the
                            rule-that-never-fires fault wearing a helpful face.
                            It also hid a real misspelling for as long as it
                            stood: `packagingDelivery` had no entry, and this
                            line answered for it.
                          */
                          ? (SCHEDULE_MODEL_FIELDS[
                              SCHEDULE_SUBJECTS[editingRule.schedule?.subject || 'proforma_sent']?.model ?? ''
                            ] ?? [])
                          : triggerFields(editingRule.triggerType);

                        /*
                          The catalogue decides, with no exception.

                          There used to be one: `settings.dropdownItems.
                          proformaStatuses` beat the catalogue for a
                          `proforma_status_change` condition, on the reasoning
                          that a company's own list should win. It is not a
                          company's list — it is a two-value column this
                          application writes — and the seeded document held five
                          entries from before the outcome and the status were
                          separated, so «تأیید شده (برنده)», «لغو شده» and
                          «باخته» were offered against a column that never holds
                          them. That is precisely the drift this catalogue was
                          written to end, reintroduced through the one override
                          left standing over it.
                        */
                        const chosenField = fieldOptions.find((f) => f.value === cond.field);
                        /*
                          Or the company's own list, read as it stands today —
                          see `TriggerField.companyList`. A typed box could not
                          be matched: the comparison is exact, and one space
                          where the list has a half-space is a rule that never
                          fires.
                        */
                        const valueOptions: readonly string[] = chosenField?.options
                          ?? (chosenField?.companyList
                            ? (settings.dropdownItems?.[chosenField.companyList] ?? [])
                            : []);

                        return (
                          <div key={condIdx} className="flex flex-wrap items-center gap-3 bg-slate-50 p-3 rounded-xl border border-slate-150 animate-fade-in text-xs">
                            <span className="text-slate-500 font-medium">اگر</span>
                            <select
                              value={cond.field}
                              onChange={(e) => {
                                const updatedConds = [...editingRule.conditions];
                                updatedConds[condIdx].field = e.target.value;
                                setEditingRule({ ...editingRule, conditions: updatedConds });
                              }}
                              className="border border-slate-200 rounded-lg p-2 bg-white focus:outline-none focus:border-sky-500"
                            >
                              {fieldOptions.map(opt => (
                                <option key={opt.value} value={opt.value}>{opt.label}</option>
                              ))}
                            </select>

                            <select
                              value={cond.operator}
                              onChange={(e) => {
                                const updatedConds = [...editingRule.conditions];
                                updatedConds[condIdx].operator = e.target.value as any;
                                setEditingRule({ ...editingRule, conditions: updatedConds });
                              }}
                              className="border border-slate-200 rounded-lg p-2 bg-white focus:outline-none focus:border-sky-500"
                            >
                              {/*
                                The catalogue, not a fifth copy of it.

                                These four were written out here while the rule
                                *card* two panels away read `operatorLabel`, and
                                they had already drifted: the card said «بیشتر
                                باشد از» and this box said «بزرگتر از» — one
                                operator with two names, on the two controls a
                                person uses one after the other. The check that
                                was meant to catch it looked for the label in
                                single quotes and these are JSX text, so it
                                passed while the copy stood.
                              */}
                              {WORKFLOW_OPERATORS.map(op => (
                                <option key={op.value} value={op.value}>{op.label}</option>
                              ))}
                            </select>

                            
                            {/*
                              Its own component, because its failure is one no
                              type-check can see — a control that draws, reads
                              and never calls back — and because this file is
                              far too large to render in `test:ui`.
                            */}
                            <ConditionValueField
                              field={cond.field}
                              operator={cond.operator}
                              value={cond.value}
                              options={valueOptions}
                              onChange={(next) => {
                                const updatedConds = [...editingRule.conditions];
                                updatedConds[condIdx] = { ...updatedConds[condIdx], value: next };
                                setEditingRule({ ...editingRule, conditions: updatedConds });
                              }}
                            />


                            <button
                              type="button"
                              onClick={() => {
                                const updatedConds = editingRule.conditions.filter((_, idx) => idx !== condIdx);
                                setEditingRule({ ...editingRule, conditions: updatedConds });
                              }}
                              className="text-rose-500 hover:text-rose-700 p-1.5 rounded-lg hover:bg-rose-50 mr-auto flex items-center justify-center"
                              title="حذف شرط"
                            >
                              <Trash2 size={14} />
                            </button>

                            {/*
                              What the chosen field actually means, from the
                              same catalogue the assistant's drafter reads.

                              A dropdown of values is not a definition. «مرحله
                              پروژه: جدید» tells somebody what may be written and
                              nothing about what «جدید» *says* — and a person who
                              cannot tell that it means «نه استعلامی ثبت شده و نه
                              پیش‌فاکتوری» writes a different rule or none at all,
                              which is the same fault the drafter hit from the
                              other side. Drawn only where the catalogue has
                              something to add: a heading over nothing is worse
                              than no heading.
                            */}
                            {chosenField?.hint && (
                              <p className="w-full text-[10px] text-slate-500 leading-5 border-t border-slate-200 pt-2 mt-1">
                                {chosenField.hint}
                              </p>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Actions Block */}
                <div className="border border-slate-200 rounded-2xl bg-white p-4 space-y-4">
                  <div className="flex justify-between items-center pb-2 border-b border-slate-100">
                    <h4 className="font-bold text-xs text-slate-800 flex items-center gap-2">
                      <RefreshCw size={14} className="text-emerald-500" />
                      اقدامات خودکار (Actions)
                    </h4>
                    <button
                      type="button"
                      onClick={() => {
                        const acts = editingRule.actions || [];
                        setEditingRule({
                          ...editingRule,
                          actions: [
                            ...acts,
                            {
                              id: `act-${Date.now()}`,
                              type: 'create_task',
                              taskConfig: {
                                titleTemplate: 'وظیفه جدید پروژه {projectName}',
                                descTemplate: 'توضیحات وظیفه مربوط به پروژه {projectName}',
                                assignedTo: 'MODULE_RESPONSIBLE_purchaseOrders',
                                priority: 'متوسط',
                                dueDaysOffset: 3
                              }
                            }
                          ]
                        });
                      }}
                      className="text-emerald-600 hover:text-emerald-700 text-xs font-bold flex items-center gap-1"
                    >
                      <Plus size={14} />
                      افزودن اقدام جدید
                    </button>
                  </div>

                  {editingRule.actions.length === 0 ? (
                    <div className="text-center py-4 text-slate-400 text-xs border border-dashed border-slate-200 rounded-xl">
                      حداقل یک اقدام برای این ورک‌فلو باید تعریف کنید.
                    </div>
                  ) : (
                    <div className="space-y-4">
                      {editingRule.actions.map((act, actIdx) => {
                        return (
                          <div key={actIdx} className="bg-slate-50 p-4 rounded-xl border border-slate-200 animate-fade-in space-y-3 relative text-xs">
                            <div className="flex justify-between items-center border-b border-slate-150 pb-2">
                              <div className="flex items-center gap-2 font-bold text-slate-700">
                                <span>اقدام #{actIdx + 1}:</span>
                                <select
                                  value={act.type}
                                  onChange={(e) => {
                                    const val = e.target.value as any;
                                    const updatedActs = [...editingRule.actions];
                                    if (val === 'create_task') {
                                      updatedActs[actIdx] = {
                                        // switching type must not drop the action's identity
                                        id: updatedActs[actIdx].id,
                                        type: 'create_task',
                                        taskConfig: {
                                          titleTemplate: 'پیگیری برای پروژه {projectName}',
                                          descTemplate: 'توضیحات برای پروژه {projectName}',
                                          assignedTo: 'MODULE_RESPONSIBLE_purchaseOrders',
                                          priority: 'متوسط',
                                          dueDaysOffset: 3
                                        }
                                      };
                                    } else if (e.target.value === 'send_message') {
                                      updatedActs[actIdx] = {
                                        id: updatedActs[actIdx].id,
                                        type: 'send_message',
                                        messageConfig: {
                                          bodyTemplate: '{customerName} عزیز، وضعیت پروژه {projectName} به {newStatus} تغییر کرد.',
                                          delayDays: 0,
                                          sendAtTime: '09:00',
                                        }
                                      };
                                    } else {
                                      updatedActs[actIdx] = {
                                        id: updatedActs[actIdx].id,
                                        type: 'send_notification',
                                        notificationConfig: {
                                          module: 'purchaseOrders',
                                          titleTemplate: 'اطلاع‌رسانی پروژه {projectName}',
                                          descTemplate: 'وضعیت جدید پروژه {projectName} به {newStatus} تغییر یافت.'
                                        }
                                      };
                                    }
                                    setEditingRule({ ...editingRule, actions: updatedActs });
                                  }}
                                  className="border border-slate-200 rounded-lg p-1.5 bg-white text-xs"
                                >
                                  {/*
                                    From the catalogue, so the words here and
                                    the words on the rule card below cannot say
                                    two different things about one action —
                                    which is exactly what they did.
                                  */}
                                  {WORKFLOW_ACTION_TYPES.map((a) => (
                                    <option key={a.value} value={a.value}>{a.label}</option>
                                  ))}
                                </select>
                              </div>

                              <button
                                type="button"
                                onClick={() => {
                                  const updatedActs = editingRule.actions.filter((_, idx) => idx !== actIdx);
                                  setEditingRule({ ...editingRule, actions: updatedActs });
                                }}
                                className="text-rose-500 hover:text-rose-700 p-1 rounded-lg hover:bg-rose-50"
                                title="حذف اقدام"
                              >
                                <Trash2 size={14} />
                              </button>
                            </div>

                            {/*
                              The variables **this** rule's payload can fill in.

                              Six names written out by hand, identical for every
                              trigger — so the screen offered `{proformaNumber}`
                              on a project rule, `enrichPayload` had no
                              `proformaId` to resolve it from, and the renderer
                              printed those sixteen characters onto a
                              colleague's task card. Reported exactly that way.
                              It is the catalogue's own list now, narrowed to
                              what the chosen trigger really carries, so a
                              variable that cannot resolve is not offered.

                              They are plain `<code>` and not buttons: the chips
                              carried `cursor-pointer` with no handler behind
                              them, which is a control that says it does
                              something and does not. A reference list is what
                              this is, so it reads as one.
                            */}
                            <div className="bg-sky-50 text-sky-800 p-2.5 rounded-lg border border-sky-100 flex flex-wrap items-center gap-2 text-[10px]" data-template-variables>
                              <span className="font-bold">متغیرهای پویا قابل استفاده در قالب‌ها:</span>
                              {templateVariablesFor(editingRule.triggerType, ruleScheduleModel).map((v) => (
                                <code
                                  key={v.key}
                                  title={v.label}
                                  className="bg-white px-1.5 py-0.5 rounded border border-sky-200"
                                >{`{${v.key}}`}</code>
                              ))}
                            </div>

                            {/*
                              And what this action's own text asks for and will
                              not get.

                              The palette no longer offers an unreachable
                              variable, but a rule written before this — or one
                              whose trigger was changed afterwards, which is how
                              a condition goes stale one panel above — still
                              carries the token. It **warns rather than
                              refuses**: a template is free text and somebody
                              may legitimately write braces, so blocking the
                              save would be a refusal about the wrong thing;
                              the drafter one screen along warns for the same
                              reason.
                            */}
                            {(() => {
                              const templates = act.type === 'create_task'
                                ? [act.taskConfig?.titleTemplate, act.taskConfig?.descTemplate]
                                : act.type === 'send_notification'
                                  ? [act.notificationConfig?.titleTemplate, act.notificationConfig?.descTemplate]
                                  : [];
                              const unresolved = Array.from(new Set(templates.flatMap((t) =>
                                unresolvableTemplateTokens(t || '', editingRule.triggerType, ruleScheduleModel))));
                              if (unresolved.length === 0) return null;
                              return (
                                <div
                                  className="bg-amber-50 text-amber-800 p-2.5 rounded-lg border border-amber-200 text-[10px] font-bold leading-relaxed"
                                  data-template-warning
                                >
                                  {`این متغیرها با رویداد انتخاب‌شده پر نمی‌شوند و عیناً در متن چاپ می‌شوند: ${unresolved.map((k) => `{${k}}`).join('، ')}`}
                                </div>
                              );
                            })()}

                            {act.type === 'create_task' && act.taskConfig && (
                              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                <div>
                                  <label className="block text-slate-600 text-[11px] font-bold mb-1">قالب عنوان وظیفه <span className="text-red-500">*</span></label>
                                  <input
                                    type="text"
                                    value={act.taskConfig.titleTemplate}
                                    onChange={(e) => {
                                      const updatedActs = [...editingRule.actions];
                                      updatedActs[actIdx].taskConfig!.titleTemplate = e.target.value;
                                      setEditingRule({ ...editingRule, actions: updatedActs });
                                    }}
                                    className="w-full border border-slate-200 rounded-lg p-2.5 bg-white"
                                    required
                                  />
                                </div>

                                <div>
                                  <label className="block text-slate-600 text-[11px] font-bold mb-1">مسئول انجام وظیفه</label>
                                  <select
                                    value={act.taskConfig.assignedTo}
                                    onChange={(e) => {
                                      const updatedActs = [...editingRule.actions];
                                      updatedActs[actIdx].taskConfig!.assignedTo = e.target.value;
                                      setEditingRule({ ...editingRule, actions: updatedActs });
                                    }}
                                    className="w-full border border-slate-200 rounded-lg p-2.5 bg-white"
                                  >
                                    <optgroup label="سمت‌های پویا">
                                      {/*
                                        The tokens, from the one catalogue.

                                        This was eleven hand-typed options, and
                                        the responsibles table beside it was a
                                        different hand-typed list — so
                                        `MODULE_RESPONSIBLE_tasks` could be
                                        chosen here with nowhere to name that
                                        responsible, and the engine quietly fell
                                        back to «admin». It also has to hold
                                        every token the assistant may draft: a
                                        `<select>` whose value matches no option
                                        renders its placeholder, so a perfectly
                                        good assignee would read as blank.
                                      */}
                                      {WORKFLOW_ASSIGNEE_TOKENS.map((token) => (
                                        <option key={token.value} value={token.value}>{token.label}</option>
                                      ))}
                                    </optgroup>
                                    <optgroup label="کاربران سیستم">
                                      {users.map(u => (
                                        <option key={u.id} value={u.fullName}>{u.fullName}</option>
                                      ))}
                                    </optgroup>
                                  </select>
                                </div>

                                <div className="md:col-span-2">
                                  <label className="block text-slate-600 text-[11px] font-bold mb-1">قالب توضیحات وظیفه</label>
                                  <textarea
                                    value={act.taskConfig.descTemplate}
                                    onChange={(e) => {
                                      const updatedActs = [...editingRule.actions];
                                      updatedActs[actIdx].taskConfig!.descTemplate = e.target.value;
                                      setEditingRule({ ...editingRule, actions: updatedActs });
                                    }}
                                    rows={2}
                                    className="w-full border border-slate-200 rounded-lg p-2.5 bg-white"
                                  />
                                </div>

                                <div>
                                  <label className="block text-slate-600 text-[11px] font-bold mb-1">اولویت وظیفه</label>
                                  <select
                                    value={act.taskConfig.priority}
                                    onChange={(e) => {
                                      const updatedActs = [...editingRule.actions];
                                      updatedActs[actIdx].taskConfig!.priority = e.target.value as any;
                                      setEditingRule({ ...editingRule, actions: updatedActs });
                                    }}
                                    className="w-full border border-slate-200 rounded-lg p-2.5 bg-white"
                                  >
                                    <option value="پایین">پایین</option>
                                    <option value="متوسط">متوسط</option>
                                    <option value="بالا">بالا</option>
                                    <option value="فوری">فوری</option>
                                  </select>
                                </div>

                                <div>
                                  <label className="block text-slate-600 text-[11px] font-bold mb-1">مهلت انجام (تعداد روز بعد از رویداد)</label>
                                  <input
                                    type="number"
                                    min={0}
                                    value={act.taskConfig.dueDaysOffset || 0}
                                    onChange={(e) => {
                                      const updatedActs = [...editingRule.actions];
                                      updatedActs[actIdx].taskConfig!.dueDaysOffset = parseInt(e.target.value) || 0;
                                      setEditingRule({ ...editingRule, actions: updatedActs });
                                    }}
                                    className="w-full border border-slate-200 rounded-lg p-2.5 bg-white text-left font-mono"
                                    dir="ltr"
                                  />
                                </div>

                                {/*
                                  What kind of work the rule raises.

                                  «پیگیری فروش» is what puts a task into the
                                  follow-up queue, lets the duplicate check below
                                  find it, and gets it closed automatically when
                                  the quotation is won or lost. An ordinary task
                                  is none of those things, which is why this is a
                                  choice and not a guess from the title.
                                */}
                                <div>
                                  <label className="block text-slate-600 text-[11px] font-bold mb-1">نوع وظیفه</label>
                                  <select
                                    value={act.taskConfig.taskKind || 'GENERAL'}
                                    onChange={(e) => {
                                      const updatedActs = [...editingRule.actions];
                                      const config = updatedActs[actIdx].taskConfig!;
                                      config.taskKind = e.target.value as TaskKind;
                                      if (config.taskKind === FINANCIAL_FOLLOW_UP_KIND) {
                                        config.skipIfOpenSameKind = true;
                                        config.closeWhenResolved = false;
                                        if (!config.assignedTo || config.assignedTo === 'admin') {
                                          config.assignedTo = 'MODULE_RESPONSIBLE_transactions';
                                        }
                                      }
                                      setEditingRule({ ...editingRule, actions: updatedActs });
                                    }}
                                    className="w-full border border-slate-200 rounded-lg p-2.5 bg-white"
                                  >
                                    {TASK_KINDS.map((kind) => (
                                      <option key={kind} value={kind}>{TASK_KIND_LABELS[kind]}</option>
                                    ))}
                                  </select>
                                </div>

                                <div className="md:col-span-2">
                                  <label className="flex items-center gap-2 text-[11px] font-bold text-slate-600 bg-slate-50 border border-slate-200 rounded-lg p-2.5">
                                    <input
                                      type="checkbox"
                                      checked={act.taskConfig.taskKind === FINANCIAL_FOLLOW_UP_KIND || !!act.taskConfig.skipIfOpenSameKind}
                                      disabled={act.taskConfig.taskKind === FINANCIAL_FOLLOW_UP_KIND}
                                      onChange={(e) => {
                                        const updatedActs = [...editingRule.actions];
                                        updatedActs[actIdx].taskConfig!.skipIfOpenSameKind = e.target.checked;
                                        setEditingRule({ ...editingRule, actions: updatedActs });
                                      }}
                                      className="w-4 h-4 accent-sky-500"
                                    />
                                    اگر وظیفه بازی از همین نوع روی همین رکورد وجود دارد، وظیفه جدید ساخته نشود
                                  </label>
                                  <p className="text-[10px] text-slate-400 mt-1 leading-relaxed">
                                    {act.taskConfig.taskKind === FINANCIAL_FOLLOW_UP_KIND
                                      ? 'برای هر مرحلهٔ مالی یک وظیفه ساخته می‌شود. سوابق اقدام‌های بعدی در همان وظیفه می‌ماند.'
                                      : 'برای پیگیری فروش توصیه می‌شود؛ اجرای دوبارهٔ قانون ممکن است یک وظیفهٔ تکراری بسازد.'}
                                  </p>
                                </div>

                                {/*
                                  The other half of the one above: that stops a
                                  second reminder, this retires the first. A
                                  board filling with reminders nobody can close
                                  is a board people stop reading.
                                */}
                                <div className="md:col-span-2">
                                  <label className="flex items-center gap-2 text-[11px] font-bold text-slate-600 bg-slate-50 border border-slate-200 rounded-lg p-2.5">
                                    <input
                                      type="checkbox"
                                      checked={act.taskConfig.taskKind !== FINANCIAL_FOLLOW_UP_KIND && !!act.taskConfig.closeWhenResolved}
                                      disabled={act.taskConfig.taskKind === FINANCIAL_FOLLOW_UP_KIND}
                                      onChange={(e) => {
                                        const updatedActs = [...editingRule.actions];
                                        updatedActs[actIdx].taskConfig!.closeWhenResolved = e.target.checked;
                                        setEditingRule({ ...editingRule, actions: updatedActs });
                                      }}
                                      className="w-4 h-4 accent-sky-500"
                                    />
                                    وقتی شرط قانون دیگر برقرار نبود، وظیفه به‌صورت خودکار بسته شود
                                  </label>
                                  <p className="text-[10px] text-slate-400 mt-1 leading-relaxed">
                                    برای یادآوری‌ها توصیه می‌شود: وقتی تأمین‌کننده جواب داد یا سفارش از گمرک ترخیص شد، یادآوری روی تخته کار نمی‌ماند.
                                    {act.taskConfig.taskKind === FINANCIAL_FOLLOW_UP_KIND
                                      ? 'مسئول پیگیری مالی وظیفه را با «ثبت انجام کار» می‌بندد.'
                                      : 'برای کاری مثل صدور فاکتور رسمی خاموش بگذارید. وظایف «پیگیری فروش» گردش اتمام خودشان را دارند.'}
                                  </p>
                                </div>

                                {/*
                                  Escalation, drawn only for a repeating rule.

                                  It has nothing to say otherwise: `occurrence`
                                  is 1 for ever on a rule that fires once, so a
                                  threshold of any value would never be passed
                                  and the three boxes would be a form that does
                                  nothing — which is how a toggle comes to be
                                  reported as broken.
                                */}
                                {editingRule.triggerType === 'time_elapsed' && scheduleRepeats(editingRule.schedule) && (
                                  <div className="md:col-span-2 border border-amber-200 bg-amber-50/60 rounded-xl p-3 space-y-3">
                                    <div className="text-[11px] font-bold text-amber-900">تشدید پس از چند بار بی‌پاسخ ماندن</div>
                                    <p className="text-[10px] text-amber-800 leading-relaxed">
                                      یادآوری‌ای که دو بار نادیده گرفته شده، با چاپ دوباره‌اش انجام نمی‌شود. آنچه نتیجه را عوض می‌کند
                                      این است که فوری شود یا روی میز شخص دیگری برود. اگر «ساخته نشدن وظیفه تکراری» بالا روشن باشد،
                                      تشدید روی <strong>همان کارت موجود</strong> اعمال می‌شود و کارت دومی ساخته نمی‌شود.
                                    </p>
                                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                                      <div>
                                        <label className="block text-slate-600 text-[11px] font-bold mb-1">بعد از چند بار</label>
                                        <input
                                          type="number"
                                          min={0}
                                          value={act.taskConfig.escalateAfterOccurrences || 0}
                                          onChange={(e) => {
                                            const updatedActs = [...editingRule.actions];
                                            updatedActs[actIdx].taskConfig!.escalateAfterOccurrences = Math.max(0, Number(e.target.value) || 0);
                                            setEditingRule({ ...editingRule, actions: updatedActs });
                                          }}
                                          className="w-full border border-slate-200 rounded-lg p-2.5 bg-white text-center font-mono"
                                        />
                                        <p className="text-[10px] text-slate-500 mt-1">۰ یعنی بدون تشدید.</p>
                                      </div>
                                      <div>
                                        <label className="block text-slate-600 text-[11px] font-bold mb-1">اولویت پس از تشدید</label>
                                        <select
                                          value={act.taskConfig.escalatePriority || ''}
                                          onChange={(e) => {
                                            const updatedActs = [...editingRule.actions];
                                            updatedActs[actIdx].taskConfig!.escalatePriority = (e.target.value || undefined) as any;
                                            setEditingRule({ ...editingRule, actions: updatedActs });
                                          }}
                                          className="w-full border border-slate-200 rounded-lg p-2.5 bg-white"
                                        >
                                          <option value="">بدون تغییر</option>
                                          <option value="پایین">پایین</option>
                                          <option value="متوسط">متوسط</option>
                                          <option value="بالا">بالا</option>
                                          <option value="فوری">فوری</option>
                                        </select>
                                      </div>
                                      <div>
                                        <label className="block text-slate-600 text-[11px] font-bold mb-1">مسئول پس از تشدید</label>
                                        <select
                                          value={act.taskConfig.escalateAssignedTo || ''}
                                          onChange={(e) => {
                                            const updatedActs = [...editingRule.actions];
                                            updatedActs[actIdx].taskConfig!.escalateAssignedTo = e.target.value || undefined;
                                            setEditingRule({ ...editingRule, actions: updatedActs });
                                          }}
                                          className="w-full border border-slate-200 rounded-lg p-2.5 bg-white"
                                        >
                                          <option value="">همان مسئول قبلی</option>
                                          <optgroup label="سمت‌های پویا">
                                            {WORKFLOW_ASSIGNEE_TOKENS.map((token) => (
                                              <option key={token.value} value={token.value}>{token.label}</option>
                                            ))}
                                          </optgroup>
                                          <optgroup label="کاربران سیستم">
                                            {users.map(u => (
                                              <option key={u.id} value={u.fullName}>{u.fullName}</option>
                                            ))}
                                          </optgroup>
                                        </select>
                                      </div>
                                    </div>
                                    {(act.taskConfig.escalateAfterOccurrences || 0) > 0 && !escalationIsConfigured(act.taskConfig) && (
                                      <div className="text-[10px] font-bold text-rose-700">
                                        آستانه تعیین شده اما نه اولویتی و نه مسئولی برای پس از آن انتخاب نشده — این تشدید هیچ کاری نمی‌کند.
                                      </div>
                                    )}
                                  </div>
                                )}
                              </div>
                            )}

                            {/*
                              Sending a customer a message.

                              A third kind of action on this same engine, not a
                              second engine: the trigger, the conditions and the
                              once-per-record firing log above are shared with
                              the other two. The message itself goes into the
                              outbox, where quiet hours and retries apply to it
                              like any other.
                            */}
                            {act.type === 'send_message' && act.messageConfig && (
                              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                                {/*
                                  A rule picks a template; it does not carry its
                                  own wording. There used to be a textarea here,
                                  so the same message existed in two editable
                                  places and the two drifted apart — which is
                                  the whole reason templates exist.
                                */}
                                <div className="md:col-span-3 space-y-1">
                                  <label className="block text-slate-600 text-[11px] font-bold mb-1">
                                    قالب پیام <span className="text-red-500">*</span>
                                  </label>
                                  <select
                                    value={act.messageConfig.templateId ?? ''}
                                    onChange={(e) => {
                                      const updatedActs = [...editingRule.actions];
                                      updatedActs[actIdx].messageConfig!.templateId = e.target.value || undefined;
                                      // Choosing a template retires any wording
                                      // the rule was still carrying, so there is
                                      // never a second copy to wonder about.
                                      if (e.target.value) {
                                        updatedActs[actIdx].messageConfig!.bodyTemplate = undefined;
                                        updatedActs[actIdx].messageConfig!.subjectTemplate = undefined;
                                      }
                                      setEditingRule({ ...editingRule, actions: updatedActs });
                                    }}
                                    className="w-full border border-slate-200 rounded-lg p-2.5 bg-white"
                                  >
                                    <option value="">— قالبی انتخاب نشده —</option>
                                    {messageTemplates.map((t) => (
                                      <option key={t.id} value={t.id}>
                                        {t.name} ({CHANNEL_LABELS[t.channel as Channel] ?? t.channel})
                                        {t.active ? '' : ' — غیرفعال'}
                                      </option>
                                    ))}
                                  </select>

                                  {(() => {
                                    const chosen = messageTemplates.find(
                                      (t) => t.id === act.messageConfig?.templateId);
                                    if (chosen) {
                                      /*
                                        The message as the customer will read
                                        it, not the template.
                                        
                                        This printed `chosen.body` raw, so
                                        somebody choosing a rule saw «سلام
                                        {{addressee}} عزیز» and had to do the
                                        substitution in their head — which is
                                        the one thing a template exists to save
                                        them. The variable palette deliberately
                                        does *not* appear here: a rule picks a
                                        template, it does not write one, and a
                                        palette would offer to insert a variable
                                        into a box that is not on this screen.
                                      */
                                      return (
                                        <TemplatePreview
                                          body={chosen.body}
                                          subject={chosen.subject}
                                          channel={chosen.channel}
                                        />
                                      );
                                    }
                                    return (
                                      <p className="text-[10px] text-slate-400">
                                        متن و متغیرهای قالب‌ها در ماژول «ارسال پیام» ← زبانه «قالب‌ها»
                                        تعریف و ویرایش می‌شوند. هر تغییری آنجا، روی همه‌ی قوانینی که از
                                        آن قالب استفاده می‌کنند اعمال می‌شود.
                                      </p>
                                    );
                                  })()}

                                  {/*
                                    A template can also be written from here,
                                    and it is the same template.

                                    Asked for so a rule can be finished without
                                    leaving this screen — but the sync is the
                                    point, not the convenience: this posts the
                                    same `MessageTemplate` row the messaging
                                    module posts, so there is one list, one
                                    wording and one place to edit it. A copy
                                    held on the rule is what the template
                                    picker replaced.

                                    This is also the **only** place on this
                                    screen the variable palette is drawn. A rule
                                    that merely *picks* a template has no box to
                                    insert a variable into, so the palette there
                                    was an offer that could not be taken up; the
                                    preview is what a person choosing one needs.
                                  */}
                                  {templateDraft?.actIdx === actIdx ? (
                                    <div className="rounded-lg border border-sky-200 bg-sky-50/60 px-3 py-3 space-y-2">
                                      <div className="text-[11px] font-bold text-sky-900">
                                        قالب جدید — در ماژول «ارسال پیام» ذخیره می‌شود و از همان‌جا هم
                                        قابل ویرایش است.
                                      </div>
                                      <input
                                        value={templateDraft.name}
                                        onChange={(e) => setTemplateDraft({ ...templateDraft, name: e.target.value })}
                                        placeholder="نام قالب (مثلاً: اطلاع‌رسانی تغییر وضعیت پروژه)"
                                        className="w-full border border-slate-200 rounded-lg p-2 bg-white text-xs"
                                      />
                                      {act.messageConfig.channel === 'EMAIL' && (
                                        <input
                                          value={templateDraft.subject}
                                          onChange={(e) => setTemplateDraft({ ...templateDraft, subject: e.target.value })}
                                          placeholder="موضوع ایمیل"
                                          className="w-full border border-slate-200 rounded-lg p-2 bg-white text-xs"
                                        />
                                      )}
                                      <textarea
                                        value={templateDraft.body}
                                        onChange={(e) => setTemplateDraft({ ...templateDraft, body: e.target.value })}
                                        rows={4}
                                        placeholder="متن پیام"
                                        className="w-full border border-slate-200 rounded-lg p-2 bg-white text-xs leading-relaxed"
                                      />
                                      <TemplateVariablePalette
                                        onInsert={(key) => setTemplateDraft((current) => (current
                                          ? { ...current, body: `${current.body}{{${key}}}` }
                                          : current))}
                                      />
                                      <TemplatePreview
                                        body={templateDraft.body}
                                        subject={templateDraft.subject}
                                        channel={act.messageConfig.channel ?? 'SMS'}
                                      />
                                      <div className="flex gap-2">
                                        <button
                                          type="button"
                                          disabled={savingTemplate}
                                          onClick={() => void saveTemplateDraft()}
                                          className="px-3 py-1.5 bg-sky-600 hover:bg-sky-700 disabled:opacity-60 text-white rounded-lg text-[11px] font-bold"
                                        >
                                          {savingTemplate ? 'در حال ذخیره…' : 'ذخیره قالب و انتخاب آن'}
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => setTemplateDraft(null)}
                                          className="px-3 py-1.5 bg-white border border-slate-200 text-slate-600 rounded-lg text-[11px] font-bold"
                                        >
                                          انصراف
                                        </button>
                                      </div>
                                    </div>
                                  ) : canWriteTemplates ? (
                                    <button
                                      type="button"
                                      onClick={() => setTemplateDraft({
                                        actIdx,
                                        name: editingRule.name ? `${editingRule.name} — پیام` : '',
                                        subject: '',
                                        body: '',
                                      })}
                                      className="text-[11px] font-bold text-sky-700 hover:text-sky-800"
                                    >
                                      + ساخت قالب جدید بدون خروج از این صفحه
                                    </button>
                                  ) : (
                                    <p className="text-[10px] text-slate-400">
                                      ساخت قالب جدید نیاز به دسترسی ماژول «ارسال پیام» دارد.
                                    </p>
                                  )}

                                  {/*
                                    A rule saved before templates were pickable
                                    still carries its own text. It keeps working
                                    — the server falls back to it — but it is
                                    shown for what it is, with the one button
                                    that ends the split.
                                  */}
                                  {act.messageConfig.bodyTemplate && (
                                    <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 space-y-2">
                                      <p className="text-[10px] font-bold text-amber-800">
                                        این قانون هنوز متن اختصاصی خودش را دارد (مربوط به قبل از
                                        یکپارچه شدن قالب‌ها). تا وقتی قالبی انتخاب نشود، همین متن ارسال می‌شود.
                                      </p>
                                      <p className="text-[11px] text-slate-700 whitespace-pre-wrap leading-relaxed">
                                        {act.messageConfig.bodyTemplate}
                                      </p>
                                      <button
                                        type="button"
                                        onClick={() => void convertActionTextToTemplate(actIdx)}
                                        className="px-3 py-1.5 bg-amber-500 hover:bg-amber-600 text-white rounded-lg text-[11px] font-bold"
                                      >
                                        ذخیره به عنوان قالب و استفاده از آن
                                      </button>
                                    </div>
                                  )}
                                </div>

                                <div>
                                  <label className="block text-slate-600 text-[11px] font-bold mb-1">روش ارسال</label>
                                  <select
                                    value={act.messageConfig.channel ?? ''}
                                    onChange={(e) => {
                                      const updatedActs = [...editingRule.actions];
                                      const picked = e.target.value;
                                      updatedActs[actIdx].messageConfig!.channel =
                                        isChannel(picked) ? picked : undefined;
                                      setEditingRule({ ...editingRule, actions: updatedActs });
                                    }}
                                    className="w-full border border-slate-200 rounded-lg p-2.5 bg-white"
                                  >
                                    {/* The project's own preference, which is what most rules want. */}
                                    <option value="">روش ترجیحی پروژه</option>
                                    {/*
                                      * Read from `ALL_CHANNELS`, never written out.
                                      *
                                      * These were three hand-typed options and
                                      * stayed three when WhatsApp was added — so a
                                      * WhatsApp template, pickable in the list
                                      * directly above this control, could only be
                                      * sent as an SMS charged by the character.
                                      * `isChannel` guards the write for the same
                                      * reason, in place of a union cast that would
                                      * drift again.
                                      */}
                                    {ALL_CHANNELS.map((ch) => (
                                      <option key={ch} value={ch}>{CHANNEL_LABELS[ch]}</option>
                                    ))}
                                  </select>
                                </div>

                                <div>
                                  <label className="block text-slate-600 text-[11px] font-bold mb-1">
                                    با چند روز تأخیر
                                  </label>
                                  <input
                                    type="number"
                                    min={0}
                                    value={act.messageConfig.delayDays ?? 0}
                                    onChange={(e) => {
                                      const updatedActs = [...editingRule.actions];
                                      updatedActs[actIdx].messageConfig!.delayDays = Math.max(0, Number(e.target.value) || 0);
                                      setEditingRule({ ...editingRule, actions: updatedActs });
                                    }}
                                    className="w-full border border-slate-200 rounded-lg p-2.5 bg-white font-mono text-center"
                                  />
                                </div>

                                {/*
                                  «فقط یک بار» — and the option *is* the scope,
                                  because a rule fires on a record and a
                                  customer-facing message is usually about
                                  something larger: three inquiries or three
                                  consignments on one job are three records and
                                  one conversation.
                                */}
                                <div>
                                  <label className="block text-slate-600 text-[11px] font-bold mb-1">
                                    فقط یک بار ارسال شود
                                  </label>
                                  <select
                                    data-send-once
                                    value={act.messageConfig.sendOnce ?? ''}
                                    onChange={(e) => {
                                      const updatedActs = [...editingRule.actions];
                                      updatedActs[actIdx].messageConfig!.sendOnce =
                                        isMessageOnceScope(e.target.value) ? e.target.value : undefined;
                                      setEditingRule({ ...editingRule, actions: updatedActs });
                                    }}
                                    className="w-full border border-slate-200 rounded-lg p-2.5 bg-white"
                                  >
                                    <option value="">هر بار که رویداد بیفتد</option>
                                    {MESSAGE_ONCE_SCOPES.map((scope) => (
                                      <option key={scope.value} value={scope.value}>{scope.label}</option>
                                    ))}
                                  </select>
                                  <p className="text-[10px] text-slate-500 mt-1 leading-5">
                                    {MESSAGE_ONCE_SCOPES.find((x) => x.value === act.messageConfig?.sendOnce)?.hint
                                      ?? 'بدون محدودیت: هر بار که رویداد این قانون بیفتد، یک پیام می‌رود.'}
                                  </p>
                                </div>

                                <div>
                                  <label className="block text-slate-600 text-[11px] font-bold mb-1">
                                    ساعت ارسال
                                  </label>
                                  <input
                                    type="time"
                                    value={act.messageConfig.sendAtTime ?? ''}
                                    onChange={(e) => {
                                      const updatedActs = [...editingRule.actions];
                                      updatedActs[actIdx].messageConfig!.sendAtTime = e.target.value;
                                      setEditingRule({ ...editingRule, actions: updatedActs });
                                    }}
                                    className="w-full border border-slate-200 rounded-lg p-2.5 bg-white font-mono text-center"
                                    dir="ltr"
                                  />
                                </div>
                              </div>
                            )}

                            {act.type === 'send_notification' && act.notificationConfig && (
                              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                <div>
                                  <label className="block text-slate-600 text-[11px] font-bold mb-1">قالب عنوان اعلان <span className="text-red-500">*</span></label>
                                  <input
                                    type="text"
                                    value={act.notificationConfig.titleTemplate}
                                    onChange={(e) => {
                                      const updatedActs = [...editingRule.actions];
                                      updatedActs[actIdx].notificationConfig!.titleTemplate = e.target.value;
                                      setEditingRule({ ...editingRule, actions: updatedActs });
                                    }}
                                    className="w-full border border-slate-200 rounded-lg p-2.5 bg-white"
                                    required
                                  />
                                </div>

                                <div>
                                  <label className="block text-slate-600 text-[11px] font-bold mb-1">گیرندهٔ اعلان</label>
                                  {/*
                                    Who receives it. Absent is the module's responsible, which is
                                    what every rule saved before this field did; the record's own
                                    two people are what a deadline reminder needs.
                                  */}
                                  <select
                                    value={act.notificationConfig.recipient ?? 'MODULE_RESPONSIBLE'}
                                    onChange={(e) => {
                                      const updatedActs = [...editingRule.actions];
                                      updatedActs[actIdx] = {
                                        ...updatedActs[actIdx],
                                        notificationConfig: {
                                          ...updatedActs[actIdx].notificationConfig!,
                                          recipient: e.target.value as NonNullable<typeof act.notificationConfig.recipient>,
                                        },
                                      };
                                      setEditingRule({ ...editingRule, actions: updatedActs });
                                    }}
                                    className="w-full border border-slate-200 rounded-lg p-2.5 bg-white"
                                    data-notify-recipient
                                  >
                                    {NOTIFICATION_RECIPIENTS.map((r) => (
                                      <option key={r.value} value={r.value}>{r.label}</option>
                                    ))}
                                  </select>
                                  {(act.notificationConfig.recipient === 'RECORD_ASSIGNEE'
                                    || act.notificationConfig.recipient === 'RECORD_REQUESTER') && (
                                    <p className="text-[10px] text-slate-500 mt-1">
                                      گیرنده از همین وظیفه یا ارجاع انتخاب می‌شود. اگر کاربری مشخص نباشد، اعلان داخل ERP به مدیران سیستم می‌رود.
                                    </p>
                                  )}
                                  {act.notificationConfig.recipient === 'USER' && (
                                    <select
                                      value={act.notificationConfig.userId ?? ''}
                                      required={deadlineDelivery(editingRule, act.notificationConfig) !== 'ERP'}
                                      onChange={(e) => {
                                        const updatedActs = [...editingRule.actions];
                                        updatedActs[actIdx] = {
                                          ...updatedActs[actIdx],
                                          notificationConfig: { ...updatedActs[actIdx].notificationConfig!, userId: e.target.value },
                                        };
                                        setEditingRule({ ...editingRule, actions: updatedActs });
                                      }}
                                      className="w-full border border-slate-200 rounded-lg p-2.5 bg-white mt-2"
                                      data-notify-user
                                    >
                                      <option value="">— انتخاب کاربر —</option>
                                      {users.map((u) => (
                                        <option key={u.id} value={u.id}>{u.fullName}</option>
                                      ))}
                                    </select>
                                  )}
                                </div>

                                {supportsDeadlineMessenger(editingRule, act.notificationConfig.recipient) && (
                                  <>
                                    <label className="block text-slate-600 text-[11px] font-bold">
                                      روش دریافت یادآوری
                                      <select
                                        value={deadlineDelivery(editingRule, act.notificationConfig)}
                                        onChange={(e) => {
                                          const delivery = e.target.value as DeadlineDelivery;
                                          const config = act.notificationConfig!;
                                          const staffChannel = delivery === 'ERP' ? undefined
                                            : config.staffChannel ?? staffChannelChoice(settings.messaging?.staffSms);
                                          const actions = editingRule.actions.map((action, index) => index === actIdx
                                            ? { ...action, notificationConfig: { ...config, delivery, staffChannel } }
                                            : action);
                                          setEditingRule({ ...editingRule, actions });
                                        }}
                                        className="mt-1 w-full border border-slate-200 rounded-lg p-2.5 bg-white"
                                      >
                                        {Object.entries(DEADLINE_DELIVERY_LABELS).map(([value, label]) => (
                                          <option key={value} value={value}>{label}</option>
                                        ))}
                                      </select>
                                    </label>
                                    {deadlineDelivery(editingRule, act.notificationConfig) !== 'ERP' && (
                                      <label className="block text-slate-600 text-[11px] font-bold">
                                        کانال یادآوری
                                        <select
                                          value={act.notificationConfig.staffChannel}
                                          onChange={(e) => {
                                            const staffChannel = e.target.value;
                                            if (!isStaffChannel(staffChannel)) return;
                                            const actions = editingRule.actions.map((action, index) => index === actIdx
                                              ? { ...action, notificationConfig: { ...act.notificationConfig!, staffChannel } }
                                              : action);
                                            setEditingRule({ ...editingRule, actions });
                                          }}
                                          className="mt-1 w-full border border-slate-200 rounded-lg p-2.5 bg-white"
                                        >
                                          {STAFF_CHANNELS.map((channel) => (
                                            <option key={channel} value={channel}>{STAFF_CHANNEL_LABELS[channel]}</option>
                                          ))}
                                        </select>
                                        <span className="mt-1 block font-normal text-slate-500">
                                          عنوان و متن یادآوری به موبایل ثبت‌شدهٔ کاربر ارسال می‌شوند.
                                        </span>
                                      </label>
                                    )}
                                  </>
                                )}

                                <div>
                                  <label className="block text-slate-600 text-[11px] font-bold mb-1">
                                    {(act.notificationConfig.recipient ?? 'MODULE_RESPONSIBLE') === 'MODULE_RESPONSIBLE'
                                      ? 'ارسال به مسئول ماژول' : 'ماژول اعلان'}
                                  </label>
                                  <select
                                    value={act.notificationConfig.module}
                                    onChange={(e) => {
                                      const updatedActs = [...editingRule.actions];
                                      updatedActs[actIdx].notificationConfig!.module = e.target.value;
                                      setEditingRule({ ...editingRule, actions: updatedActs });
                                    }}
                                    className="w-full border border-slate-200 rounded-lg p-2.5 bg-white font-mono"
                                    data-notify-module
                                  >
                                    {/*
                                      Drawn from `RESPONSIBLE_MODULES` — the same list the
                                      responsibles table three sections up is built from, and the
                                      same one the assignee box reads.

                                      It was seven options typed out here, and two of them were
                                      not module ids at all: «inventory» (the module is `products`)
                                      and «afterSales» (`afterSalesServices`). The value is a key
                                      into `settings.moduleResponsibles`, so those two could never
                                      match a responsible — `notifyModuleResponsible` found none
                                      and fell back to the administrators. «وقتی موجودی کم شد به
                                      انبار خبر بده» therefore notified the admins instead, for
                                      ever, with nothing anywhere saying so. Six real modules were
                                      missing from the list as well, so those could not be chosen
                                      at all. Exactly the drift that put eleven hand-typed options
                                      in the assignee dropdown, left standing one control away.
                                    */}
                                    {!RESPONSIBLE_MODULES.some((m) => m.id === act.notificationConfig!.module) && (
                                      /*
                                        A stored value this build does not know is drawn as a
                                        disabled option rather than dropped: a `<select>` whose
                                        value matches no option renders the **first** one, so a
                                        rule saved against «inventory» would silently become
                                        «مشتریان» the next time somebody opened it and pressed save.
                                      */
                                      <option value={act.notificationConfig.module} disabled>
                                        {act.notificationConfig.module
                                          ? `${act.notificationConfig.module} (ناشناخته — یکی از فهرست را انتخاب کنید)`
                                          : '— انتخاب کنید —'}
                                      </option>
                                    )}
                                    {RESPONSIBLE_MODULES.map((m) => (
                                      <option key={m.id} value={m.id}>{`${m.name} (${m.id})`}</option>
                                    ))}
                                  </select>
                                </div>

                                <div className="md:col-span-2">
                                  <label className="block text-slate-600 text-[11px] font-bold mb-1">قالب متن پیام اعلان</label>
                                  <textarea
                                    value={act.notificationConfig.descTemplate}
                                    onChange={(e) => {
                                      const updatedActs = [...editingRule.actions];
                                      updatedActs[actIdx].notificationConfig!.descTemplate = e.target.value;
                                      setEditingRule({ ...editingRule, actions: updatedActs });
                                    }}
                                    rows={2}
                                    className="w-full border border-slate-200 rounded-lg p-2.5 bg-white"
                                  />
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Form Buttons */}
                <div className="flex justify-end gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => {
                      setEditingRule(null);
                      setIsRuleFormOpen(false);
                    }}
                    className="bg-white hover:bg-slate-100 text-slate-700 font-bold py-2 px-5 rounded-xl text-xs md:text-sm border border-slate-200 transition-all"
                  >
                    انصراف
                  </button>
                  <button
                    type="submit"
                    className="bg-sky-600 hover:bg-sky-700 text-white font-bold py-2 px-5 rounded-xl text-xs md:text-sm transition-all shadow-sm"
                  >
                    ذخیره قانون ورک‌فلو
                  </button>
                </div>
              </form>
              );
            })() : (
              <div className="space-y-4">
                {(settings.workflows || []).length === 0 ? (
                  <div className="text-center py-12 border-2 border-dashed border-slate-200 rounded-2xl bg-slate-50/30">
                    <RefreshCw size={40} className="text-slate-300 mx-auto animate-spin-slow mb-3" />
                    <p className="text-slate-600 font-bold text-sm">هیچ قانون ورک‌فلویی تعریف نشده است</p>
                    <p className="text-slate-400 text-xs mt-1">با ایجاد قوانین داینامیک، فرآیندهای کاری سازمان خود را خودکار کنید.</p>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-4">
                    {(settings.workflows || []).map((rule) => {
                      /*
                        The third copy of the trigger names, gone. It knew eight
                        of the twenty-four, so every other rule printed its raw
                        English id on the card — `triggerLabel` falls back to
                        that only for a trigger stored by an older build.
                      */
                      // A scheduled rule is described by its schedule, which is
                      // the only thing that makes one of them distinguishable
                      // from another in a list.
                      const scheduleLabel = rule.triggerType === 'time_elapsed'
                        ? describeSchedule(rule.schedule)
                        : '';

                      return (
                        <div key={rule.id} className="bg-white p-5 rounded-xl border border-slate-200 hover:border-slate-300 transition-all shadow-sm flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
                          <div className="space-y-2 text-right">
                            <div className="flex items-center gap-2">
                              <span className={`w-2.5 h-2.5 rounded-full ${rule.active ? 'bg-emerald-500' : 'bg-slate-300'}`}></span>
                              <h4 className="font-bold text-slate-800 text-sm md:text-base">{rule.name}</h4>
                              <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold ${
                                rule.active ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-slate-100 text-slate-500 border border-slate-200'
                              }`}>
                                {rule.active ? 'فعال' : 'غیرفعال'}
                              </span>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-x-6 gap-y-1 text-xs text-slate-600">
                              <div>
                                <span className="font-bold text-slate-500">رویداد:</span>{' '}
                                {scheduleLabel || triggerLabel(rule.triggerType)}
                              </div>
                              <div>
                                <span className="font-bold text-slate-500">تعداد شرط‌ها:</span> {rule.conditions?.length || 0} مورد
                              </div>
                              <div>
                                <span className="font-bold text-slate-500">تعداد اقدامات:</span> {rule.actions?.length || 0} اقدام
                              </div>
                            </div>

                            {/* Brief execution description */}
                            <div className="bg-slate-50 p-2.5 rounded-lg text-slate-500 text-[11px] border border-slate-100 max-w-2xl leading-relaxed">
                              <span className="font-bold text-sky-600">فرآیند: </span>
                              {scheduleLabel
                                ? <><span className="text-slate-800 font-bold">{scheduleLabel}</span>،</>
                                : <>در زمان وقوع <span className="text-slate-800 font-bold">{triggerLabel(rule.triggerType)}</span>،</>}
                              {rule.conditions && rule.conditions.length > 0 ? (
                                <>
                                  {' '}اگر{' '}
                                  {rule.conditions.map((c, i) => (
                                    <span key={i} className="text-slate-800 font-bold bg-white px-1.5 py-0.5 rounded border border-slate-200 mx-0.5 font-mono">
                                      {/*
                                        Both halves from the catalogue too. The
                                        field knew two keys out of dozens and
                                        printed the raw English id for the rest;
                                        the operator knew two of the four, so a
                                        «بیشتر از» condition printed «مخالف باشد
                                        با» — very nearly its opposite — on a
                                        rule that was perfectly correct.
                                      */}
                                      {conditionFieldLabel(
                                        rule.triggerType,
                                        rule.schedule?.subject
                                          ? SCHEDULE_SUBJECTS[rule.schedule.subject]?.model ?? null
                                          : null,
                                        c.field,
                                      )} {operatorLabel(c.operator)} «{c.value}»
                                    </span>
                                  ))}
                                  {' '}باشد، آنگاه:{' '}
                                </>
                              ) : (
                                ' بدون هیچ شرطی، آنگاه '
                              )}
                              {rule.actions.map((act, i) => (
                                <span key={i} className="text-emerald-700 font-bold bg-white px-1.5 py-0.5 rounded border border-slate-200 mx-0.5">
                                  {/*
                                    The catalogue names the action. This was a
                                    two-way ternary written when there were only
                                    two kinds, so every «ارسال پیام به مشتری»
                                    rule read here as a notification to a module
                                    owner — the card describing a different rule
                                    from the one saved, reported from this card.
                                    A task still names its title, which is the
                                    one thing worth saying beyond the kind.
                                  */}
                                  {act.type === 'create_task'
                                    ? `ایجاد تسک «${act.taskConfig?.titleTemplate ?? ''}»`
                                    : act.type === 'send_notification' && act.notificationConfig
                                      && deadlineDelivery(rule, act.notificationConfig) !== 'ERP'
                                    ? `${DEADLINE_DELIVERY_LABELS[deadlineDelivery(rule, act.notificationConfig)]} · ${STAFF_CHANNEL_LABELS[act.notificationConfig.staffChannel!]}`
                                    : actionLabel(act.type)}
                                </span>
                              ))}
                            </div>
                          </div>

                          <div className="flex items-center gap-2 shrink-0 self-end md:self-center mr-auto">
                            <button
                              type="button"
                              onClick={() => handleToggleWorkflowActive(rule.id)}
                              className={`p-2 rounded-lg border text-xs font-bold transition-all ${
                                rule.active 
                                  ? 'bg-amber-50 border-amber-200 text-amber-700 hover:bg-amber-100' 
                                  : 'bg-emerald-50 border-emerald-200 text-emerald-700 hover:bg-emerald-100'
                              }`}
                              title={rule.active ? 'غیرفعال‌سازی' : 'فعال‌سازی'}
                            >
                              {rule.active ? 'غیرفعال‌سازی' : 'فعال‌سازی'}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                // Deep, for the same reason the copy is: the
                                // form writes into the objects it is handed, so
                                // a shallow draft is the stored rule and every
                                // keystroke edits it before anybody saves.
                                setEditingRule(cloneWorkflowRule(rule));
                                setIsRuleFormOpen(true);
                              }}
                              className="p-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 hover:text-slate-900"
                              title="ویرایش"
                            >
                              <Sliders size={15} />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleCopyWorkflowRule(rule.id)}
                              className="p-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 hover:text-slate-900"
                              title="کپی کردن قانون"
                            >
                              <Copy size={15} />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteWorkflowRule(rule.id)}
                              className="p-2 rounded-lg border border-rose-200 hover:bg-rose-50 text-rose-500 hover:text-rose-700"
                              title="حذف"
                            >
                              <Trash2 size={15} />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        ) : null)}

      {/* Confirm Delete Modal */}
      <ConfirmModal
        isOpen={deleteConfirmOpen}
        onClose={() => {
          setDeleteConfirmOpen(false);
          setDeleteType(null);
          setDeleteTargetId('');
          setDeleteTargetName('');
        }}
        onConfirm={handleConfirmDelete}
        title={
          deleteType === 'dropdownItem' ? 'حذف گزینه لیست بازشو' :
          deleteType === 'activityCategory' ? 'حذف دسته‌بندی فعالیت' :
          deleteType === 'lossReason' ? 'حذف علت باخت' :
          deleteType === 'customField' ? 'حذف فیلد سفارشی' : 
          deleteType === 'clearData' ? 'هشدار: پاکسازی کامل داده‌ها' : 
           deleteType === 'workflow' ? 'حذف گردش کار' : 'تایید حذف'
        }
        message={
          deleteType === 'dropdownItem' ? `آیا از حذف گزینه "${deleteTargetName}" از لیست کشویی "${dropdownLabels[selectedDropdownKey] || ''}" اطمینان دارید؟` :
          deleteType === 'activityCategory' ? `آیا از حذف دسته‌بندی فعالیت "${deleteTargetName}" اطمینان دارید؟` :
          deleteType === 'lossReason' ? `آیا از حذف علت باخت "${deleteTargetName}" اطمینان دارید؟` :
          deleteType === 'customField' ? `آیا از حذف فیلد سفارشی "${deleteTargetName}" اطمینان دارید؟ تمامی مقادیر ذخیره شده برای این فیلد در رکوردهای موجود حذف خواهند شد.` : 
          deleteType === 'clearData' ? 'آیا مطمئن هستید که می‌خواهید تمامی داده‌های نرم‌افزار (شامل مشتریان، کالاها، پروژه‌ها و ...) را به طور کامل پاک کنید؟ این عملیات غیرقابل بازگشت است.' :
           deleteType === 'workflow' ? `آیا از حذف گردش کار "${deleteTargetName}" اطمینان دارید؟` : ''
        }
      />

      {/* Audit-log purge confirmation (system administrator only) */}
      <ConfirmModal
        isOpen={!!purgeMode}
        onClose={() => setPurgeMode(null)}
        onConfirm={async () => {
          const mode = purgeMode;
          setPurgeMode(null);
          if (!mode) return;
          try {
            // "Filtered" sends the filters, not a list of ids — so it clears
            // every match rather than the page that happens to be on screen.
            const result = await auditLogsApi.purge(mode === 'filtered'
              ? { module: logModuleFilter === 'all' ? undefined : logModuleFilter,
                  action: logActionFilter === 'all' ? undefined : logActionFilter,
                  search: logSearch || undefined }
              : {});
            auditList.refresh();
            alert(`${result.deleted.toLocaleString('fa-IR')} مورد از سوابق اقدامات حذف شد.`);
          } catch (err) {
            alert(err instanceof ApiError ? err.message : 'حذف سوابق اقدامات با خطا مواجه شد.');
          }
        }}
        title={purgeMode === 'filtered' ? 'حذف سوابق فیلترشده' : 'پاک‌سازی کامل دفتر سوابق'}
        confirmText={purgeMode === 'filtered' ? 'بله، حذف شود' : 'بله، کل سوابق پاک شود'}
        message={
          purgeMode === 'filtered'
            ? `آیا از حذف ${filteredAuditLogs.length.toLocaleString('fa-IR')} مورد از سوابق اقدامات (نتایج فیلتر فعلی) اطمینان دارید؟ این عملیات غیرقابل بازگشت است.`
            : `آیا از پاک‌سازی کامل دفتر سوابق اقدامات شامل ${auditList.total.toLocaleString('fa-IR')} مورد اطمینان دارید؟ این عملیات غیرقابل بازگشت است و سابقه تغییرات گذشته قابل بازیابی نخواهد بود. (یک مورد جهت ثبت همین اقدام باقی می‌ماند.)`
        }
      />

    </div>
  );
}
