import { useState, useEffect, Suspense } from 'react';
import { lazyView } from './utils/lazyView';
import ViewErrorBoundary from './components/ViewErrorBoundary';
import Sidebar from './components/Sidebar';
import DashboardView from './components/DashboardView';
import LoginView from './components/LoginView';
import { brandLogoUrl } from './utils/brand';
import { useERPStore, onSessionExpired } from './useERPStore';
import { ensureHolidayCalendar } from './api/holidays';
import { ShieldAlert, Bell, Inbox, Menu, Calendar, CheckCircle2, Clock, User, Sun, Moon, Calculator } from 'lucide-react';
import type { ActivityJump } from './utils/notificationJump';
import TaskCalendarModal from './components/TaskCalendarModal';
import HeaderPriceCalculator from './components/HeaderPriceCalculator';
import AssistantDrawer from './components/AssistantDrawer';
import WhatsNew from './components/WhatsNew';
import { getTodayShamsi, toShamsiStr } from './dateUtils';
import { describeReminder } from './utils/reminderRepeat';
import ShamsiDatePicker from './components/ShamsiDatePicker';
import ConfirmModal from './components/ConfirmModal';
import ProjectConfirmationUploadModal from './components/ProjectConfirmationUploadModal';
import { projectsApi } from './api/projects';
import { useWonProjectWatch } from './api/useWonProjectWatch';
import { detailToProject, projectToWriteInput } from './api/projectAdapter';
import { Project } from './types';
import { screenPermitted } from './utils/permissions';
import { APP_MODULES } from './appModules';
import { useSidebarBadges } from './api/useSidebarBadges';
import { tasksApi, taskToWriteInput } from './api/tasks';
import { useCategoryCompletion } from './api/useCategoryCompletion';
import { useBrowserTab } from './api/useBrowserTab';
import { addressForView, readUrlRequest } from './utils/appLinks';

// Each module is its own chunk, fetched the first time somebody opens it:
// one bundle carried the whole ERP (4 MB) on every sign-in, for a person who
// usually opens two screens. The dashboard, the sidebar and the login screen
// stay in the entry chunk because every session draws them.
const ReportAssistant = lazyView(() => import('./components/AssistantPanel'));
const MessagingView = lazyView(() => import('./components/MessagingView'));
const AdEffectivenessView = lazyView(() => import('./components/AdEffectivenessView'));
const ReferrerCommissionsView = lazyView(() => import('./components/ReferrerCommissionsView'));
const StuckWorkView = lazyView(() => import('./components/StuckWorkView'));
const MeetingsView = lazyView(() => import('./components/MeetingsView'));
const CustomersView = lazyView(() => import('./components/CustomersView'));
const ProductsView = lazyView(() => import('./components/ProductsView'));
const ProformasView = lazyView(() => import('./components/ProformasView'));
const PurchaseOrdersView = lazyView(() => import('./components/PurchaseOrdersView'));
const SuppliersView = lazyView(() => import('./components/SuppliersView'));
const ProjectsView = lazyView(() => import('./components/ProjectsView'));
const TransactionsView = lazyView(() => import('./components/TransactionsView'));
const TasksView = lazyView(() => import('./components/TasksView'));
const SettingsView = lazyView(() => import('./components/SettingsView'));
const UsersView = lazyView(() => import('./components/UsersView'));
const AfterSalesServicesView = lazyView(() => import('./components/AfterSalesServicesView'));
const PackagingDeliveryView = lazyView(() => import('./components/PackagingDeliveryView'));
const SupplierInquiriesView = lazyView(() => import('./components/SupplierInquiriesView'));

export default function App() {
  const store = useERPStore();
  // Counts the sidebar and header show. Server-side, and the last reason this
  // component needed whole collections.
  const badges = useSidebarBadges(!!store.currentUser);
  // Category completion prompt for migrated modules
  const categoryCompletion = useCategoryCompletion();
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    return (localStorage.getItem('erp-theme') as 'light' | 'dark') || 'light';
  });

  useEffect(() => {
    localStorage.setItem('erp-theme', theme);
    if (theme === 'dark') {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  }, [theme]);

  const [activeView, setActiveView] = useState<string>(() => {
    const urlParams = new URLSearchParams(typeof window !== 'undefined' ? window.location.search : '');
    const printModule = urlParams.get('printModule');
    if (printModule) {
      return printModule;
    }
    // A tab opened on one of the application's own links (`appLinks.ts`).
    return readUrlRequest(window.location.search).view;
  });
  const [sidebarOpen, setSidebarOpen] = useState(() => window.matchMedia('(min-width: 1024px)').matches);
  /*
   * The address bar says which screen is open, so a refresh stays on it and a
   * copied address opens it. `replaceState` rather than `pushState`: the back
   * button leaving the application after one module change is what it has
   * always done, and a history entry per menu press would change that for
   * everybody. A print request owns the address (`?printModule=`), so it is
   * left alone. Above every early return — a hook below one is a white page.
   */
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (new URLSearchParams(window.location.search).get('printModule')) return;
    const next = addressForView(window.location.search, activeView);
    if (next !== window.location.search) {
      window.history.replaceState(window.history.state, '', `${window.location.pathname}${next}${window.location.hash}`);
    }
  }, [activeView]);
  /*
   * Where a notification leads.
   *
   * A notice on «اعلان‌ها» led nowhere: the panel's only link was the project
   * name, and the handler behind it was never passed in — so reading «به
   * ارجاع شما پاسخ داده شد» meant going to «پروژه‌ها», finding the job,
   * opening its feed and hunting for the category it was raised under. This
   * is a choice *between* views, so it lives here beside the project jump and
   * the tab jump, and it is **cleared the moment it is applied** for the same
   * reason they are: left in place, coming back to «پروژه‌ها» through the
   * sidebar hours later would silently reopen somebody else's message, and
   * pressing the same notice a second time would do nothing.
   *
   * It replaces a `selectedProjectIdForActivities` state that nothing ever
   * set — the prop was passed, the effect behind it was written, and no caller
   * existed, which is a switch that does nothing wearing the quietest disguise
   * the codebase has.
   */
  const [activityJump, setActivityJump] = useState<ActivityJump | null>(
    () => (typeof window !== 'undefined' ? readUrlRequest(window.location.search).activityJump : null),
  );
  const openActivityJump = (jump: ActivityJump) => {
    setActivityJump(jump);
    setActiveView('projects');
  };
  const [selectedCustomerNameForSearch, setSelectedCustomerNameForSearch] = useState<string | null>(null);

  /*
   * Following a project code into a module.
   *
   * One rule across the application: a project code is a link, and it opens a
   * module already filtered to that job. The **code** travels rather than the
   * id, because every one of those screens searches by text — and because
   * several projects here are genuinely called the same thing, while no two
   * share a code.
   *
   * Held here rather than in each view because it is a hand-off *between*
   * views: the code has to survive the switch, and be cleared by whoever
   * consumed it so that going back to the module later does not silently
   * re-apply a filter nobody asked for.
   */
  const [projectJump, setProjectJump] = useState<{ view: string; term: string } | null>(
    () => (typeof window !== 'undefined' ? readUrlRequest(window.location.search).projectJump : null),
  );
  const openProjectIn = (view: string, term: string) => {
    if (!term) return;
    setProjectJump({ view, term });
    setActiveView(view);
  };
  /** The term this view was opened with, if it was the one asked for. */
  const jumpFor = (view: string) => (projectJump?.view === view ? projectJump.term : undefined);
  const clearJump = () => setProjectJump(null);

  /*
   * Opening a module **on a particular tab**.
   *
   * The same shape as the project jump above and for the same reason: the
   * choice is *between* views, so it cannot live in either of them. «مشاهده
   * فهرست پیگیری» on the front page opened «پیش‌فاکتورها» and landed on the
   * documents tab — the module was right and the screen was the wrong half of
   * it — and «مشاهده و ویرایش نرخ ارزها» opened Settings on «عمومی».
   *
   * Cleared the moment it is applied, exactly as the jump is: left in place,
   * coming back to the module through the sidebar hours later would silently
   * reopen a tab nobody asked for, and a second press of the same button would
   * do nothing at all.
   */
  const [tabJump, setTabJump] = useState<{ view: string; tab: string } | null>(null);
  const openViewTab = (view: string, tab: string) => {
    setTabJump({ view, tab });
    setActiveView(view);
  };
  const tabFor = (view: string) => (tabJump?.view === view ? tabJump.tab : undefined);
  const clearTabJump = () => setTabJump(null);
  const [calendarOpen, setCalendarOpen] = useState<boolean>(false);
  // The header's scratch price calculator — nothing it computes is saved.
  const [calculatorOpen, setCalculatorOpen] = useState<boolean>(false);
  const [triggeredReminders, setTriggeredReminders] = useState<string[]>([]);
  const [activeReminderTask, setActiveReminderTask] = useState<any>(null);
  const [printDocumentRequest, setPrintDocumentRequest] = useState<{ module: string, docId: string, projectId?: string } | null>(() => {
    const urlParams = new URLSearchParams(typeof window !== 'undefined' ? window.location.search : '');
    const printModule = urlParams.get('printModule');
    const printId = urlParams.get('printId');
    if (printModule && printId) {
      // `printProject`: print only that project's piece (a meeting's minutes, from the project's folder).
      return { module: printModule, docId: printId, projectId: urlParams.get('printProject') || undefined };
    }
    return null;
  });
  const [previousView, setPreviousView] = useState<string | null>(null);

  const handleOpenDocument = (module: string, docId: string) => {
    setPreviousView(activeView);
    setPrintDocumentRequest({ module, docId });
    setActiveView(module);
  };

  const handleClearPrintDoc = () => {
    setPrintDocumentRequest(null);
    if (previousView) {
      setActiveView(previousView as any);
      setPreviousView(null);
    } else {
      const urlParams = new URLSearchParams(typeof window !== 'undefined' ? window.location.search : '');
      if (urlParams.get('printModule')) {
        window.close();
      }
    }
  };

  // The two notices that used to live here — "another user changed this record
  // while you were editing it" and "data refreshed from other users" — were
  // both produced by the document store's delta-merge and version polling.
  // Neither exists any more: each screen reads its own data from the server,
  // and a concurrent edit is resolved there rather than reconciled in the
  // browser. With no producers left, the banner had nothing to show.

  // Session lost or expired: a write may not have been saved, so say so plainly.
  const [sessionLost, setSessionLost] = useState(false);
  useEffect(() => {
    return onSessionExpired(() => setSessionLost(true));
  }, []);

  /*
   * The official calendar, once a session exists.
   *
   * `isOfficialHoliday` is called synchronously while somebody types a delivery
   * term, so the days cannot be fetched at the moment they are needed; they are
   * loaded here and pushed into the date helpers, which use the fixed solar
   * days until they land. Never awaited and never able to fail a render — a
   * calendar that will not load leaves the fallback in place rather than
   * stopping anybody working.
   */
  useEffect(() => {
    if (!store.currentUser) return;
    void ensureHolidayCalendar();
  }, [store.currentUser]);

  // Project confirmation upload state
  const [projectToUploadDoc, setProjectToUploadDoc] = useState<Project | null>(null);

  /**
   * Whether this project's award confirmation has already been filed.
   *
   * `kind` is what documents uploaded through the prompt now carry. The name
   * check is for the ones filed before that field existed — the modal builds
   * the default name from this prefix, so it identifies them without a
   * migration.
   */
  const hasConfirmationDocument = (project: Project): boolean =>
    (project.manualDocuments || []).some(
      (doc) => doc.kind === 'projectConfirmation'
        || (doc.name || '').startsWith('تاییدیه_شروع_پروژه'),
    );

  // Watches for a project becoming won. This compared successive renders of
  // store.projects, which comes from database.json — a store the project
  // screens no longer write to, so the statuses never moved and this could not
  // fire. The statuses come from the server now; the transition rules, and the
  // reason for them, live in the hook.
  const wonProject = useWonProjectWatch(!!store.currentUser);

  useEffect(() => {
    if (!wonProject.wonProjectId) return;
    let cancelled = false;

    // The modal edits the record, so it needs the whole thing, not the id.
    void (async () => {
      try {
        const project = detailToProject(await projectsApi.get(wonProject.wonProjectId!));
        if (cancelled) return;

        // Already answered. Nothing recorded that the document had been filed,
        // so the prompt came back on every sign-in for a project whose
        // confirmation was uploaded months ago.
        if (hasConfirmationDocument(project)) {
          wonProject.clear();
          return;
        }
        setProjectToUploadDoc(project);
      } catch (err) {
        console.error('Failed to load the project that was just won:', err);
        if (!cancelled) wonProject.clear();
      }
    })();

    return () => { cancelled = true; };
  }, [wonProject.wonProjectId]);

  /**
   * Files the uploaded confirmation document on the project.
   *
   * This went through the store, which writes to database.json — a store the
   * project screens stopped reading or writing when they moved to the API. The
   * document was therefore uploaded, reported as saved, and then never seen
   * again.
   *
   * The record is re-read here rather than taking the modal's copy: that copy
   * descends from a list projection, and writing it back would blank the
   * project's description, items and milestones. Only the newly added documents
   * are carried over.
   */
  const handleSaveConfirmationDoc = async (
    updatedProject: Project,
    url: string,
    fileName: string,
    folderName: string,
  ) => {
    try {
      const full = detailToProject(await projectsApi.get(updatedProject.id));
      const existing = full.manualDocuments || [];
      const known = new Set(existing.map((doc) => doc.id));
      const added = (updatedProject.manualDocuments || []).filter((doc) => !known.has(doc.id));

      await projectsApi.update(
        updatedProject.id,
        projectToWriteInput({ ...full, manualDocuments: [...existing, ...added] }),
      );
      alert(`مدرک "${fileName}" با موفقیت در پوشه "${folderName}" پروژه ذخیره گردید.`);
    } catch (err) {
      alert('ذخیره مدرک پروژه با خطا مواجه شد.');
      console.error('Failed to save the project confirmation document:', err);
    }
  };
  
  // Snooze options state
  const [showSnoozeOptions, setShowSnoozeOptions] = useState<boolean>(false);
  const [customSnoozeDate, setCustomSnoozeDate] = useState<string>('');
  const [customSnoozeTime, setCustomSnoozeTime] = useState<string>('');

  const handleApplySnooze = (minutes: number) => {
    if (!activeReminderTask) return;

    const now = new Date();
    now.setMinutes(now.getMinutes() + minutes);

    const shamsiDate = toShamsiStr(now);
    const shamsiTime = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

    tasksApi.update(activeReminderTask.id, {
      ...taskToWriteInput(activeReminderTask),
      reminderEnabled: true,
      reminderDate: shamsiDate,
      reminderTime: shamsiTime,
    }).catch(err => {
      console.error('Failed to snooze task:', err);
    });

    setTriggeredReminders(prev => prev.filter(id => id !== activeReminderTask.id));
    setActiveReminderTask(null);
    setShowSnoozeOptions(false);
  };

  const handleSaveCustomSnooze = () => {
    if (!activeReminderTask || !customSnoozeDate || !customSnoozeTime) return;

    tasksApi.update(activeReminderTask.id, {
      ...taskToWriteInput(activeReminderTask),
      reminderEnabled: true,
      reminderDate: customSnoozeDate,
      reminderTime: customSnoozeTime,
    }).catch(err => {
      console.error('Failed to snooze task:', err);
    });

    setTriggeredReminders(prev => prev.filter(id => id !== activeReminderTask.id));
    setActiveReminderTask(null);
    setShowSnoozeOptions(false);
  };

  // Real-time reminders checker effect
  useEffect(() => {
    if (!store.isInitialized || !store.currentUser) return;

    const interval = setInterval(async () => {
      const today = getTodayShamsi();
      const now = new Date();
      const currentTime = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

      try {
        // Fetch tasks with reminders matching current date and time from API
        const response = await fetch(
          `/api/tasks/reminders?date=${encodeURIComponent(today)}&time=${encodeURIComponent(currentTime)}`,
          { credentials: 'same-origin' }
        );

        if (!response.ok) return;

        const data = await response.json();
        if (!data.success || !data.tasks || data.tasks.length === 0) return;

        /*
          The first one not already shown in this session.

          The row carries the `reminderOccurrence` it is owed for, computed by
          the server against the Shamsi calendar, and that string is what an
          acknowledgement names — so answering today's says nothing about next
          Monday's. Keyed by id here only to avoid drawing the same card twice
          before it is answered; the durable half is `reminderAckedFor`.
        */
        const matchingTask = data.tasks.find((t: any) => !triggeredReminders.includes(t.id));

        if (matchingTask) {
          setTriggeredReminders(prev => [...prev, matchingTask.id]);
          setActiveReminderTask(matchingTask);

          // Play clean notification sound using Web Audio API safely
          try {
            const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
            if (AudioContextClass && typeof AudioContextClass === 'function' && AudioContextClass.prototype) {
              const audioCtx = new (AudioContextClass as any)();
              const osc = audioCtx.createOscillator();
              const gain = audioCtx.createGain();
              osc.connect(gain);
              gain.connect(audioCtx.destination);
              osc.type = 'sine';
              osc.frequency.setValueAtTime(880, audioCtx.currentTime);
              gain.gain.setValueAtTime(0.08, audioCtx.currentTime);
              osc.start();
              osc.stop(audioCtx.currentTime + 0.35);
            }
          } catch (e) {
            console.log("Audio notify blocked or failed:", e);
          }
        }
      } catch (err) {
        // Silently fail — reminders are a convenience, not critical
        console.error('Failed to check reminders:', err);
      }
    }, 10000);

    return () => clearInterval(interval);
  }, [store.isInitialized, store.currentUser, triggeredReminders]);

  /*
   * Names the browser tab and points its icon at the logo in settings.
   *
   * Called here, above every early return in this component, because it is a
   * hook. Placed lower — next to the `logoUrl` it reads — it ran only for a
   * signed-in user: the login screen returns before reaching it, so signing in
   * grew the hook count mid-session and React tore the whole tree down with
   * "Rendered more hooks than during the previous render". A white page, and
   * neither the type-checker nor the build can see it coming.
   */
  useBrowserTab(brandLogoUrl(store.settings));

  if (!store.isInitialized) {
    return (
      <div className="min-h-screen bg-slate-900 text-white flex flex-col justify-center items-center gap-3 font-sans">
        <div className="w-10 h-10 border-4 border-sky-500 border-t-transparent rounded-full animate-spin"></div>
        <p className="text-sm font-bold text-slate-300">در حال راه‌اندازی سامانه ERP ابزار تامین ارشیا...</p>
      </div>
    );
  }

  // If there is no user logged in, intercept and show the LoginView
  if (!store.currentUser) {
    // Reaching the login screen means any earlier "session lost" notice has
    // served its purpose; leaving it set would show the modal again after a
    // successful sign-in.
    return (
      <LoginView
        onLogin={async (username, password) => {
          const result = await store.login(username, password);
          if (result.success) setSessionLost(false);
          return result;
        }}
      />
    );
  }

  const renderActiveView = () => {
    // Granular Module Permission Check — some screens have no flag of their
    // own and defer to another module's (see SCREEN_PERMISSION_ALIAS).
    const hasPermission = screenPermitted(store.currentUser, activeView);
    if (!hasPermission) {
      return (
        <div className="bg-white rounded-2xl border border-slate-100 p-8 text-center max-w-lg mx-auto my-12 shadow-sm space-y-4 text-right" dir="rtl">
          <div className="w-16 h-16 bg-rose-50 rounded-full flex items-center justify-center text-rose-500 mx-auto">
            <ShieldAlert size={32} />
          </div>
          <h2 className="text-lg font-bold text-slate-800">عدم دسترسی به ماژول</h2>
          <p className="text-sm text-slate-500 leading-relaxed">
            {/*
              Named from the module catalogue rather than a chain of
              comparisons — that chain covered six of the sixteen modules and
              showed the raw id for the rest.
            */}
            حساب کاربری شما اجازه دسترسی به ماژول «{
              APP_MODULES.find((m) => m.id === activeView)?.name ?? activeView
            }» را ندارد.
            لطفاً در صورت نیاز به این بخش، با مدیریت ارشد سیستم (محمد توکل مقدم) هماهنگ فرمایید.
          </p>
        </div>
      );
    }

    switch (activeView) {
      case 'dashboard':
        return (
          // Every figure it shows is one server request now, so the eight
          // collections it used to be handed are gone.
          <DashboardView
            setActiveTab={setActiveView}
            openViewTab={openViewTab}
            currentUser={store.currentUser}
            settings={store.settings}
          />
        );
      case 'assistant':
        return <ReportAssistant key={store.currentUser?.id} canOpenProjects={screenPermitted(store.currentUser, 'projects')} />;
      case 'customers':
        return (
          // Reads its own data from the API: the eight collections this used to
          // be handed are now queries, not props.
          <CustomersView
            industries={store.settings.dropdownItems.industries}
            settings={store.settings}
            currentUser={store.currentUser}
            initialSearchQuery={selectedCustomerNameForSearch}
            onClearInitialSearchQuery={() => setSelectedCustomerNameForSearch(null)}
          />
        );
      case 'products':
        return (
          // Reads its own data from the API; the stock ledger is a separate
          // paginated query behind its own tab.
          <ProductsView
            categories={store.settings.dropdownItems.categories}
            units={store.settings.dropdownItems.units}
            settings={store.settings}
            currentUser={store.currentUser}
          />
        );
      case 'proformas':
        return (
          <ProformasView
            projectJump={jumpFor('proformas')}
            onProjectJumpApplied={clearJump}
            initialTab={tabFor('proformas')}
            onInitialTabApplied={clearTabJump}
            onOpenProject={(code) => openProjectIn('projects', code)}
            initialPrintDocId={printDocumentRequest?.module === 'proformas' ? printDocumentRequest.docId : undefined}
            onClearInitialPrintDocId={handleClearPrintDoc}
            // Reads its own data from the API; the projects and customers it
            // shows come joined onto the page's rows. Products are now loaded
            // via useEntitySearch inside the component.
            settings={store.settings}
            currentUser={store.currentUser}
            categoryCompletion={categoryCompletion}
          />
        );
      case 'purchaseOrders':
        return (
          <PurchaseOrdersView
            projectJump={jumpFor('purchaseOrders')}
            onProjectJumpApplied={clearJump}
            onOpenProject={(code) => openProjectIn('projects', code)}
            initialPrintDocId={printDocumentRequest?.module === 'purchaseOrders' ? printDocumentRequest.docId : undefined}
            onClearInitialPrintDocId={handleClearPrintDoc}
            // Reads its own data from the API; landed cost and the stock
            // receipt are computed server-side.
            settings={store.settings}
            currentUser={store.currentUser}
            categoryCompletion={categoryCompletion}
          />
        );
      case 'suppliers':
        return (
          // Reads its own data from the API.
          <SuppliersView settings={store.settings} currentUser={store.currentUser} />
        );
      case 'projects':
        return (
          // Reads its own data from the API, including the activity/referral feed
          // — which it now loads per open project instead of being handed every
          // project's category groups to filter.
          <ProjectsView
            categoryCompletion={categoryCompletion}
            onOpenModuleForProject={openProjectIn}
            projectJump={jumpFor('projects')}
            onProjectJumpApplied={clearJump}
            onOpenProject={(code) => openProjectIn('projects', code)}
            onOpenDocument={handleOpenDocument}
            settings={store.settings}
            currentUser={store.currentUser}
            activityJump={activityJump}
            onActivityJumpApplied={() => setActivityJump(null)}
          />
        );
      case 'transactions':
        return (
          <TransactionsView
            currentUser={store.currentUser}
            projectJump={jumpFor('transactions')}
            onProjectJumpApplied={clearJump}
            onOpenProject={(code) => openProjectIn('projects', code)} 
            initialPrintDocId={printDocumentRequest?.module === 'transactions' ? printDocumentRequest.docId : undefined}
            onClearInitialPrintDocId={handleClearPrintDoc}
            // Reads its own data from the API; the per-project financial
            // position is its own paginated query.
            settings={store.settings}
            categoryCompletion={categoryCompletion}
          />
        );
      case 'tasks':
        return (
          // Reads its own data from the API, scoped by assignment. «کارتابل
          // ارجاعات» is a tab in here now rather than a module of its own.
          <TasksView
            categoryCompletion={categoryCompletion}
            settings={store.settings}
            currentUser={store.currentUser}
            initialTab={tabFor('tasks')}
            onInitialTabApplied={clearTabJump}
            onOpenNotification={openActivityJump}
            onOpenProject={openActivityJump}
          />
        );
      case 'meetings':
        return (
          <MeetingsView
            currentUser={store.currentUser}
            settings={store.settings}
            onOpenProject={(code) => openProjectIn('projects', code)}
            initialPrintDocId={printDocumentRequest?.module === 'meetings' ? printDocumentRequest.docId : undefined}
            initialPrintProjectId={printDocumentRequest?.module === 'meetings' ? printDocumentRequest.projectId : undefined}
            onClearInitialPrintDocId={handleClearPrintDoc}
          />
        );
      case 'stuckWork':
        return <StuckWorkView onOpenProject={(code) => openProjectIn('projects', code)} />;
      case 'messaging':
        return (
          <MessagingView
            settings={store.settings}
            onUpdateSettings={store.updateSettings}
            currentUser={store.currentUser}
          />
        );
      case 'adEffectiveness':
        return <AdEffectivenessView settings={store.settings} />;
      case 'referrerCommissions':
        return <ReferrerCommissionsView />;
      case 'packagingDelivery':
        return (
          <PackagingDeliveryView
            projectJump={jumpFor('packagingDelivery')}
            onProjectJumpApplied={clearJump}
            onOpenProject={(code) => openProjectIn('projects', code)}
            initialPrintDocId={printDocumentRequest?.module === 'packagingDelivery' ? printDocumentRequest.docId : undefined}
            onClearInitialPrintDocId={handleClearPrintDoc}
            settings={store.settings}
            currentUser={store.currentUser}
            categoryCompletion={categoryCompletion}
          />
        );

      case 'afterSalesServices':
        return (
          <AfterSalesServicesView
            initialPrintDocId={printDocumentRequest?.module === 'afterSalesServices' ? printDocumentRequest.docId : undefined}
            onClearInitialPrintDocId={handleClearPrintDoc}
            settings={store.settings}
            currentUser={store.currentUser}
            categoryCompletion={categoryCompletion}
          />
        );
      case 'supplierInquiries':
        return (
          <SupplierInquiriesView
            settings={store.settings}
            currentUser={store.currentUser}
            categoryCompletion={categoryCompletion}
          />
        );
      case 'settings':

        return (
          <SettingsView 
            initialTab={tabFor('settings')}
            onInitialTabApplied={clearTabJump}
            settings={store.settings}
            updateSettings={store.updateSettings}
            applyServerSettings={store.applyServerSettings}
            userRole={store.userRole}
            changeRole={store.changeRole}
            currentUser={store.currentUser}
          />
        );
      case 'users':
        return (
          <UsersView
            settings={store.settings}
            currentUser={store.currentUser}
          />
        );
      default:
        return <div className="text-slate-500">محیط در حال ساخت...</div>;
    }
  };


  const logoUrl = brandLogoUrl(store.settings);
  const isStandalone = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('standalone') === 'true';

  return (
    <div className={`flex h-screen bg-slate-50 font-sans text-right ${isStandalone ? 'p-0' : ''}`} dir="rtl">
      
      {/* Sidebar Navigation */}
      {!isStandalone && (
        <Sidebar 
          activeTab={activeView} 
          setActiveTab={setActiveView} 
          workCount={badges.openWork}
          lowStockCount={badges.lowStock}
          userRole={store.userRole}
          changeRole={store.changeRole}
          currentUser={store.currentUser}
          onLogout={store.logout}
          sidebarModuleOrder={store.settings.sidebarModuleOrder}
          isOpen={sidebarOpen}
          setIsOpen={setSidebarOpen}
          logoUrl={logoUrl}
        />
      )}

      {/* Main Panel Content Area */}
      <main className="flex-1 flex flex-col h-screen overflow-hidden">
        {!isStandalone && (
          <header className="bg-white border-b border-slate-200 px-3 sm:px-6 py-3 flex items-center justify-between z-10 shrink-0">
            <div className="flex items-center gap-3">
              <button
                onClick={() => setSidebarOpen(!sidebarOpen)}
                className="p-1.5 hover:bg-slate-100 text-slate-600 rounded-lg transition"
                title={sidebarOpen ? "بستن منو" : "باز کردن منو"}
              >
                <Menu size={20} />
              </button>
              <div className="font-bold text-slate-800 text-sm md:text-base hidden sm:block">سیستم مدیریت منابع سازمانی</div>
            </div>
            <div className="flex items-center gap-1 sm:gap-4 mr-auto">
               {screenPermitted(store.currentUser, 'assistant') && (
                 <AssistantDrawer title="دستیار هوشمند" key={store.currentUser.id}>
                   {() => <ViewErrorBoundary>
                     <Suspense fallback={<p className="p-4 text-sm">در حال بارگذاری گزارش‌ها…</p>}>
                       <ReportAssistant canOpenProjects={screenPermitted(store.currentUser, 'projects')} />
                     </Suspense>
                   </ViewErrorBoundary>}
                 </AssistantDrawer>
               )}
               <button 
                 onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
                 className="text-slate-500 hover:text-amber-500 transition p-1"
                 title={theme === 'dark' ? "تغییر به پوسته روشن" : "تغییر به پوسته تیره"}
               >
                 {theme === 'dark' ? <Sun size={22} className="text-amber-400" /> : <Moon size={22} />}
               </button>
               {/*
                 Both icons go through the tab hand-off above.

                 They used to set a `referralsTab` state of their own, which
                 seeded the screen's tab on mount and nothing else — so
                 pressing the bell while «وظایف و پیگیری» was already open
                 changed the value here and left the module sitting on «تخته
                 کار», which is how it was reported. They name one of that
                 screen's **own** tab keys, so there is no third spelling to
                 translate on the way in.
               */}
               <button 
                 className="relative text-slate-500 hover:text-amber-600 transition p-1"
                 onClick={() => openViewTab('tasks', 'board')}
                 title="کارتابل: وظایف و ارجاع‌های باز (تخته کار)"
               >
                 <Inbox size={22} />
                 {/*
                   The whole workload, not half of it.

                   This counted only the referrals while the calendar beside it
                   counted only the tasks — two numbers for one question, on two
                   icons, and neither answered «چقدر کار روی دستم مانده». It is
                   `openWork` now, the same figure the sidebar's «وظایف و
                   پیگیری» badge draws.
                 */}
                 {badges.openWork > 0 && (
                   <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 bg-amber-500 text-[10px] font-bold flex justify-center items-center rounded-full text-white shadow-sm border-2 border-white">
                     {badges.openWork}
                   </span>
                 )}
               </button>
               <button 
                 className="relative text-slate-500 hover:text-sky-600 transition p-1"
                 onClick={() => setCalendarOpen(true)}
                 title="تقویم پیگیری و وظایف روزانه"
               >
                 {/*
                   No badge here. The calendar is a way of *looking* at the
                   work, not a second count of it — the number lives on the
                   inbox icon, once.
                 */}
                 <Calendar size={22} />
               </button>
               <button
                 className="relative text-slate-500 hover:text-emerald-600 transition p-1"
                 onClick={() => setCalculatorOpen(true)}
                 title="ماشین حساب قیمت (فقط محاسبه، چیزی ثبت نمی‌شود)"
                 id="header-price-calculator"
               >
                 <Calculator size={22} />
               </button>
               <button 
                 className="relative text-slate-500 hover:text-rose-600 transition p-1"
                 onClick={() => openViewTab('tasks', 'inbox')}
                 title="اعلان‌های سیستم"
               >
                 <Bell size={22} />
                 {badges.unreadNotifications > 0 && (
                   <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 bg-rose-500 text-[10px] font-bold flex justify-center items-center rounded-full text-white shadow-sm border-2 border-white">
                     {badges.unreadNotifications}
                   </span>
                 )}
               </button>
               <WhatsNew key={store.currentUser.id} userId={store.currentUser.id} />
            </div>
          </header>
        )}

        <div className={`flex-1 overflow-y-auto ${isStandalone ? 'p-0 bg-white' : 'p-4 md:p-8 space-y-6'}`}>
          <ViewErrorBoundary key={activeView}>
            <Suspense fallback={<div className="flex items-center justify-center py-24 text-sm text-slate-500" dir="rtl">در حال بارگذاری…</div>}>
              {renderActiveView()}
            </Suspense>
          </ViewErrorBoundary>
        </div>
      </main>

      {/* Session lost — blocking, because unsaved changes may have been rejected */}
      {sessionLost && (
        <div className="fixed inset-0 bg-slate-900/70 backdrop-blur-sm z-[1400] flex items-center justify-center p-4" dir="rtl">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-100 w-full max-w-md overflow-hidden">
            <div className="bg-rose-500 p-4 text-white flex items-center gap-3">
              <ShieldAlert size={22} />
              <h3 className="font-bold text-sm sm:text-base">نشست شما پایان یافته است</h3>
            </div>
            <div className="p-5 space-y-3 text-right">
              <p className="text-xs text-slate-600 leading-relaxed">
                دسترسی شما به سامانه منقضی شده یا سطح دسترسی‌تان تغییر کرده است.
                <strong className="text-rose-600"> آخرین تغییراتی که ثبت کرده‌اید ممکن است ذخیره نشده باشد.</strong>
              </p>
              <p className="text-xs text-slate-500 leading-relaxed">
                لطفاً دوباره وارد شوید و صحت آخرین اطلاعاتی که ثبت کردید را بررسی کنید.
              </p>
              <button
                onClick={() => { store.logout(); window.location.reload(); }}
                className="w-full py-2.5 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-bold transition"
              >
                ورود دوباره به سامانه
              </button>
            </div>
          </div>
        </div>
      )}

      {calculatorOpen && <HeaderPriceCalculator onClose={() => setCalculatorOpen(false)} />}

      {/* Task Calendar Modal */}
      <TaskCalendarModal
        isOpen={calendarOpen} 
        onClose={() => setCalendarOpen(false)} 
        currentUser={store.currentUser}
      />

      {/* Active Reminder Alert Modal */}
      {activeReminderTask && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-fade-in" dir="rtl">
          <div className="bg-white rounded-2xl shadow-xl border border-slate-100 w-full max-w-md overflow-hidden animate-scale-in flex flex-col">
            <div className="bg-amber-500 p-4 text-white flex items-center gap-3 shrink-0">
              <div className="bg-white/10 p-2 rounded-xl text-white animate-bounce">
                <Bell size={24} />
              </div>
              <div>
                <h3 className="font-bold text-sm sm:text-base text-white">یادآوری زمان‌بندی شده وظیفه</h3>
                <p className="text-white/80 text-[10px] sm:text-xs">سیستم خودکار یادآوری ابزار تامین ارشیا</p>
              </div>
            </div>

            <div className="p-5 space-y-4 text-right overflow-y-auto max-h-[calc(100vh-10rem)]">
              {!showSnoozeOptions ? (
                <>
                  <div className="space-y-1">
                    <span className="text-[10px] text-amber-600 font-bold bg-amber-50 px-2 py-0.5 rounded border border-amber-100 inline-block">
                      سررسید و موعد مقرر اقدام
                    </span>
                    <h4 className="font-bold text-base text-slate-800 leading-snug">
                      {activeReminderTask.title}
                    </h4>
                  </div>

                  {activeReminderTask.description && (
                    <p className="text-xs text-slate-500 bg-slate-50 p-3 rounded-lg border border-slate-100 leading-relaxed">
                      {activeReminderTask.description}
                    </p>
                  )}

                  <div className="flex items-center gap-4 text-xs text-slate-400 border-t border-slate-100 pt-3">
                    <div className="flex items-center gap-1.5">
                      <User size={12} />
                      <span>مسئول: {activeReminderTask.assignedTo || 'شخصی (خود شما)'}</span>
                    </div>
                    <div className="flex items-center gap-1.5 mr-auto font-mono">
                      <Clock size={12} />
                      <span>
                        زمان یادآور: {activeReminderTask.reminderRepeat
                          ? describeReminder(activeReminderTask, getTodayShamsi())
                          : activeReminderTask.reminderTime}
                      </span>
                    </div>
                  </div>

                  <div className="flex gap-2 pt-2">
                    <button
                      onClick={() => {
                        tasksApi.update(activeReminderTask.id, {
                          ...taskToWriteInput(activeReminderTask),
                          status: 'انجام شده'
                        }).catch(err => {
                          console.error('Failed to update task:', err);
                        });
                        setActiveReminderTask(null);
                        setShowSnoozeOptions(false);
                      }}
                      className="flex-1 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-semibold transition flex items-center justify-center gap-1.5 shadow-md shadow-emerald-500/10 cursor-pointer"
                    >
                      <CheckCircle2 size={14} />
                      تغییر وضعیت به انجام شده
                    </button>
                    {/*
                      «دیدم» — the plain dismiss this dialog never had.

                      Its only two answers used to be «mark the task done» and
                      «snooze», and neither is what somebody means about a
                      *repeating* reminder: the task is not finished, and it is
                      not being pushed to a different hour. Acknowledging names
                      the occurrence, so it is quiet for the rest of today and
                      speaks again on its own next day, and unlike the in-memory
                      list it survives a refresh.
                    */}
                    <button
                      onClick={() => {
                        if (activeReminderTask.reminderOccurrence) {
                          tasksApi.ackReminder(
                            activeReminderTask.id, activeReminderTask.reminderOccurrence,
                          ).catch((err) => console.error('Failed to acknowledge reminder:', err));
                        }
                        setActiveReminderTask(null);
                        setShowSnoozeOptions(false);
                      }}
                      className="px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-semibold transition cursor-pointer"
                    >
                      دیدم
                    </button>
                    <button
                      onClick={() => {
                        const now = new Date();
                        setCustomSnoozeDate(getTodayShamsi());
                        setCustomSnoozeTime(`${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`);
                        setShowSnoozeOptions(true);
                      }}
                      className="px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-semibold transition cursor-pointer"
                    >
                      بعداً
                    </button>
                  </div>
                </>
              ) : (
                <div className="space-y-4 animate-fade-in">
                  <div className="border-b border-slate-100 pb-3 text-right">
                    <h4 className="font-bold text-sm text-slate-800">تعیین زمان یادآوری بعدی</h4>
                    <p className="text-[10px] text-slate-400 mt-1">زمان مناسب برای یادآوری مجدد این وظیفه را مشخص کنید:</p>
                  </div>

                  {/* Quick Snooze Presets */}
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      onClick={() => handleApplySnooze(10)}
                      className="p-2.5 bg-slate-50 hover:bg-amber-50 hover:text-amber-700 border border-slate-200 hover:border-amber-300 rounded-xl text-xs font-medium transition cursor-pointer text-center"
                    >
                      ۱۰ دقیقه دیگر
                    </button>
                    <button
                      onClick={() => handleApplySnooze(30)}
                      className="p-2.5 bg-slate-50 hover:bg-amber-50 hover:text-amber-700 border border-slate-200 hover:border-amber-300 rounded-xl text-xs font-medium transition cursor-pointer text-center"
                    >
                      ۳۰ دقیقه دیگر
                    </button>
                    <button
                      onClick={() => handleApplySnooze(60)}
                      className="p-2.5 bg-slate-50 hover:bg-amber-50 hover:text-amber-700 border border-slate-200 hover:border-amber-300 rounded-xl text-xs font-medium transition cursor-pointer text-center"
                    >
                      ۱ ساعت دیگر
                    </button>
                    <button
                      onClick={() => handleApplySnooze(1440)}
                      className="p-2.5 bg-slate-50 hover:bg-amber-50 hover:text-amber-700 border border-slate-200 hover:border-amber-300 rounded-xl text-xs font-medium transition cursor-pointer text-center"
                    >
                      فردا همین ساعت
                    </button>
                  </div>

                  <div className="relative flex py-2 items-center">
                    <div className="flex-grow border-t border-slate-200"></div>
                    <span className="flex-shrink mx-4 text-[10px] font-bold text-slate-400 bg-white px-2">یا تاریخ و ساعت دلخواه</span>
                    <div className="flex-grow border-t border-slate-200"></div>
                  </div>

                  {/* Custom Shamsi Date & Time Selector */}
                  <div className="space-y-3">
                    <div>
                      <ShamsiDatePicker
                        label="تاریخ یادآوری مجدد"
                        required
                        value={customSnoozeDate}
                        onChange={(val) => setCustomSnoozeDate(val)}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-xs font-semibold text-slate-500 block">ساعت یادآوری مجدد</label>
                      <input
                        type="time"
                        required
                        value={customSnoozeTime}
                        onChange={(e) => setCustomSnoozeTime(e.target.value)}
                        className="w-full border border-slate-200 rounded-lg px-3 py-1.5 text-sm focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500 outline-none text-right font-mono"
                      />
                    </div>
                  </div>

                  <div className="flex gap-2 pt-2 border-t border-slate-100">
                    <button
                      onClick={handleSaveCustomSnooze}
                      className="flex-1 py-2.5 bg-amber-500 hover:bg-amber-600 text-white rounded-xl text-xs font-semibold transition flex items-center justify-center gap-1.5 shadow-md shadow-amber-500/10 cursor-pointer text-center"
                    >
                      ثبت زمان یادآوری جدید
                    </button>
                    <button
                      onClick={() => setShowSnoozeOptions(false)}
                      className="px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-semibold transition cursor-pointer"
                    >
                      بازگشت
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}


      {/* Category completion prompt. There were two of these: this one, and a
          twin driven by store.completionPrompt, which only the store's own dead
          mutations could ever set — so it could not fire. */}
      <ConfirmModal
        isOpen={!!categoryCompletion.prompt}
        onClose={() => categoryCompletion.dismissPrompt()}
        onConfirm={async () => {
          await categoryCompletion.confirmCompletion();
        }}
        title={categoryCompletion.prompt?.mode === 'reopen' ? 'بازگشایی دسته‌بندی' : 'اتمام کار فعالیت'}
        message={categoryCompletion.prompt?.message || ''}
        confirmText={categoryCompletion.prompt?.mode === 'reopen' ? 'بله، دوباره باز شود' : 'بله، تغییر یابد'}
        cancelText="انصراف"
      />

      {/* Project Confirmation Upload Modal */}
      <ProjectConfirmationUploadModal
        isOpen={!!projectToUploadDoc}
        project={projectToUploadDoc}
        onClose={() => { setProjectToUploadDoc(null); wonProject.clear(); }}
        onSave={handleSaveConfirmationDoc}
      />
    </div>
  );
}

