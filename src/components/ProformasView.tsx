import { comparableCode, type SupplierOffer } from "../utils/agentHandoff";
import { advisorTechnicalPatch } from "../utils/proformaAdvisorPatch";
import { advisorPriceBeforeTax } from "../utils/proformaAdvisorPricing";
import { newAdvisorDraftId } from "../utils/proformaAdvisorScope";
import { MAX_TAG_NUMBERS_LENGTH } from '../utils/tagNumbers';
import CustomerEditButton from './CustomerEditButton';
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useExchangeRates } from '../api/exchangeRates';
import { ACTIVITY_CATEGORY } from '../utils/activityCategories';
import { inlineDocumentAssets } from '../utils/inlineAssets';
import { namePrefixFor } from '../utils/honorific';
import { manualLineCategoryOptions } from "../utils/productCategories";
import {
  recipientDisplayName,
  resolveSentRecipients,
  selfRecipientName,
  sentRecipientsRefusal,
} from '../utils/proformaRecipients';
import {
  Plus,
  Search,
  Filter,
  FileText,
  Edit,
  Trash2,
  CheckCircle,
  Check,
  XCircle,
  Ban,
  AlertCircle,
  Eye,
  PlusCircle,
  Bot,
  MinusCircle,
  X,
  FileSpreadsheet,
  Settings,
  Building,
  Copy,
  Package,
  Maximize2,
  Minimize2,
  Calculator,
  Warehouse,
  CheckCircle2,
  Loader2,
} from "lucide-react";
import {
  Proforma,
  Customer,
  Project,
  Product,
  ProductVariant,
  ProformaItem,
  ERPSettings,
  User,
} from "../types";
import { getTodayShamsi, addDaysToShamsi } from "../dateUtils";
import ShamsiDatePicker from "./ShamsiDatePicker";
import { getProformaOutcomeStatus } from "../useERPStore";
import { uploadFile } from "../imageUtils";
import { SPEC_IMAGE_FOLDER } from "../utils/specImages";
import ConfirmModal from "./ConfirmModal";
import DeleteActivitiesOption from './DeleteActivitiesOption';
import { productPickerLabel } from "../utils/productPickerLabel";
import { SearchableSelect } from "./SearchableSelect";
import { ApiError } from "../api/client";
import { proformasApi, type ProformaDetail, type ProformaWriteInput } from "../api/proformas";
import ProjectOutcomeNotesFields from "./ProjectOutcomeNotesFields";
import type { ProjectOutcomeNotes } from "../utils/projectOutcomeNotes";
import { customersApi, type CustomerRow } from "../api/customers";
import { useEntitySearch } from "../api/useEntitySearch";
import { productsApi, type ProductRow } from "../api/products";
import { projectsApi, type ProjectRow } from "../api/projects";
import { createCustomerWithLinks, findServerDuplicates } from "../api/customerAdapter";
import { productToWriteInput, detailToProduct, rowToProduct } from "../api/productAdapter";
import { projectToWriteInput, detailToProject } from "../api/projectAdapter";
import { detailToProforma, proformaToWriteInput, rowToProforma } from "../api/proformaAdapter";
import { calcSeedOf } from "../api/productAdapter";
import { canSeeCosts, hasModulePermission } from "../utils/permissions";
import CompetitorsTab, { CompetitorFields } from "./CompetitorsTab";
import { CompetitorRow, competitorsApi } from "../api/competitors";
import {
  COST_SOURCES, COST_SOURCE_LABELS, landedUnitCostOf, lineNeedsCost, linesMissingCost,
} from "../utils/costOfGoods";
import { isPartial } from "../api/partial";
import { type CopyMode, isTerminalOutcome, technicalDocumentStatus } from "../utils/salesFollowUp";
import SalesFollowUpTab from "./SalesFollowUpTab";
import { useProformaList } from "../api/useProformaList";
import { useUserDirectory } from "../api/useUserDirectory";
import { useModuleNotes } from "../api/moduleNotes";
import QuickAddModal from "./QuickAddModal";
import { formatMoney } from "../numUtils";
import { printHtmlDocument } from "../utils/printDocument";
import { DocumentPreview } from "./DocumentPreview";
import ModuleNotesSection from "./ModuleNotesSection";
import NoteFollowUpBar from "./NoteFollowUpBar";
import { useNextAction } from "../utils/useNextAction";
import { NextActionPrompt } from "./NextActionModal";
import CustomerAgreementAlert from "./CustomerAgreementAlert";
import { isFieldRequired, renderFieldLabelWithAsterisk } from "../utils/requiredFields";
import { buildCustomerOptions, buildCustomerOptionsFromSubset } from "../utils/customerLabel";
import { useProjectJump } from "../api/useProjectJump";
import ProjectCodeLink from "./ProjectCodeLink";
import { renderProformaDocument } from "../utils/proformaDocument";
import { DEFAULT_ORIGIN_COUNTRY, ORIGIN_COUNTRIES, originFlag } from "../utils/originCountries";
import { getContactInfoError } from "../utils/customerValidation";
import { getCodeError, cleanCode } from "../utils/documentCodes";
import type { DuplicateMatch } from "../utils/customerDuplicates";
import DuplicateCustomerModal from "./DuplicateCustomerModal";
import PriceCalculatorModal from "./PriceCalculatorModal";
import { getCombinedFeaturePrice } from "../utils/skuUtils";
import ProductConfiguratorModal from "./ProductConfiguratorModal";
import ProductAdvisorModal from "./ProductAdvisorModal";
import NumberField from "./NumberField";
import type { SuggestedItem } from "../api/assistant";
import { suggestionSpecText } from "../utils/advisorSuggestion";
import ProformaDeviationFields from './ProformaDeviationFields';
import { deviationRefusal, hasDeviations, filledDeviationEntries, MAX_DEVIATIONS_PER_LINE } from '../utils/deviations';
import RichTextField from "./RichTextField";
import {
  DELIVERY_READY_UNIT, getDeliverySummary, setNoDeviationStatement, updateNotesForItems,
} from "../utils/deliveryNotes";
import { copiedProformaDates } from "../utils/proformaCopy";
import {
  attributesFromSelections, describeProductSpec, mergeSpecText, selectionsFromSpecText, specLinesFrom,
} from "../utils/productConfig";
import { ensureVariantForAttributes, updateProductById as applyProductChange } from "../api/productVariants";
import { mapCurrencyToEnglish, priceInWarehouseCurrency, roundCurrency } from "../utils/finance";
import { computeProformaTotals, DEFAULT_PROFORMA_VAT_PERCENT, UNPRICED_PROFORMA_TOTALS } from "../utils/proformaTotals";
import type { useCategoryCompletion } from "../api/useCategoryCompletion";
import { REQUEST_REVIEW_CATEGORY } from "../utils/requestReview";
import { PROJECT_STATUSES, proformaKindOf, shouldRenumberProforma } from "../utils/moduleStatuses";
import { roundInCurrency, sellingFromCost, skuCostCalcSeed, skuProfitPct } from "../utils/skuCostPricing";

// Helper functions for dynamic delivery time notes generation
/**
 * Proformas screen.
 *
 * Reads through the API. The projects and customers it needs are the ones the
 * server joined onto the page's rows — the screen groups by project and labels
 * rows by customer, neither of which requires the whole table.
 */
interface ProformasViewProps {
  /**
   * A project code this screen was opened with — see `openProjectIn` in
   * `App.tsx`. Applied to the search box once and then cleared, so returning
   * to the module later does not silently re-apply a filter nobody asked for.
   */
  projectJump?: string;
  onProjectJumpApplied?: () => void;
  /**
   * A tab this screen was opened on, from another screen — see `tabJump` in
   * `App.tsx`. Applied once and then cleared by the caller, exactly as the
   * project jump is.
   */
  initialTab?: string;
  onInitialTabApplied?: () => void;

  /** Follows a project code printed on this screen back to «پروژه‌ها». */
  onOpenProject?: (code: string) => void;

  initialPrintDocId?: string;
  onClearInitialPrintDocId?: () => void;
  settings: ERPSettings;
  // The five proforma mutations are no longer props: the view calls the API
  // directly, so the totals and the derived outcome come back from the server
  // that computed them. Quick-add helpers (addCustomer, addProduct, updateCustomer)
  // are now defined locally and call the API directly.
  users?: User[];
  currentUser?: User | null;
  transactions?: any;
  packagingDeliveries?: any;
  categoryCompletion?: ReturnType<typeof useCategoryCompletion>;
}
type DraftProformaItem = Omit<ProformaItem, "id" | "totalPriceRIYAL"> & { id?: string; editorKey: number };

const positiveRate = (rate: number | null | undefined): number =>
  typeof rate === "number" && Number.isFinite(rate) && rate > 0 ? rate : 0;

export default function ProformasView({
  projectJump, onProjectJumpApplied, onOpenProject,
  initialTab, onInitialTabApplied,
  initialPrintDocId,
  onClearInitialPrintDocId,
  settings,
  currentUser = null,
  categoryCompletion,
}: ProformasViewProps) {
  // Rates are read here rather than handed down: they are a short shared list
  // that changes during the day, and a stale one misprices a document.
  const { rates: exchangeRates } = useExchangeRates();

  const list = useProformaList();
  const [groupByProject, setGroupByProject] = useState(true);
  // The project code this screen was opened with, applied to its search box.
  useProjectJump(projectJump, list.setSearch, onProjectJumpApplied);
  const search = list.search;
  const setSearch = list.setSearch;

  /** The page of proformas, in the shape this screen's markup expects. */
  const proformas = React.useMemo(() => list.rows.map(rowToProforma), [list.rows]);

  /**
   * The projects and customers referenced by the page, assembled from what the
   * server joined onto each row. The screen groups by project and labels rows by
   * customer; neither needs the whole table for that.
   */
  const rowProjects = React.useMemo(() => {
    const seen = new Map<string, Project>();
    for (const row of list.rows) {
      if (row.project && !seen.has(row.project.id)) {
        seen.set(row.project.id, {
          id: row.project.id,
          code: row.project.code,
          name: row.project.name,
          status: row.project.status,
          customerId: row.project.customer?.id ?? row.customerId,
          // The group header prints this; it had no source at all and so read
          // «کارفرما: نامشخص» on every group.
          customerName: row.project.customer?.companyName ?? "",
        } as Project);
      }
    }
    return [...seen.values()];
  }, [list.rows]);


  /*
   * Every customer this screen might have to name or ask a question about.
   *
   * The buyers of the proformas on the page, *and* whatever the modal's picker
   * currently holds — which includes the buyer that is selected, pinned there
   * by the picker whether or not the search happens to return it.
   *
   * The page alone was not enough, and the consequences were not cosmetic. The
   * save path decided «is this buyer a company?» by looking the id up here, and
   * for a customer the page did not contain the answer was "no": the contact
   * and their honorific were dropped, and the stored buyer name became
   * "مشتری نامشخص". The picker's rows also carry the gender the form derives
   * the honorific from, which the page rows never did.
   *
   * Declared after the picker it reads, so the picker is defined above.
   */
  const pageCustomers = React.useMemo(() => {
    const seen = new Map<string, Customer>();
    for (const row of list.rows) {
      if (row.customer && !seen.has(row.customer.id)) {
        seen.set(row.customer.id, {
          id: row.customer.id,
          companyName: row.customer.companyName,
          customerType: row.customer.customerType,
        } as Customer);
      }
    }
    return [...seen.values()];
  }, [list.rows]);

  const { users } = useUserDirectory();

  /** Reports a failed call using the server's own Persian sentence. */
  const reportError = (err: unknown, fallback: string) => {
    if (err instanceof ApiError) {
      alert(err.message);
      return;
    }
    // Not a refusal from the server: a bug on this side, and until now it read
    // exactly like one — the same generic sentence, with the real cause only in
    // a console nobody has open. The detail goes on the alert too.
    console.error(fallback, err);
    alert(`${fallback}\n\n${(err as Error)?.message ?? String(err)}`);
  };

  /**
   * Quick-add helpers for inline forms — call the API directly rather than
   * relying on store methods passed as props.
   */
  const addCustomer = async (customer: Omit<Customer, "id" | "createdAt">) => {
    try {
      return await createCustomerWithLinks(customer as any);
    } catch (err) {
      reportError(err, 'ثبت مشتری با خطا مواجه شد.');
      return null;
    }
  };

  /**
   * Links a just-quick-added contact to the proforma's customer.
   *
   * A link is a relationship the server keeps on both sides, so it has its own
   * endpoint. This used to save the entire customer record instead, which never
   * persisted the link at all — `customerToWriteInput` deliberately omits it —
   * and, being fed from a picker row, blanked the customer's address and notes
   * on the way past.
   */
  const linkCustomerTo = async (customer: Customer | undefined, newId: string) => {
    if (!customer) return;
    const linked = Array.from(new Set([...(customer.linkedCustomerIds || []), newId]));
    try {
      await customersApi.setLinks(customer.id, linked);
    } catch (err) {
      reportError(err, 'ثبت ارتباط مشتری با خطا مواجه شد.');
    }
  };

  const addProduct = async (product: Omit<Product, "id" | "stockLevel"> & { stockLevel?: number }) => {
    try {
      const created = await productsApi.create(productToWriteInput(product as any));
      return detailToProduct(created);
    } catch (err) {
      reportError(err, 'ثبت کالا با خطا مواجه شد.');
      return null;
    }
  };

  /**
   * Writes a change back to a catalogue product, on top of the whole record.
   *
   * Pricing a line here updates the product or variant it came from — that is
   * the pre-migration behaviour, and it was safe while the store held complete
   * products. It is not safe now: `products` on this screen is the picker's
   * search projection, which hardcodes empty `variants`, `features`,
   * `configRules` and `images` and carries no price-calculator inputs. Writing
   * one of those back erased all of it, and replaced the product's variants
   * with whichever single one was being edited.
   *
   * So the caller says what to change and this loads the real record to change
   * it on.
   */
  const updateProductById = async (
    productId: string,
    mutate: (full: Product) => Product,
  ): Promise<Product | null> => {
    try {
      // One implementation, shared with the supplier-inquiry form; this wrapper
      // only adds the error reporting this screen wants.
      return await applyProductChange(productId, mutate);
    } catch (err) {
      reportError(err, 'ثبت تغییرات کالا با خطا مواجه شد.');
      return null;
    }
  };

  const addProject = async (project: Omit<Project, "id" | "code" | "creationDate"> & { customValues?: Record<string, any> }) => {
    try {
      const created = await projectsApi.create(projectToWriteInput(project as any));
      return detailToProject(created);
    } catch (err) {
      reportError(err, 'ثبت پروژه با خطا مواجه شد.');
      return null;
    }
  };

  /**
   * Writes, keeping the shapes the form already builds.
   *
   * Totals are not sent: the server recomputes every one from the lines it
   * stores, so the form's arithmetic is a preview rather than the record.
   */
  /**
   * Returns the created record, which the revision flow needs.
   *
   * After saving a new version the screen has to ask what should happen to the
   * one it replaced, and that question names both documents — so the caller
   * needs the number the server issued, not just to know the save worked.
   */
  const addProforma = async (
    data: Partial<Proforma>,
    { askReopen = true, advisorDraftId }: { askReopen?: boolean; advisorDraftId?: string } = {},
  ): Promise<ProformaDetail | null> => {
    try {
      const created = await proformasApi.create({ ...proformaToWriteInput(data), ...(advisorDraftId ? { advisorDraftId } : {}) });
      list.refresh();
      // A quotation written into a category this project has already closed —
      // the next version after a cancelled one — asks whether to reopen it.
      if (askReopen) offerCategoryReopen(created.projectId ?? data.projectId, created.proformaNumber);
      // Issuing a quotation is what «بررسی درخواست» was for, so it asks
      // whether that category is finished — only while it is still open.
      offerRequestReviewClose(created.projectId ?? data.projectId, created.proformaNumber);
      return created;
    } catch (err) {
      reportError(err, 'ثبت پیش‌فاکتور با خطا مواجه شد.');
      return null;
    }
  };

  /** See `useCategoryCompletion.promptCloseIfOpen` — it asks only while the group is open. */
  const offerRequestReviewClose = (projectId: string | null | undefined, proformaNumber: string) => {
    void categoryCompletion?.promptCloseIfOpen({
      projectId,
      categoryName: REQUEST_REVIEW_CATEGORY,
      message: `پیش‌فاکتور ${proformaNumber} برای این پروژه صادر شد. آیا می‌خواهید وضعیت فعالیت‌های «${REQUEST_REVIEW_CATEGORY}» این پروژه را به «اتمام کار» تغییر دهید؟`,
    });
  };

  /** See `useCategoryCompletion.promptReopen` — it asks only when the group is closed. */
  const offerCategoryReopen = (projectId: string | null | undefined, proformaNumber: string) => {
    void categoryCompletion?.promptReopen({
      projectId,
      categoryName: ACTIVITY_CATEGORY.PROFORMAS,
      reason: `پیش‌فاکتور ${proformaNumber} برای این پروژه ثبت شد.`,
    });
  };

  const updateProforma = async (pf: Proforma, projectOutcomeNotes?: ProformaWriteInput["projectOutcomeNotes"]) => {
    try {
      const saved = await proformasApi.update(pf.id, { ...proformaToWriteInput(pf), projectOutcomeNotes });
      list.refresh();
      return saved;
    } catch (err) {
      reportError(err, 'ثبت تغییرات پیش‌فاکتور با خطا مواجه شد.');
      return null;
    }
  };

  const updateProformaStatus = async (
    id: string,
    status: Proforma['status'],
    lossReason?: string,
    sentMethod?: string,
    sentRecipients?: string[],
  ) => {
    try {
      /*
       * The proforma as it stands, for its project and its outcome.
       *
       * Read from the server rather than from `list.rows`: a proforma the
       * current page does not contain gave no project id at all, and the prompt
       * below is skipped without one.
       */
      const oldProforma = list.rows.find(r => r.id === id)
        ?? await proformasApi.get(id).catch(() => null);
      const oldOutcome = oldProforma?.outcomeStatus;

      await proformasApi.update(id, {
        status,
        lossReason: lossReason ?? null,
        sentMethod: sentMethod ?? null,
        sentRecipients,
        // "Cancelled" is a flag rather than a status on the server, because the
        // outcome is otherwise derived from the lines.
        isCancelled: status === 'لغو شده',
      });
      list.refresh();

      // Check if we should prompt for category completion
      if (categoryCompletion && oldProforma?.projectId) {
        // Fetch the updated proforma to get the new outcome
        const updated = await proformasApi.get(id);
        const newOutcome = updated.outcomeStatus;

        // If outcome changed to winner or semi-winner, prompt
        if (oldOutcome !== newOutcome &&
            (newOutcome === 'تأیید شده (برنده)' || newOutcome === 'نیمه برنده')) {
          categoryCompletion.promptCompletion({
            projectId: oldProforma.projectId,
            categoryName: ACTIVITY_CATEGORY.PROFORMAS,
            message: `پیش‌فاکتور ${oldProforma.proformaNumber} تایید شد (${newOutcome === 'تأیید شده (برنده)' ? 'برنده' : 'نیمه برنده'}). آیا می‌خواهید وضعیت فعالیت‌های پیش‌فاکتور این پروژه را به «اتمام کار» تغییر دهید؟`
          });
        }
      }
    } catch (err) {
      reportError(err, 'تغییر وضعیت پیش‌فاکتور با خطا مواجه شد.');
    }
  };

  /**
   * Moves every proforma of a project to one status.
   *
   * Fetched rather than filtered from the page in hand: a project can easily
   * have proformas the current page does not show, and missing one would leave
   * the project's derived status wrong.
   */
  const batchUpdateProjectProformasStatus = async (
    projectId: string,
    status: Proforma['status'],
    lossReason?: string,
  ) => {
    try {
      const all = await proformasApi.listAll({ projectId });
      for (const row of all) {
        await proformasApi.update(row.id, {
          status,
          lossReason: lossReason ?? null,
          isCancelled: status === 'لغو شده',
        });
      }
      list.refresh();

      // Prompt for category completion when all proformas are lost or cancelled
      if (categoryCompletion && all.length > 0 && (status === 'باخته' || status === 'لغو شده')) {
        const actionMessage = status === 'لغو شده' ? 'لغو شدند' : 'باخت شدند';
        categoryCompletion.promptCompletion({
          projectId,
          categoryName: ACTIVITY_CATEGORY.PROFORMAS,
          message: `تمامی نسخه‌های پیش‌فاکتور پروژه با موفقیت ${actionMessage}. آیا می‌خواهید وضعیت فعالیت‌های پیش‌فاکتور این پروژه را به «اتمام کار» تغییر دهید؟`
        });
      }
    } catch (err) {
      reportError(err, 'تغییر وضعیت پیش‌فاکتورهای پروژه با خطا مواجه شد.');
    }
  };

  const [alsoRemoveActivities, setAlsoRemoveActivities] = useState(false);

  const deleteProforma = async (id: string, removeActivities = false) => {
    try {
      await proformasApi.remove(id, removeActivities);
      list.refresh();
    } catch (err) {
      // The server refuses while orders, transactions or deliveries point at it.
      reportError(err, 'حذف پیش‌فاکتور با خطا مواجه شد.');
    }
  };

  const selectedStatus = list.filters.status;
  const setSelectedStatus = (value: string) => list.setFilter('status', value);
  const [quickAddType, setQuickAddType] = useState<
    "customer" | "project" | "supplier" | "product" | null
  >(null);
  const [quickAddProductIndex, setQuickAddProductIndex] = useState<
    number | null
  >(null);
  const [isQuickAddingContact, setIsQuickAddingContact] = useState(false);
  const [isQuickAddingSentRecipient, setIsQuickAddingSentRecipient] = useState(false);
  // Row-level price calculator state
  const [calcModalItemIdx, setCalcModalItemIdx] = useState<number | null>(null);
  /**
   * The whole product being priced, loaded when the calculator opens.
   *
   * This screen holds product **list rows**, and a row carries no price
   * calculator at all — `LIST_SELECT` has no `priceCalc`, and its variants come
   * back with only an id, a SKU, attributes and a stock level. So the modal was
   * seeded from nothing: every field opened blank however carefully it had been
   * filled in last time, and because the starting foreign price was missing too
   * it recomputed and changed the price on apply.
   *
   * One record, read when the modal opens. That also means the figures are
   * whatever the catalogue holds now rather than whatever the picker fetched
   * when the screen loaded.
   */
  const [calcProduct, setCalcProduct] = useState<Product | null>(null);
  const [calcLoading, setCalcLoading] = useState(false);

  useEffect(() => {
    if (calcModalItemIdx === null) {
      setCalcProduct(null);
      return;
    }
    const productId = items[calcModalItemIdx]?.productId;
    if (!productId) {
      setCalcProduct(null);
      return;
    }

    let cancelled = false;
    setCalcLoading(true);
    void (async () => {
      try {
        const full = detailToProduct(await productsApi.get(productId));
        if (!cancelled) setCalcProduct(full);
      } catch (err) {
        // Without the record the calculator would open on a row of zeros and
        // quietly rewrite the price, which is the bug being fixed — so it says
        // so instead.
        if (!cancelled) {
          reportError(err, "اطلاعات کالا برای ماشین‌حساب قیمت خوانده نشد.");
          setCalcModalItemIdx(null);
        }
      } finally {
        if (!cancelled) setCalcLoading(false);
      }
    })();
    return () => { cancelled = true; };
    // The line being priced is what decides this; the items array is rebuilt on
    // every keystroke and must not re-fetch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [calcModalItemIdx]);
  // Modals state
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [advisorDraftId, setAdvisorDraftId] = useState<string>();
  const [savingAdvisorDraft, setSavingAdvisorDraft] = useState(false);
  const [advisorEdits, setAdvisorEdits] = useState<{ before?: DraftProformaItem; after: DraftProformaItem }[]>([]);
  useEffect(() => { if (!showCreateModal) setAdvisorEdits([]); }, [showCreateModal]);
  const [isCreateModalFullscreen, setIsCreateModalFullscreen] = useState(false);
  const [editingProforma, setEditingProforma] = useState<Proforma | null>(null);
  const [showPrintView, setShowPrintView] = useState(false);
  /** The preview's document, built exactly as the printed one is. */
  const [previewHtml, setPreviewHtml] = useState("");
  const [selectedProforma, setSelectedProforma] = useState<Proforma | null>(
    null,
  );
  // Notes are their own records keyed by document, not a field on the proforma,
  // so they are never part of its write body — folding one into the record and
  // saving it discarded the note.
  const proformaNotes = useModuleNotes("proforma", selectedProforma?.id, (m) => alert(m));
  /*
   * After a note is saved, «حالا چه؟» — a task for oneself or a colleague, or
   * the project's stage (`NoteFollowUpBar`). Which document it was saved on is
   * remembered so a bar left open does not follow the person to the next one.
   */
  const [noteFollowUpFor, setNoteFollowUpFor] = useState<string | null>(null);
  const noteNextAction = useNextAction();

  /** Which line is uploading, so its button can say so. */
  const [uploadingImageIndex, setUploadingImageIndex] = useState<number | null>(null);
  const [specImageUploads, setSpecImageUploads] = useState(0);

  const uploadSpecificationImages = async (files: File[]) => {
    const urls: string[] = [];
    const errors: string[] = [];
    setSpecImageUploads((count) => count + 1);
    try {
      for (const file of files) {
        try {
          urls.push(await uploadFile(file, SPEC_IMAGE_FOLDER));
        } catch (err) {
          const message = err instanceof Error ? err.message : "بارگذاری تصویر انجام نشد.";
          errors.push(`${file.name} — ${message}`);
        }
      }
    } finally {
      setSpecImageUploads((count) => count - 1);
    }
    return { urls, errors };
  };

  /**
   * Attaches a picture to one proforma line.
   *
   * Offered on every line, not only on catalogue products with images: a line
   * entered by hand is still a thing the customer is being quoted, and the
   * printed document gives it the same picture column.
   */
  const renderItemImageUpload = (idx: number, item: { selectedImage?: string }) => (
    <label
      className={`px-2 py-1 text-[9px] rounded border font-medium transition shrink-0 cursor-pointer ${
        uploadingImageIndex === idx
          ? "border-slate-200 text-slate-400"
          : "border-sky-200 bg-sky-50 text-sky-700 hover:border-sky-300"
      }`}
    >
      {uploadingImageIndex === idx
        ? "در حال بارگذاری..."
        : item.selectedImage && item.selectedImage !== "none"
          ? "تغییر تصویر"
          : "بارگذاری تصویر"}
      <input
        type="file"
        accept="image/*"
        className="hidden"
        disabled={uploadingImageIndex !== null}
        onChange={async (e) => {
          const file = e.target.files?.[0];
          if (e.target) e.target.value = "";
          if (!file) return;
          setUploadingImageIndex(idx);
          try {
            const url = await uploadFile(file);
            handleItemFieldChange(idx, "selectedImage", url);
          } catch (err) {
            reportError(err, "بارگذاری تصویر کالا با خطا مواجه شد.");
          } finally {
            setUploadingImageIndex(null);
          }
        }}
      />
    </label>
  );

  /**
   * Product images for the document being printed.
   *
   * A line stores the image chosen for it, but lines written before that choice
   * existed carry none, and the fallback looked the product up in `products` —
   * the picker's current page. On a printed document that page is whatever was
   * last searched for, so the image was usually simply absent. The products this
   * document actually refers to are a short, known list, so they are fetched.
   */
  const [printImages, setPrintImages] = useState<Record<string, string>>({});

  React.useEffect(() => {
    if (!selectedProforma) return;
    const ids = [...new Set(
      (selectedProforma.items ?? [])
        .filter((item) => item.productId && (!item.selectedImage || item.selectedImage === ""))
        .map((item) => item.productId as string),
    )];
    if (ids.length === 0) return;

    let cancelled = false;
    void (async () => {
      const found: Record<string, string> = {};
      await Promise.all(ids.map(async (id) => {
        try {
          const product = detailToProduct(await productsApi.get(id));
          const first = (product.images ?? [])[0];
          if (first) found[id] = first;
        } catch {
          // A missing product just means no picture; the row prints without one.
        }
      }));
      if (!cancelled && Object.keys(found).length > 0) {
        setPrintImages((prev) => ({ ...prev, ...found }));
      }
    })();

    return () => { cancelled = true; };
  }, [selectedProforma]);
  const [overrideShowBrand, setOverrideShowBrand] = useState(false);
  const [overrideShowOriginFlags, setOverrideShowOriginFlags] = useState(false);

  /*
   * The preview's document, rebuilt whenever what it shows changes.
   *
   * `printImages` is in the list on purpose: the photographs arrive from the
   * server after the panel opens, and without it the preview would keep the
   * version that had none while the PDF had them.
   */
  React.useEffect(() => {
    if (!showPrintView || !selectedProforma) { setPreviewHtml(""); return; }
    let cancelled = false;
    void (async () => {
      const html = await buildProformaDocument(selectedProforma);
      if (!cancelled && html) setPreviewHtml(html);
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    // `settings` rather than the template derived from it: the template is
    // computed further down, and a hook may not reach below itself.
  }, [showPrintView, selectedProforma, overrideShowBrand, overrideShowOriginFlags, settings, printImages]);

  // Status change helper state
  const [showStatusModal, setShowStatusModal] = useState(false);
  const [statusTargetId, setStatusTargetId] = useState<string>("");
  const [newStatusSelected, setNewStatusSelected] =
    useState<Proforma["status"]>("پیش‌نویس");
  const [lossReason, setLossReason] = useState("");
  // Individual items status states
  const [showItemsModal, setShowItemsModal] = useState(false);
  const [isItemsModalFullscreen, setIsItemsModalFullscreen] = useState(false);
  const [selectedProformaForItems, setSelectedProformaForItems] =
    useState<Proforma | null>(null);
  const [editingItemsList, setEditingItemsList] = useState<ProformaItem[]>([]);
  const [outcomesProject, setOutcomesProject] = useState<ProformaDetail["project"]>(null);
  const [projectOutcomeNotes, setProjectOutcomeNotes] = useState<ProjectOutcomeNotes>({});
  const [savingItemOutcomes, setSavingItemOutcomes] = useState(false);
  const showProjectLossNotes = outcomesProject?.status === "باخته" || editingItemsList.some(item => item.status === "بازنده");
  const showProjectCancellationNotes = outcomesProject?.status === "لغو شده" || editingItemsList.some(item => item.status === "لغو شده");
  // Bulk project proformas status change state
  const [showBulkModal, setShowBulkModal] = useState(false);
  const [bulkProjectId, setBulkProjectId] = useState("");
  const [bulkProjectName, setBulkProjectName] = useState("");
  const [bulkStatusSelected, setBulkStatusSelected] =
    useState<Proforma["status"]>("پیش‌نویس");
  const [bulkLossReason, setBulkLossReason] = useState("");
  /*
   * Copying, which is two different things.
   *
   * `copyTarget` holds the document while the person chooses between a revision
   * and an independent quotation; `versionQuestion` holds both numbers while
   * they decide what becomes of the one a revision replaced.
   */
  /** «اسناد» (the register) or «پیگیری فروش» (the sales desk's working list). */
  const [mainTab, setMainTab] = useState<'documents' | 'follow-up' | 'competitors'>('documents');

  /*
   * The competitor catalogue, for the outcome modal's picker.
   *
   * Read once when the screen mounts rather than resolved out of a picker's
   * matches — a short reference list, and a `<select>` whose value matches no
   * option renders its placeholder, so a document naming a competitor outside
   * whatever page was loaded would read as having none.
   */
  const [competitors, setCompetitors] = useState<CompetitorRow[]>([]);
  useEffect(() => {
    let cancelled = false;
    competitorsApi.list(true)
      .then((r) => { if (!cancelled) setCompetitors(r.competitors); })
      .catch(() => { /* the picker degrades to «ثبت نشده»; nothing else breaks */ });
    return () => { cancelled = true; };
  }, []);

  /** The pair the outcome modal is editing, seeded when it opens. */
  const [outcomeCompetitorId, setOutcomeCompetitorId] = useState('');
  const [outcomeCompetitorAmount, setOutcomeCompetitorAmount] = useState<number | null>(null);

  /*
   * Opened on the follow-up tab when the front page asked for it.
   *
   * «مشاهده فهرست پیگیری» used to open this module and land on «اسناد» — the
   * right screen, the wrong half of it. Applied once and **cleared by the
   * caller**, so coming back through the sidebar hours later does not silently
   * reopen a tab nobody asked for, and pressing the same button a second time
   * works.
   */
  useEffect(() => {
    if (initialTab !== 'follow-up' && initialTab !== 'documents') return;
    setMainTab(initialTab);
    onInitialTabApplied?.();
  }, [initialTab, onInitialTabApplied]);
  const [copyTarget, setCopyTarget] = useState<Proforma | null>(null);
  const [versionQuestion, setVersionQuestion] = useState<{
    newId: string; newNumber: string; previousNumber: string;
    /** Asked about the category once this question is answered, never beside it. */
    projectId?: string | null;
  } | null>(null);
  /** Closes the version question, then asks the category one it held back. */
  const closeVersionQuestion = () => {
    const q = versionQuestion;
    setVersionQuestion(null);
    if (q) offerCategoryReopen(q.projectId, q.newNumber);
  };

  // Delete confirm state
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [proformaToDeleteId, setProformaToDeleteId] = useState<string | null>(
    null,
  );
  const [proformaToDeleteNumber, setProformaToDeleteNumber] =
    useState<string>("");

  // Cancel all confirm state
  const [cancelConfirmOpen, setCancelConfirmOpen] = useState(false);
  const [cancelProjectId, setCancelProjectId] = useState("");
  const [cancelProjectName, setCancelProjectName] = useState("");

  // Proforma sending detail fields (used in status change & create/edit)
  const [sentMethodType, setSentMethodType] = useState<string>(() => (settings?.dropdownItems?.proformaSentMethods || [])[0] || "ایمیل");
  const [customSentMethod, setCustomSentMethod] = useState<string>("");
  const [selectedSentRecipients, setSelectedSentRecipients] = useState<string[]>([]);
  /*
   * A document opened straight into a print window by its id.
   *
   * Looked up in `proformas` — the page in hand. In a window opened for
   * printing that is page one of the list, so unless the document happened to
   * be on it nothing opened at all and the window stayed white. Asked for by
   * id instead, which is also the only way to get the prices: a list row does
   * not carry them.
   */
  React.useEffect(() => {
    if (!initialPrintDocId) return;
    let cancelled = false;
    void (async () => {
      try {
        const full = detailToProforma(await proformasApi.get(initialPrintDocId));
        if (!cancelled) handleOpenPrint(full);
      } catch (err) {
        console.error('could not load the proforma to print', err);
      }
    })();
    return () => { cancelled = true; };
  }, [initialPrintDocId]);

  /*
   * Which project groups are open.
   *
   * A group with no entry here is **closed**: the screen opens on the list of
   * jobs rather than on every proforma of every job at once, which is a page
   * that has to be scrolled past before anything can be found.
   *
   * The one exception is while something is being searched for. A search that
   * answers with a column of closed headers looks like it found nothing, so a
   * term in the box opens the groups that survived the filter — and an explicit
   * click still wins over both defaults, which is why the stored value is
   * checked first and `??` rather than `||` reads it.
   */
  const [expandedProjects, setExpandedProjects] = useState<
    Record<string, boolean>
  >({});

  const isProjectExpanded = (projId: string): boolean =>
    expandedProjects[projId] ?? search.trim() !== "";

  const toggleProjectExpand = (projId: string) => {
    const next = !isProjectExpanded(projId);
    setExpandedProjects((prev) => ({ ...prev, [projId]: next }));
  };

  /** Opens or closes every group at once, whatever each one is doing now. */
  const setAllProjectsExpanded = (open: boolean) => {
    setExpandedProjects(
      Object.fromEntries(projectIdsOrdered.map((id) => [id, open])),
    );
  };
  // Item status modal helpers
  /**
   * Opens the per-line status modal on the whole proforma.
   *
   * The modal writes the lines back, so it cannot start from a grid row: a row
   * carries each line's name, quantity and status but no price, so saving a
   * status change would have rewritten every line at zero.
   */
  const handleOpenItemsModal = async (row: Proforma) => {
    let detail: ProformaDetail;
    try {
      detail = await proformasApi.get(row.id);
    } catch (err) {
      reportError(err, 'بارگذاری اطلاعات پیش‌فاکتور با خطا مواجه شد.');
      return;
    }

    const pf = detailToProforma(detail);
    setSelectedProformaForItems(pf);
    setOutcomesProject(detail.project);
    setProjectOutcomeNotes({ lossNotes: detail.project?.lossNotes, cancellationNotes: detail.project?.cancellationNotes });
    setEditingItemsList(
      (pf.items || []).map((item) => ({
        ...item,
        status: item.status || "جاری",
        lossReason: item.lossReason || "",
      })),
    );
    // From the record just read, not from the grid row: a list row is a
    // projection and this pair is what the modal is about to write back.
    setOutcomeCompetitorId(pf.competitorId || "");
    setOutcomeCompetitorAmount(pf.competitorAmount ?? null);
    setShowItemsModal(true);
  };
  /**
   * Saves the per-line outcomes.
   *
   * Deciding the lines is what wins a proforma, so this is where the prompt to
   * close the project's proforma category belongs — it used to live only on the
   * document-level status change, which is a different action entirely. Marking
   * the last line won therefore asked nothing at all, and the award-document
   * prompt turned up whenever the background watcher next polled, which looked
   * like it had been triggered by whatever the user clicked afterwards.
   */
  const handleSaveItemsStatus = async (e: React.FormEvent) => {
    e.preventDefault();
    const target = selectedProformaForItems;
    if (!target || savingItemOutcomes) return;

    /*
     * Refuse before the modal closes, not after.
     *
     * Closing first and letting the server reject the save would drop the
     * outcomes the user just set — they are only in this modal's state — and
     * leave nothing on screen to correct.
     */
    if (target.proformaType !== "TECHNICAL" && showCosts) {
      const uncosted = linesMissingCost(editingItemsList);
      if (uncosted.length > 0) {
        alert(
          "بهای تمام‌شده برای این ردیف‌ها مشخص نشده است:\n"
          + uncosted.map((l) => `• ${l.name}`).join("\n")
          + "\n\nبرای هر ردیف بهای تمام‌شده را وارد کنید،"
          + " یا اگر این ردیف بهای تمام‌شده‌ای ندارد گزینه «بدون بها» را بزنید.",
        );
        return;
      }
    }

    const before = target.outcomeStatus;
    const noteChanges: ProjectOutcomeNotes = {
      ...(showProjectLossNotes && (projectOutcomeNotes.lossNotes ?? "") !== (outcomesProject?.lossNotes ?? "")
        ? { lossNotes: projectOutcomeNotes.lossNotes } : {}),
      ...(showProjectCancellationNotes && (projectOutcomeNotes.cancellationNotes ?? "") !== (outcomesProject?.cancellationNotes ?? "")
        ? { cancellationNotes: projectOutcomeNotes.cancellationNotes } : {}),
    };
    const projectNotes = outcomesProject && Object.keys(noteChanges).length > 0
      ? { projectId: outcomesProject.id, ...noteChanges }
      : undefined;
    setSavingItemOutcomes(true);
    const saved = await updateProforma({
      ...target,
      items: editingItemsList,
      isCancelled: false,
      status: target.status === "لغو شده" ? "ارسال شده" : target.status,
      // Who contested it, from this modal. Recorded on a win as readily as on a
      // loss — a competitor named only on losses makes every win rate against
      // them read as zero.
      competitorId: outcomeCompetitorId || undefined,
      competitorAmount: outcomeCompetitorAmount ?? undefined,
    }, projectNotes).finally(() => setSavingItemOutcomes(false));
    if (!saved) return;
    setShowItemsModal(false);

    if (!categoryCompletion || !target.projectId) return;
    try {
      const after = saved.outcomeStatus;
      if (after === before) return;
      if (after !== "تأیید شده (برنده)" && after !== "نیمه برنده") return;

      categoryCompletion.promptCompletion({
        projectId: target.projectId,
        categoryName: ACTIVITY_CATEGORY.PROFORMAS,
        message:
          `پیش‌فاکتور ${target.proformaNumber} `
          + `${after === "تأیید شده (برنده)" ? "برنده شد" : "به صورت نیمه برنده بسته شد"}.`
          + " آیا می‌خواهید وضعیت فعالیت‌های پیش‌فاکتور این پروژه را به «اتمام کار» تغییر دهید؟",
      });
    } catch (err) {
      // The outcomes were saved; failing to *offer* to close a category is not
      // worth an alert over.
      console.error("could not read the proforma outcome back", err);
    }
  };
  const handleItemStatusChangeInList = (
    index: number,
    st: ProformaItem["status"],
  ) => {
    setEditingItemsList(
      editingItemsList.map((item, idx) =>
        idx === index
          ? {
              ...item,
              status: st,
              lossReason: st === "بازنده" ? item.lossReason : undefined,
            }
          : item,
      ),
    );
  };
  /**
   * The cost of one line on the outcome screen.
   *
   * Same pairing as the edit form: the figure and its source move together, and
   * the currency is the document's. The proforma being edited here is the one
   * behind the modal, so its currency is read from that rather than from the
   * form state, which belongs to a different document.
   */
  const setEditingItemCost = (
    index: number,
    patch: Pick<ProformaItem, "unitCost" | "costSource">,
  ) => {
    setEditingItemsList(
      editingItemsList.map((item, idx) =>
        idx === index
          ? {
              ...item,
              ...patch,
              costCurrency: selectedProformaForItems?.currency || "ریال",
            }
          : item,
      ),
    );
  };
  const handleItemLossReasonChangeInList = (index: number, reason: string) => {
    setEditingItemsList(
      editingItemsList.map((item, idx) =>
        idx === index ? { ...item, lossReason: reason } : item,
      ),
    );
  };
  // Bulk project update modal helpers
  const handleOpenBulkModal = (projId: string, projName: string) => {
    setBulkProjectId(projId);
    setBulkProjectName(projName);
    setBulkStatusSelected("باخته");
    setBulkLossReason("");
    setShowBulkModal(true);
  };
  const handleSaveBulkStatus = (e: React.FormEvent) => {
    e.preventDefault();
    if (!bulkProjectId) return;
    batchUpdateProjectProformasStatus(
      bulkProjectId,
      bulkStatusSelected,
      bulkStatusSelected === "باخته" ? bulkLossReason : undefined,
    );
    setShowBulkModal(false);
  };
  // Form states for creating/editing proforma
  const [proformaType, setProformaType] =
    useState<Proforma["proformaType"]>("FINANCIAL");
  const [customerId, setCustomerId] = useState("");
  const [contactCustomerId, setContactCustomerId] = useState("");
  const [contactPrefix, setContactPrefix] = useState("");
  const [projectId, setProjectId] = useState("");
  // Editable proforma number. Blank on create means "generate it".
  const [proformaNumber, setProformaNumber] = useState("");
  const willGenerateNumber = !proformaNumber.trim() && (!editingProforma ||
    shouldRenumberProforma(editingProforma.proformaType, proformaType, editingProforma.proformaNumber));

  const changeProformaType = (nextType: Proforma["proformaType"]) => {
    if (nextType === proformaType) return;
    if (editingProforma && (!proformaNumber.trim() || proformaNumber === editingProforma.proformaNumber)) {
      const sameSeries = proformaKindOf(nextType) === proformaKindOf(editingProforma.proformaType);
      setProformaNumber(sameSeries ? editingProforma.proformaNumber : "");
    }
    setProformaType(nextType);
  };
  const [issueDate, setIssueDate] = useState(getTodayShamsi());
  const [expiryDate, setExpiryDate] = useState(() =>
    addDaysToShamsi(getTodayShamsi(), 30),
  );
  const [deliveryDate, setDeliveryDate] = useState(
    "۳ هفته کاری پس از پیش پرداخت",
  );
  /*
   * The day the quotation went out, which is not the day it was written.
   *
   * The server stamps it with "today" the first time a document is marked
   * «ارسال شده», and that is only ever a guess: a quotation e-mailed on Sunday
   * and entered on Wednesday is three days younger than it really is, and the
   * age of a quote on the follow-up screen is measured from this. Blank means
   * "let the server stamp it".
   */
  const [sentDate, setSentDate] = useState("");
  const [status, setStatus] = useState<Proforma["status"]>("پیش‌نویس");
  const [currency, setCurrency] = useState<Proforma["currency"]>("ریال");
  const [historicalExchangeRate, setHistoricalExchangeRate] =
    useState<number>(0);
  const marketRateFor = (name: string | undefined) => {
    const code = mapCurrencyToEnglish(name);
    return code === "IRR" ? 1 : positiveRate(exchangeRates.find((row) => row.currency === code)?.rateToRIYAL);
  };
  const documentExchangeRate = currency === "ریال" ? 1 : positiveRate(historicalExchangeRate);
  const pricingExchangeRate = documentExchangeRate || marketRateFor(currency);
  const pricingRateFor = (source: string) => source === currency ? pricingExchangeRate : marketRateFor(source);
  const [discountPercent, setDiscountPercent] = useState<number>(0);
  const [taxPercent, setTaxPercent] = useState(DEFAULT_PROFORMA_VAT_PERCENT);
  const [notes, setNotes] = useState(
    settings?.proformaTemplates?.[0]?.termsAndConditions || "",
  );
  const [items, setItems] = useState<DraftProformaItem[]>([]);
  const editorKey = React.useRef(0);
  const [showConfigModal, setShowConfigModal] = useState<number | null>(null);
  const [configSelections, setConfigSelections] = useState<
    Record<string, string[]>
  >({});
  const [isEqualDelivery, setIsEqualDelivery] = useState(true);
  // Quick Customer Creation States
  const [showQuickCustomerModal, setShowQuickCustomerModal] = useState(false);

  // Duplicate-customer warning state for the inline quick-customer form
  const [dupMatches, setDupMatches] = useState<DuplicateMatch[]>([]);
  const [dupPayload, setDupPayload] = useState<any>(null);

  const commitQuickCustomer = async (custData: any) => {
    if (!addCustomer) return;
    const created = await addCustomer(custData);
    setDupMatches([]);
    setDupPayload(null);
    if (created && created.id) {
      // Pinned so the field it was created from can show it: the picker's
      // suggestions were fetched before this record existed.
      customerPicker.include(created as any);
      contactPicker.include(created as any);
      setCustomerId(created.id);
      setShowQuickCustomerModal(false);
    }
  };
  const [quickCustType, setQuickCustType] = useState<"حقوقی" | "حقیقی">(
    "حقوقی",
  );
  const [quickCustName, setQuickCustName] = useState("");
  const [quickCustFirstName, setQuickCustFirstName] = useState("");
  const [quickCustLastName, setQuickCustLastName] = useState("");
  const [quickCustPhone, setQuickCustPhone] = useState("");
  const [quickCustEmail, setQuickCustEmail] = useState("");
  const [quickCustIndustry, setQuickCustIndustry] = useState("نفت و گاز");
  const [quickCustKeyPerson, setQuickCustKeyPerson] = useState("");
  const [quickCustPosition, setQuickCustPosition] = useState("");
  // Quick Project Creation States
  const [showQuickProjectModal, setShowQuickProjectModal] = useState(false);
  const [quickProjName, setQuickProjName] = useState("");
  const [quickProjCustomerId, setQuickProjCustomerId] = useState("");
  const [quickProjStage, setQuickProjStage] = useState("استعلام اولیه");
  const [quickProjSalesExpert, setQuickProjSalesExpert] = useState("");

  /**
   * Customer picker for the create/edit modal.
   *
   * `customers` (above) only contains customers that appear on the current
   * page's rows — on a fresh form the dropdown was empty. This picker queries
   * the API directly so every customer is searchable regardless of paging.
   */
  const modalOpen = showCreateModal || editingProforma !== null;
  const customerPicker = useEntitySearch<CustomerRow>({
    path: '/api/customers',
    limit: 50,
    enabled: modalOpen,
    selectedId: customerId || null,
    getLabel: (row) => row.companyName,
  });
  const modalCustomers = customerPicker.matches as unknown as Customer[];

  /** The page's buyers, plus whatever the picker holds. See `pageCustomers`. */
  const customers = React.useMemo(() => {
    const merged = new Map<string, Customer>();
    // Picker rows first: they are the fuller record — they carry the gender and
    // the person's name parts, which a page row does not.
    for (const c of modalCustomers) merged.set(c.id, c);
    for (const c of pageCustomers) if (!merged.has(c.id)) merged.set(c.id, c);
    return [...merged.values()];
  }, [modalCustomers, pageCustomers]);

  /**
   * The contact field searches separately.
   *
   * Both fields list customers, but sharing one picker would mean the term
   * typed into the buyer field decides what the contact field can offer — and
   * the other way round.
   */
  const contactPicker = useEntitySearch<CustomerRow>({
    path: '/api/customers',
    limit: 50,
    enabled: modalOpen && !!customerId,
    // Scoped on the server to people linked to the buyer, which is what the
    // field means. It used to be a client-side filter over the buyer picker's
    // page, so a contact that page did not happen to contain was unofferable.
    params: { customerType: 'حقیقی', linkedTo: customerId || undefined },
    selectedId: contactCustomerId || null,
    getLabel: (row) => row.companyName,
  });
  const contactCustomers = contactPicker.matches as unknown as Customer[];

  /*
   * The honorific for a picked person, from the person's own record.
   *
   * The contact's options come from `contactCustomers` (the people linked to
   * the buyer) and the buyer's from `modalCustomers`, and the prefix used to be
   * looked up in the second list alone — so picking a contact found nobody and
   * left «پیشوند نام» blank whenever that person was not also on the buyer
   * picker's page, which was most of the time. Both lists are asked first; a
   * person in neither is read from the server, and the answer is applied only
   * if the same person is still the one chosen.
   */
  const latestPrefixSubject = React.useRef("");
  const applyPrefixFor = (id: string) => {
    latestPrefixSubject.current = id;
    if (!id) { setContactPrefix(""); return; }
    const held = [...contactCustomers, ...modalCustomers].find((c) => c.id === id);
    if (held?.gender) { setContactPrefix(namePrefixFor(held.gender)); return; }
    setContactPrefix(held ? namePrefixFor(held.gender) : "");
    void customersApi.get(id).then((full) => {
      if (latestPrefixSubject.current !== id) return;
      setContactPrefix(namePrefixFor(full.gender));
    }).catch(() => { /* the box stays editable; a person types it */ });
  };

  /**
   * The people a proforma can be recorded as sent to.
   *
   * Natural persons linked to the buyer — which is what the field means, and
   * which no page of customers reliably contains. Both places that ask the
   * question used to filter a list they already had in the browser: the create
   * form filtered the buyer picker's page, and the mark-as-sent modal filtered
   * the customers appearing on the current page of proformas. A linked person
   * outside either was simply unofferable, and the box read «مشتری حقیقی یافت
   * نشد» however many of them existed.
   *
   * Scoped on the server instead, by the same `linkedTo` filter the contact
   * field already uses. Links are stored in both directions, so this finds the
   * person whether the pair was linked from the company or from the person.
   */
  const recipientOwnerId = modalOpen
    ? customerId
    : (proformas.find((p) => p.id === statusTargetId)?.customerId ?? '');

  /*
   * Whether the suggestion list is showing.
   *
   * It had no such state: the panel was rendered unconditionally, so it sat
   * over the «افزودن مشتری» button and the fields beneath it from the moment
   * the modal opened and there was no way to put it away. It opens when the
   * field is being used and closes the moment somebody is picked — which is
   * also the one press that proves they are finished with it.
   */
  const [recipientListOpen, setRecipientListOpen] = useState(false);

  const recipientPicker = useEntitySearch<CustomerRow>({
    path: '/api/customers',
    limit: 50,
    enabled: !!recipientOwnerId,
    params: { customerType: 'حقیقی', linkedTo: recipientOwnerId || undefined },
    getLabel: (row) => row.companyName,
  });

  /**
   * The name to record for a person, and the one the field matches on.
   *
   * The rule itself is `recipientDisplayName` in `proformaRecipients.ts`, since
   * the save paths need the same reading and a second copy here is how the chip
   * on the screen comes to say one thing and the stored row another.
   */
  const recipientName = recipientDisplayName;

  /** The buyer the recipient question is being asked about. */
  const recipientBuyer = React.useMemo(
    () => customers.find((c) => c.id === recipientOwnerId),
    [customers, recipientOwnerId],
  );

  /**
   * The buyer's own name, when the buyer is a natural person.
   *
   * Null for a company, which is the ordinary case and the one the field was
   * written for.
   */
  const selfRecipient = selfRecipientName(recipientBuyer);

  /**
   * The people this field may offer.
   *
   * `linkedTo` joins the **opposite** type, so an individual buyer's links are
   * all companies and the server answers with nothing — right for a company
   * buyer and a dead end for a person, whose quotation is addressed to
   * themselves. They are merged in here rather than asked of the server,
   * because no query returns a row on the strength of its being the buyer.
   */
  const recipientOptions = React.useMemo(() => {
    const rows = recipientPicker.matches as unknown as Customer[];
    if (!selfRecipient || !recipientBuyer) return rows;
    if (rows.some((r) => r.id === recipientBuyer.id)) return rows;
    // The search box narrows the server's list and must narrow this entry too,
    // or a term matching nobody would still print the buyer.
    const term = recipientPicker.term.trim();
    if (term && !selfRecipient.includes(term)) return rows;
    return [recipientBuyer, ...rows];
  }, [recipientPicker.matches, recipientPicker.term, recipientBuyer, selfRecipient]);

  /**
   * A quotation addressed to a person is sent to that person, and the chip says
   * so before anybody presses save.
   *
   * Keyed on the buyer rather than on the modal opening, so choosing an
   * individual buyer half way through filling the form seeds it too; and once
   * per buyer, so removing the chip is a decision that sticks. A list already
   * on the record wins, which is what keeps an edit of a stored document from
   * being rewritten as it loads — the reason this waits for the name to resolve
   * rather than marking the buyer seeded the moment its id is known.
   */
  const seededRecipientFor = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (!recipientOwnerId || !selfRecipient) return;
    if (seededRecipientFor.current === recipientOwnerId) return;
    seededRecipientFor.current = recipientOwnerId;
    setSelectedSentRecipients((prev) => (prev.length > 0 ? prev : [selfRecipient]));
  }, [recipientOwnerId, selfRecipient]);

  /**
   * The projects the form can choose from.
   *
   * The list below is assembled from the proformas on the page, which is right
   * for grouping the grid but wrong for the form: a project with no proforma
   * yet — exactly the one you are here to write the first proforma for — was
   * never in it. This asks the server instead.
   */
  const projectPicker = useEntitySearch<ProjectRow>({
    path: '/api/projects',
    limit: 50,
    enabled: modalOpen,
    params: { withSummary: 'false' },
    selectedId: projectId || null,
    getLabel: (row) => row.name,
  });
  /**
   * What the rest of the screen calls `projects`: the ones the form can pick,
   * plus the ones the page's rows refer to. The form's lookups and the grid's
   * grouping both read this, so it has to satisfy both.
   */
  const projects = React.useMemo(() => {
    const merged = new Map<string, Project>();
    for (const row of projectPicker.matches) {
      merged.set(row.id, {
        id: row.id,
        code: row.code,
        name: row.name,
        status: row.status,
        customerId: row.customerId,
        customerName: row.customer?.companyName ?? "",
      } as Project);
    }
    for (const p of rowProjects) if (!merged.has(p.id)) merged.set(p.id, p);
    return [...merged.values()];
  }, [projectPicker.matches, rowProjects]);

  /**
   * Product picker for the create/edit modal.
   *
   * Products were passed as a prop from store.products (database.json), which
   * could be stale or incomplete after migration. This picker queries the API
   * so every product is available and up-to-date.
   */
  const productPicker = useEntitySearch<ProductRow>({
    path: '/api/products',
    limit: 100,
    enabled: modalOpen,
    selectedId: null,
    getLabel: (row) => row.displayName,
  });
  // The list row already carries features, images and variants — `rowToProduct`
  // is what parses them. Blanking all three here is what hid the "کانفیگ کالا"
  // button (it renders only when the product has features), made SKU generation
  // build codes from no features, and made variant matching find nothing and
  // create a duplicate SKU every time. Config rules and the price-calculator
  // inputs are genuinely detail-only, which is why writes go through
  // `updateProductById` rather than sending one of these rows back.
  /*
   * Products the screen has written to since the picker last searched.
   *
   * The configurator creates a SKU and hands back the saved product, but the
   * SKU `<select>` renders its options from the picker's rows — which were
   * fetched before that SKU existed. A `<select>` whose value matches no option
   * shows its placeholder, so the line was left reading «-- انتخاب ترکیب
   * مشخصات (SKU) --» with a perfectly good variant id on it.
   *
   * Overrides replace a row of the same id and are otherwise appended, so a
   * product written to stays reachable even after the search term moves on.
   */
  const [productOverrides, setProductOverrides] = useState<Record<string, Product>>({});
  const rememberProduct = useCallback((product: Product) => {
    setProductOverrides((prev) => ({ ...prev, [product.id]: product }));
  }, []);

  const products = useMemo(() => {
    const byId = new Map<string, Product>();
    for (const row of productPicker.matches) {
      const product = rowToProduct(row);
      byId.set(product.id, productOverrides[product.id] ?? product);
    }
    for (const [id, product] of Object.entries(productOverrides)) {
      if (!byId.has(id)) byId.set(id, product);
    }
    return [...byId.values()];
  }, [productPicker.matches, productOverrides]);

  // Open Create Modal
  const handleOpenCreate = () => {
    setEditingProforma(null);
    setSentMethodType((settings?.dropdownItems?.proformaSentMethods || [])[0] || "ایمیل");
    setCustomSentMethod("");
    setSelectedSentRecipients([]);
    recipientPicker.setTerm("");
    setCustomerId("");
    setContactCustomerId("");
    latestPrefixSubject.current = "";
    setContactPrefix("");
    setProjectId("");
    setProformaType("FINANCIAL");
    setProformaNumber("");
    setIssueDate(getTodayShamsi());
    setExpiryDate(addDaysToShamsi(getTodayShamsi(), 30));
    setSentDate("");

    const defaultItems = [
      {
        editorKey: ++editorKey.current,
        productId: products[0]?.id || "",
        productName: products[0]?.displayName || "",
        originCountryCode: DEFAULT_ORIGIN_COUNTRY,
        productCode: products[0]?.code || "",
        brand: products[0]?.brand || "",
        quantity: 1,
        unit: defaultUnitFor(products[0]?.unit),
        unitPriceRIYAL: 0,
        ...costPatchFor(products[0], undefined, "ریال"),
        techSpecs: "",
        selectedImage:
          products[0]?.images && products[0]?.images.length > 0
            ? products[0]?.images[0]
            : undefined,
        deliveryRange: "۳-۴",
        deliveryUnit: "هفته" as const,
        deliveryType: "کاری" as const,
        deliveryPostfix: "پس از تایید پیش فاکتور و دریافت پیش پرداخت",
      },
    ];
    setItems(defaultItems);
    setIsEqualDelivery(true);
    setStatus("پیش‌نویس");
    setCurrency("ریال");
    setHistoricalExchangeRate(0);
    setDiscountPercent(0);
    setTaxPercent(DEFAULT_PROFORMA_VAT_PERCENT);
    const initialNotes =
      settings?.proformaTemplates?.[0]?.termsAndConditions || "";
    // A new quotation complies until somebody ticks a deviation, so it opens
    // with the compliance sentence in the box — where it can be deleted.
    setNotes(setNoDeviationStatement(updateNotesForItems(initialNotes, defaultItems, true), true));
    setDeliveryDate(getDeliverySummary(defaultItems));
    setAdvisorDraftId(newAdvisorDraftId());
    setShowCreateModal(true);
  };
  // Open Edit Modal
  /**
   * Loads the whole proforma before filling the form.
   *
   * A grid row carries each line's name, quantity and status and nothing else —
   * no unit price, no product id, no discount, tax or notes. Populating the form
   * from one and saving rewrote every line at zero and wiped the document's
   * pricing, because the lines are replaced wholesale on write.
   *
   * The lock is checked first: the row already knows the status, so a locked
   * proforma never costs a request.
   */
  const handleOpenEdit = async (row: Proforma) => {
    const isAdmin = currentUser?.role === 'admin' || currentUser?.isSystemAdmin;
    if (row.status === "ارسال شده" && !isAdmin) {
      alert("این پیش‌فاکتور ارسال شده است و امکان ویرایش آن وجود ندارد.");
      return;
    }

    let pf: Proforma;
    try {
      pf = detailToProforma(await proformasApi.get(row.id));
    } catch (err) {
      reportError(err, 'بارگذاری اطلاعات پیش‌فاکتور با خطا مواجه شد.');
      return;
    }

    setEditingProforma(pf);
    setAdvisorDraftId(newAdvisorDraftId());
    setProformaType(pf.proformaType || "FINANCIAL");
    setCustomerId(pf.customerId);
    setContactCustomerId(pf.contactCustomerId || "");
    latestPrefixSubject.current = "";
    setContactPrefix(pf.contactPrefix || "");
    setProjectId(pf.projectId || "");
    setProformaNumber(pf.proformaNumber || "");
    setIssueDate(pf.issueDate);
    setExpiryDate(pf.expiryDate);
    setSentDate(pf.sentDate || "");
    setStatus(pf.status);
    setCurrency(pf.currency || "ریال");
    setHistoricalExchangeRate(pf.historicalExchangeRate || 0);
    setDiscountPercent(pf.discountPercent);
    setTaxPercent(pf.proformaType === "TECHNICAL" ? DEFAULT_PROFORMA_VAT_PERCENT : pf.taxPercent);

    // Initialize sending details if they exist in pf
    if (pf.sentMethod) {
      const commonMethods = settings?.dropdownItems?.proformaSentMethods || ["ایمیل", "واتس‌اپ", "تلگرام", "پست", "حضوری", "سایر"];
      if (commonMethods.includes(pf.sentMethod)) {
        setSentMethodType(pf.sentMethod);
        setCustomSentMethod("");
      } else {
        setSentMethodType("سایر");
        setCustomSentMethod(pf.sentMethod);
      }
    } else {
      setSentMethodType((settings?.dropdownItems?.proformaSentMethods || [])[0] || "ایمیل");
      setCustomSentMethod("");
    }
    setSelectedSentRecipients(pf.sentRecipients || []);
    recipientPicker.setTerm("");

    const loadedItems = pf.items.map((item) => ({
      editorKey: ++editorKey.current,
      // The stored id travels with the line. It is what lets the server match
      // this line back on save — the only way a user who cannot see costs can
      // edit a document without erasing them.
      id: item.id,
      advisorRowKey: item.advisorRowKey,
      requestKey: item.requestKey, decision: item.decision,
      unit: item.unit,
      productId: item.productId,
      variantId: item.variantId,
      productName: item.productName,
      originCountryCode: item.originCountryCode ?? null,
      productCode: item.productCode,
      brand: item.brand,
      tagNumber: item.tagNumber,
      quantity: item.quantity,
      unitPriceRIYAL: item.unitPriceRIYAL,
      // Carried through, not recomputed. This form writes the lines back, so a
      // cost dropped here is a cost erased from the record — and the figure is
      // a fact about the sale, not about what the product costs today.
      unitCost: item.unitCost ?? null,
      costCurrency: item.costCurrency ?? null,
      costSource: item.costSource ?? null,
      // The calculator's working for this line, or the next save erases it and
      // reopening the calculator shows nothing of how the price was reached.
      priceCalc: item.priceCalc ?? null,
      /*
       * The line's own outcome, and how it is to be supplied.
       *
       * Both were dropped here, and the edit form is what writes the lines
       * back — so opening a won proforma, changing nothing and saving rewrote
       * every line with no status at all, and the outcome derived from those
       * lines fell back to «جاری». A won proforma was demoted by being looked
       * at. `supplyMethod` going the same way silently moved every line back
       * to the default supply route.
       */
      status: item.status,
      supplyMethod: item.supplyMethod,
      lossReason: item.lossReason,
      selectedFeatures: item.selectedFeatures,
      techSpecs: item.techSpecs || "",
      selectedImage: item.selectedImage,
      // `??`, not `||`: what was stored is what the form shows. A value the
      // writer emptied on purpose came back as the default, so opening a
      // document and saving it changed its delivery terms. Only a line that
      // never had one (null) falls back.
      deliveryRange: item.deliveryRange ?? "۳-۴",
      deliveryUnit: item.deliveryUnit ?? "هفته",
      deliveryType: item.deliveryType ?? "کاری",
      deliveryPostfix:
        item.deliveryPostfix ?? "پس از تایید پیش فاکتور و دریافت پیش پرداخت",
      // `??`, not `||`: a document written before this column existed has none,
      // and «nobody has said» is what its notes were already written against.
      paymentTerm: item.paymentTerm ?? "",
      // Spelled out like every key above: this list is what the form edits and
      // posts, so a field left out of it is erased on the next save.
      category: item.category,
      // The deviation, spelled out for the same reason.
      deviation: item.deviation === true,
      deviationReference: item.deviationReference,
      deviationRequested: item.deviationRequested,
      deviationOffered: item.deviationOffered,
      deviationRemark: item.deviationRemark,
      deviations: item.deviations,
    }));
    setItems(loadedItems);
    const allEqual =
      loadedItems.length > 0
        ? loadedItems.every(
            (it) =>
              it.deliveryRange === loadedItems[0].deliveryRange &&
              it.deliveryUnit === loadedItems[0].deliveryUnit &&
              it.deliveryType === loadedItems[0].deliveryType &&
              it.deliveryPostfix === loadedItems[0].deliveryPostfix &&
              // The toggle governs both now, so a document whose rows agree on
              // delivery and differ on payment has to open with it off — or the
              // uniform block would show the first row's terms as the whole
              // document's and quietly write them over the rest on the next edit.
              (it.paymentTerm ?? "") === (loadedItems[0].paymentTerm ?? ""),
          )
        : true;
    setIsEqualDelivery(allEqual);
    /*
     * The notes as stored, never rebuilt on opening.
     *
     * Opening a document is not a change to its delivery or payment, yet the
     * managed sections were regenerated from the fields here — so a sentence
     * the writer had adjusted in the box was put back every time the form was
     * opened, and the next save stored the regenerated one: reported as «هر
     * بار روی ویرایش میزنم زمان تحویل و نحوه پرداختش عوض میشه». The sections
     * are rewritten when a line's delivery or payment actually changes, by the
     * handlers that change it.
     */
    setNotes(pf.notes || "");
    setDeliveryDate(getDeliverySummary(loadedItems));
    setShowCreateModal(true);
  };
  // Handle Currency selection conversion
  const handleCurrencyChange = (newCurrency: Proforma["currency"]) => {
    if (newCurrency === currency) return;
    const newRate = marketRateFor(newCurrency);
    if ((!pricingExchangeRate || !newRate) && items.some((item) => item.unitPriceRIYAL || item.unitCost)) {
      alert("برای تبدیل قیمت‌ها و بهای تمام‌شده، نرخ هر دو ارز باید مشخص باشد.");
      return;
    }
    setCurrency(newCurrency);
    setHistoricalExchangeRate(newRate);

    // The cost is in the document's currency too, so it converts with the price
    // — the whole point of holding it that way is that the two stay comparable,
    // and converting one without the other would turn a 30% margin into
    // whatever the rate happens to be.
    const convert = (amount: number) => amount === 0 ? 0
      : Math.round((amount * pricingExchangeRate / newRate) * 100) / 100;

    const updatedItems = items.map((item) => ({
      ...item,
      unitPriceRIYAL: convert(item.unitPriceRIYAL),
      unitCost: item.unitCost === null || item.unitCost === undefined
        ? item.unitCost
        : convert(item.unitCost),
      costCurrency: item.costSource ? newCurrency : item.costCurrency,
    }));
    setItems(updatedItems);
  };
  // Add Item line
  /**
   * Selecting a project fills the buyer and the lines it asked for.
   *
   * This is what a proforma is *for*: the project records what the customer
   * wants, and the proforma prices it. It read `proj.itemsNeeded` off the
   * project list, which never carried the lines — they are children, and no
   * list projection includes them — so nothing was ever loaded and every
   * proforma had to be typed out again.
   *
   * The project's own record is fetched, and so is each product it names: their
   * prices, stock and technical description are not on a picker row either, and
   * the picker only holds whatever was last searched for.
   */
  const applyProjectSelection = async (projId: string) => {
    setProjectId(projId);
    if (!projId) return;

    let detail: Project;
    try {
      detail = detailToProject(await projectsApi.get(projId));
    } catch (err) {
      reportError(err, 'بارگذاری اطلاعات پروژه با خطا مواجه شد.');
      return;
    }

    if (detail.customerId) setCustomerId(detail.customerId);

    const needed = detail.itemsNeeded ?? [];
    if (needed.length === 0) return;

    // One read per distinct catalogue product, not one per line.
    const ids = [...new Set(needed.map((i) => i.productId).filter(
      (id): id is string => !!id && id !== 'generic',
    ))];
    const catalogue = new Map<string, Product>();
    await Promise.all(ids.map(async (id) => {
      try {
        catalogue.set(id, detailToProduct(await productsApi.get(id)));
      } catch {
        // A line whose product has since been deleted still carries its name.
      }
    }));

    let overStock = false;
    const stockOf = (prod: Product | undefined, variantId?: string) => {
      if (!prod) return undefined;
      if (variantId) return prod.variants?.find((v) => v.id === variantId)?.stockLevel;
      return prod.stockLevel;
    };

    const newItems = needed.map((line) => {
      const prod = line.productId ? catalogue.get(line.productId) : undefined;
      const variant = prod?.variants?.find((v) => v.id === line.variantId);
      const stock = stockOf(prod, line.variantId);
      // A product supplied to order is never short: it is bought for the job.
      const toOrder = !prod || (prod.supplyType || 'INVENTORY') === 'ORDER' || stock === 0;
      if (!toOrder && stock !== undefined && line.quantity > stock) overStock = true;

      return {
        editorKey: ++editorKey.current,
        requestKey: line.requestKey,
        productId: line.productId === 'generic' ? '' : line.productId,
        variantId: line.variantId,
        productName: prod?.displayName || line.name,
        originCountryCode: DEFAULT_ORIGIN_COUNTRY,
        productCode: (variant?.sku ?? prod?.code) || '',
        brand: prod?.brand || '',
        quantity: line.quantity,
        unit: defaultUnitFor(prod?.unit),
        ...(prod
          ? catalogueLinePricing(prod, variant)
          : { unitPriceRIYAL: 0, ...costPatchFor(prod, variant) }),
        techSpecs: describeProduct(prod, variant),
        deliveryRange: '۳-۴',
        deliveryUnit: 'هفته' as const,
        deliveryType: 'کاری' as const,
        deliveryPostfix: 'پس از تایید پیش فاکتور و دریافت پیش پرداخت',
        tagNumber: line.tagNumber,
      };
    });

    if (overStock) {
      const keep = window.confirm(
        'هشدار انبار:\n'
        + 'تعداد برخی از اقلام درخواستی پروژه از موجودی انبار بیشتر است.\n'
        + 'آیا مایلید با وجود کسر موجودی، همان تعداد درخواستی پروژه ثبت شود؟\n'
        + 'در غیر این‌صورت، مقادیر به موجودی فعلی انبار محدود خواهند شد.',
      );
      if (!keep) {
        newItems.forEach((item, idx) => {
          const line = needed[idx];
          const prod = line.productId ? catalogue.get(line.productId) : undefined;
          const stock = stockOf(prod, line.variantId);
          const toOrder = !prod || (prod.supplyType || 'INVENTORY') === 'ORDER' || stock === 0;
          if (!toOrder && stock !== undefined && item.quantity > stock) item.quantity = stock;
        });
      }
    }

    setItems(newItems);
    setNotes((prev) => updateNotesForItems(prev, newItems, isEqualDelivery));
    setDeliveryDate(getDeliverySummary(newItems));
  };

  const [showAdvisor, setShowAdvisor] = useState(false);
  useEffect(() => { if (!showCreateModal) setShowAdvisor(false); }, [showCreateModal]);

  const latestItems = React.useRef(items);
  latestItems.current = items;
  const resolveAdvisorProduct = async (item: SuggestedItem) => {
    if (!item.productId || item.match !== "exact") return {};
    const product = detailToProduct(await productsApi.get(item.productId));
    const variant = product.variants?.find(v => v.id === item.variantId);
    if (item.variantId && (!variant || variant.sku !== item.sku)) throw new Error("مدل کالا تغییر کرده است. دوباره بررسی کنید.");
    rememberProduct(product);
    return { product, variant };
  };
  const handleAddSuggestion = async (item: SuggestedItem, target?: string) => {
    const source = items.find(row => advisorRowKey(row) === target);
    const { product, variant } = await resolveAdvisorProduct(item);
    if (items !== latestItems.current) throw new Error("فرم تغییر کرده است. دوباره تلاش کنید.");
    const specText = [
      product && item.orderCode ? `Order code: ${item.orderCode}` : "",
      suggestionSpecText(item),
    ].filter(Boolean).join("\n");

    const firstItem = items[0];
    const range = isEqualDelivery && firstItem ? firstItem.deliveryRange : "۳-۴";
    const unit = isEqualDelivery && firstItem ? firstItem.deliveryUnit : ("هفته" as const);
    const dtype = isEqualDelivery && firstItem ? firstItem.deliveryType : ("کاری" as const);
    const payment = isEqualDelivery && firstItem ? (firstItem.paymentTerm ?? "") : "";
    const postfix = isEqualDelivery && firstItem
      ? firstItem.deliveryPostfix
      : "پس از تایید پیش فاکتور و دریافت پیش پرداخت";

    const added: DraftProformaItem = {
        editorKey: ++editorKey.current,
        requestKey: source?.requestKey,
        // A product the adviser could not resolve becomes a free-text line
        // rather than a made-up foreign key.
        productId: product?.id ?? "",
        variantId: variant?.id,
        productName: item.productName,
        decision: { specs: specText, orderCode: item.orderCode, issues: item.issues ?? [], sources: item.sources ?? [] },
        originCountryCode: DEFAULT_ORIGIN_COUNTRY,
        productCode: product ? variant?.sku || product.code : item.orderCode || item.sku || item.productCode || "",
        brand: item.brand || product?.brand || "",
        quantity: item.quantity ?? 1,
        tagNumber: item.tagNumber,
        deviation: !!item.deviations?.length,
        deviations: item.deviations,
        unit: defaultUnitFor(item.unit || product?.unit),
        unitPriceRIYAL: 0,
        ...costPatchFor(product, variant),
        techSpecs: specText,
        selectedImage: item.imageUrl,
        deliveryRange: range,
        deliveryUnit: unit,
        deliveryType: dtype,
        deliveryPostfix: postfix,
        paymentTerm: payment,
        status: "جاری",
    };
    setItems([...items, added]);
    setAdvisorEdits(old => [...old, { after: added }]);
  };

  /**
   * A fresh goods line, seeded but not yet placed.
   *
   * Extracted when the «+» moved onto the row: appending to the end and
   * inserting after a row are two different placements of **one** seeded line,
   * and two copies of that seeding is how the uniform delivery terms come to
   * be carried by one path and not the other.
   *
   * Answers null when the catalogue is empty, which is the one case with
   * nothing to seed from; every caller simply does nothing.
   */
  const newItemLine = (): DraftProformaItem | null => {
    const firstProd = products[0];
    if (!firstProd) return null;
    // See `handleItemProductChange`: the line is seeded from this product, so
    // it must stay resolvable once the picker's matches move on.
    rememberProduct(firstProd);
    // Convert first product's IRR basePrice to the selected currency
    let qty = 1;
    if (
      (firstProd.stockLevel === 0 ? "ORDER" : (firstProd.supplyType || "INVENTORY")) !== "ORDER" &&
      firstProd.stockLevel !== undefined
    ) {
      if (qty > firstProd.stockLevel) {
        const confirmQty = window.confirm(
          `موجودی کالای پیش‌فرض (${firstProd.displayName}) در انبار (${firstProd.stockLevel} ${firstProd.unit || "عدد"}) است.\nآیا می‌خواهید با وجود محدودیت موجودی، تعداد درخواستی ثبت شود؟`,
        );
        if (!confirmQty) {
          qty = firstProd.stockLevel;
        }
      }
    }

    const firstItem = items[0];
    const range =
      isEqualDelivery && firstItem ? firstItem.deliveryRange : "۳-۴";
    const unit =
      isEqualDelivery && firstItem ? firstItem.deliveryUnit : ("هفته" as const);
    const dtype =
      isEqualDelivery && firstItem ? firstItem.deliveryType : ("کاری" as const);
    const payment = isEqualDelivery && firstItem ? (firstItem.paymentTerm ?? "") : "";
    const postfix =
      isEqualDelivery && firstItem
        ? firstItem.deliveryPostfix
        : "پس از تایید پیش فاکتور و دریافت پیش پرداخت";

    return {
        editorKey: ++editorKey.current,
        productId: firstProd.id,
        productName: firstProd.displayName,
        originCountryCode: DEFAULT_ORIGIN_COUNTRY,
        productCode: firstProd.code,
        brand: firstProd.brand,
        quantity: qty,
        unit: defaultUnitFor(firstProd.unit),
        unitPriceRIYAL: 0,
        ...costPatchFor(firstProd),
        // Seeded from whichever product the picker holds first, so it has to
        // be remembered: when the user searches for the one they actually
        // want, this one leaves the matches — and the handler that replaces it
        // needs to find it to subtract its description.
        techSpecs: describeProduct(firstProd),
        selectedImage:
          firstProd.images && firstProd.images.length > 0
            ? firstProd.images[0]
            : undefined,
        deliveryRange: range,
        deliveryUnit: unit,
        deliveryType: dtype,
        deliveryPostfix: postfix,
        paymentTerm: payment,
    };
  };

  /**
   * The first line of an empty document.
   *
   * The per-row «+» is the ordinary way to add one, and a document with no
   * rows has no row to press it on — so this is drawn **only** while the list
   * is empty. Without it the form would be a dead end on every new quotation,
   * which is a worse fault than the toolbar button it replaced.
   */
  const handleAddItemLine = () => {
    const blank = newItemLine();
    if (!blank) return;
    const newItems = [...items, blank];
    setItems(newItems);
    setNotes((prevNotes) =>
      updateNotesForItems(prevNotes, newItems, isEqualDelivery),
    );
    setDeliveryDate(getDeliverySummary(newItems));
  };
  /**
   * Copy a line, immediately below the one it came from.
   *
   * Two sizes of the same transmitter, or the same item on two tags, differ by
   * a word and a number; re-picking the product, re-configuring it and
   * re-entering the price and the cost is the whole line again.
   *
   * The copy gets **no** `id`. That field is the line the client read the row
   * under — `preserveLineCosts` matches on it to put back a cost a cost-blind
   * user cannot see — so two lines carrying the same id would both claim one
   * stored row. It is a new line, and a new line has no id yet.
   */
  const handleDuplicateItemLine = (index: number) => {
    const source = items[index];
    if (!source) return;
    const { id: _id, ...copy } = source;
    const newItems = [
      ...items.slice(0, index + 1),
      { ...copy, advisorRowKey: undefined, editorKey: ++editorKey.current },
      ...items.slice(index + 1),
    ];
    setItems(newItems);
    setNotes((prevNotes) =>
      updateNotesForItems(prevNotes, newItems, isEqualDelivery),
    );
    setDeliveryDate(getDeliverySummary(newItems));
  };

  /**
   * A blank line, immediately below the one the button sits on.
   *
   * «افزودن ردیف کالا» used to be one button in the toolbar above the whole
   * grid, which always appended to the **end** — so building a quotation in
   * the order a customer asked for it meant adding a line at the bottom and
   * then having no way to move it. The control is on the row now, which is
   * also where the copy and the delete already are, so the three things a
   * person does to a line are in one place.
   *
   * It is a *new* line and not a copy: the copy button is beside it and says
   * so. Everything `handleAddItemLine` seeded stays seeded — the default
   * product, the uniform delivery and payment terms — because a line added in
   * the middle of a document is no different from one added at the end.
   */
  const handleInsertItemLine = (index: number) => {
    const blank = newItemLine();
    if (!blank) return;
    const newItems = [
      ...items.slice(0, index + 1),
      blank,
      ...items.slice(index + 1),
    ];
    setItems(newItems);
    setNotes((prevNotes) =>
      updateNotesForItems(prevNotes, newItems, isEqualDelivery),
    );
    setDeliveryDate(getDeliverySummary(newItems));
  };

  // Remove Item line
  const handleRemoveItemLine = (index: number) => {
    if (items.length === 1) return;
    const newItems = items.filter((_, i) => i !== index);
    setItems(newItems);
    // Removing the only deviating line makes the document comply again.
    const complianceChanged = hasDeviations(items) !== hasDeviations(newItems);
    setNotes((prevNotes) => {
      const next = updateNotesForItems(prevNotes, newItems, isEqualDelivery);
      return complianceChanged ? setNoDeviationStatement(next, !hasDeviations(newItems)) : next;
    });
    setDeliveryDate(getDeliverySummary(newItems));
  };
  // Handle Item delivery fields change
  const handleItemDeliveryFieldChange = (
    index: number,
    field: string,
    value: any,
  ) => {
    let newItems = [...items];
    if (isEqualDelivery) {
      newItems = newItems.map((item) => ({
        ...item,
        [field]: value,
      }));
    } else {
      newItems[index] = {
        ...newItems[index],
        [field]: value,
      };
    }
    setItems(newItems);
    setNotes((prevNotes) =>
      updateNotesForItems(prevNotes, newItems, isEqualDelivery),
    );
    setDeliveryDate(getDeliverySummary(newItems));
  };

  // Toggle Equal Delivery Time Checkbox
  const handleToggleEqualDelivery = (checked: boolean) => {
    setIsEqualDelivery(checked);
    if (checked && items.length > 0) {
      const firstItem = items[0];
      const updatedItems = items.map((item) => ({
        ...item,
        deliveryRange: firstItem.deliveryRange || "۳-۴",
        deliveryUnit: firstItem.deliveryUnit || "هفته",
        deliveryType: firstItem.deliveryType || "کاری",
        deliveryPostfix:
          firstItem.deliveryPostfix ||
          "پس از تایید پیش فاکتور و دریافت پیش پرداخت",
        /*
          `??`, not `||`. «انتخاب نشده» is a deliberate answer, so switching the
          uniform toggle on has to copy the first row's *blank* down as a blank
          rather than reaching for a default that does not exist.
        */
        paymentTerm: firstItem.paymentTerm ?? "",
      }));
      setItems(updatedItems);
      setNotes((prevNotes) =>
        updateNotesForItems(prevNotes, updatedItems, checked),
      );
      setDeliveryDate(getDeliverySummary(updatedItems));
    } else if (!checked && items.length > 0) {
      setNotes((prevNotes) =>
        updateNotesForItems(prevNotes, items, checked),
      );
    }
  };
  // Get product or variant price in proforma's active currency
  /**
   * The technical description a proforma line carries.
   *
   * Two sources, in this order: what the configurator decided for this SKU, and
   * then what was typed into the product when it was defined in the inventory
   * module. Only the first was ever printed, so everything a colleague had
   * written about the equipment — the part the customer actually reads — never
   * reached the document.
   *
   * `previous` keeps whatever the user has typed on the line themselves: the
   * feature lines and the stored description are replaced, their own text is
   * not.
   */
  /**
   * A line's specification text, with the rule itself in `productConfig.ts`.
   *
   * `previousProd` is the product the line is moving *away* from, and it is
   * what stops that product's description being kept as "something the user
   * typed" — see `describeProductSpec`.
   */
  const describeProduct = (
    prod?: Product,
    variant?: ProductVariant,
    previous?: string,
    previousProd?: Product,
  ): string => {
    const attributes = variant?.attributes ?? {};
    const ownerOf = (p?: Product) => ({
      description: p?.description,
      featureNames: p?.features?.map((f) => f.name)
        ?? (p === prod ? Object.keys(attributes) : []),
    });
    return describeProductSpec(
      ownerOf(prod), attributes, previous,
      previousProd ? ownerOf(previousProd) : undefined,
    );
  };

  const getProductOrVariantPriceInProformaCurrency = (
    product: Product,
    variant?: ProductVariant
  ): number => {
    const convert = (amount: number, source: string) => {
      if (source === currency) return currency === "ریال" ? amount : roundInCurrency(amount, false);
      const sourceRate = pricingRateFor(source);
      if (!sourceRate || !pricingExchangeRate) return 0;
      return roundInCurrency(amount * sourceRate / pricingExchangeRate, currency === "ریال");
    };
    if (variant?.priceForeign) {
      return convert(variant.priceForeign, variant.currencyForeign || product.currencyForeign || "یورو");
    }
    if (variant?.priceRIYAL !== undefined) return convert(variant.priceRIYAL, "ریال");
    if (product.priceForeign) return convert(product.priceForeign, product.currencyForeign || "یورو");
    return convert(product.basePriceRIYAL || 0, "ریال");
  };

  /**
   * A line's cost, prefilled from the catalogue when the catalogue knows it.
   *
   * The same landed cost the price calculator would show, converted into the
   * proforma's currency by the same rate the price beside it uses. This is a
   * suggestion, not a fact about the sale: the user can overwrite it, and
   * whatever ends up on the line is what gets stored — which is the point of
   * storing it rather than looking it up again later.
   *
   * Everything null when the product has no calculator filled in. A blank is an
   * honest "nobody has said", and the save then asks; a zero would be a claim
   * that the goods were free.
   */
  const costPatchFor = (
    product?: Product,
    variant?: ProductVariant,
    targetCurrency = currency,
  ): Pick<ProformaItem, "unitCost" | "costCurrency" | "costSource"> => {
    const blank = { unitCost: null, costCurrency: null, costSource: null };
    if (!product) return blank;

    // One reader, shared with the server — see `landedUnitCostOf`. The SKU's own
    // calculator wins and one with none inherits the product's, which this side
    // used not to do: the same item then offered a figure in a report and an
    // empty box here.
    const landedRial = landedUnitCostOf(
      variant ? calcSeedOf(variant) : null,
      calcSeedOf(product),
    );
    if (landedRial === null) return blank;

    const proformaRate = pricingRateFor(targetCurrency);
    if (!proformaRate) return blank;

    return {
      unitCost: roundInCurrency(landedRial / proformaRate, targetCurrency === "ریال"),
      costCurrency: targetCurrency,
      costSource: COST_SOURCES.PRICE_CALCULATOR,
    };
  };

  /**
   * A catalogue line's price, cost and calculator working, in one place.
   *
   * **A SKU's warehouse price is its cost** (`skuCostPricing.ts`): when the
   * chosen SKU carries one it becomes «بهای تمام‌شده», the selling price is that
   * cost marked up by the calculator's default margin, and the line's own
   * `priceCalc` is seeded with the same cost so the calculator opens where the
   * line stands. A SKU with no price, or no SKU at all, is priced as before.
   */
  const catalogueLinePricing = (
    product: Product,
    variant?: ProductVariant,
  ): Pick<ProformaItem, "unitPriceRIYAL" | "unitCost" | "costCurrency" | "costSource" | "priceCalc"> => {
    const hasSkuPrice = !!variant
      && ((Number(variant.priceForeign) || 0) > 0 || (Number(variant.priceRIYAL) || 0) > 0);
    if (!variant || !hasSkuPrice) {
      return {
        unitPriceRIYAL: getProductOrVariantPriceInProformaCurrency(product, variant),
        ...costPatchFor(product, variant),
        priceCalc: null,
      };
    }

    const isRial = (currency || "ریال") === "ریال";
    const cost = roundInCurrency(getProductOrVariantPriceInProformaCurrency(product, variant), isRial);
    const profitPct = skuProfitPct(variant);

    // The calculator works in the SKU's own currency, the one it is stored in.
    const skuCurrency = product.currencyForeign || variant.currencyForeign || "یورو";
    const skuRate = pricingRateFor(skuCurrency);
    const costForeign = (Number(variant.priceForeign) || 0) > 0
      ? Number(variant.priceForeign)
      : skuRate > 0 ? Math.round(((Number(variant.priceRIYAL) || 0) / skuRate) * 10_000) / 10_000 : 0;

    return {
      unitPriceRIYAL: sellingFromCost(cost, profitPct, isRial),
      unitCost: cost,
      costCurrency: currency || "ریال",
      costSource: COST_SOURCES.PRICE_CALCULATOR,
      // Without a rate the cost cannot be stated in the SKU's currency, so the
      // calculator falls back to the catalogue's own working.
      priceCalc: skuRate > 0 && costForeign > 0
        ? skuCostCalcSeed({ costForeign, currency: skuCurrency, rate: skuRate, profitPct })
        : null,
    };
  };

  /** The line whose price was just published, so the button can say so. */
  const [publishedPriceIdx, setPublishedPriceIdx] = useState<number | null>(null);

  /**
   * Puts a line's price into the warehouse, when the user asks for it.
   *
   * Deliberately a button and not a side effect of typing. A price on a
   * proforma is usually specific to that deal — a discount for this customer,
   * an urgency premium, a bundled figure — so pushing every number typed into a
   * line back to the catalogue would let one negotiation rewrite the list price
   * for everybody. The calculator writes back because opening a pricing tool
   * and pressing «اعمال» is an act of pricing the item; typing in a grid is not.
   *
   * What was missing was not the rule but any sign of it: from the user's seat
   * both are "I set the price of this SKU", and nothing said one propagated and
   * the other did not.
   */
  const publishPriceToWarehouse = async (index: number) => {
    const item = items[index];
    const prod = products.find((p) => p.id === item?.productId);
    if (!item || !prod) return;

    const variant = item.variantId ? prod.variants?.find((v) => v.id === item.variantId) : undefined;

    // A SKU's warehouse price is its cost, so a SKU line publishes the line's
    // «بهای تمام‌شده»; a product with no SKU still publishes its selling price.
    const price = variant ? Number(item.unitCost) || 0 : Number(item.unitPriceRIYAL) || 0;
    if (price <= 0) {
      alert(variant ? 'ابتدا بهای تمام‌شده این ردیف را وارد کنید.' : 'ابتدا بهای واحد این ردیف را وارد کنید.');
      return;
    }

    /*
     * To rial at the document's own rate.
     *
     * `historicalExchangeRate` first: it is the rate this proforma is priced at,
     * so it is what its figures actually mean. Today's rate is the fallback for
     * a document that never recorded one.
     */
    const documentCurrency = currency || 'ریال';
    const documentRate = pricingExchangeRate;
    if (!(documentRate > 0)) {
      alert('نرخ تسعیر این پیش‌فاکتور مشخص نیست، بنابراین معادل ریالی قیمت قابل محاسبه نیست.');
      return;
    }

    const priceRial = Math.round(price * documentRate);

    // The catalogue's own currency leads — every SKU under a product follows it.
    const warehouseCurrency = prod.currencyForeign || variant?.currencyForeign || documentCurrency;
    const priceForWarehouse = priceInWarehouseCurrency(
      price, priceRial, documentCurrency, warehouseCurrency, marketRateFor,
    );

    const target = variant ? `SKU ${variant.sku}` : prod.displayName;
    const current = variant
      ? (variant.priceRIYAL ?? 0)
      : (prod.basePriceRIYAL ?? 0);
    const confirmed = window.confirm(
      `${variant ? 'قیمت تمام‌شده' : 'قیمت فروش'} «${target}» در انبار به‌روزرسانی شود؟\n\n`
      + `قیمت فعلی انبار: ${formatMoney(Math.round(current))} ریال\n`
      + `قیمت جدید: ${formatMoney(priceRial)} ریال`
      + (priceForWarehouse === null
        ? '\n\nنرخ ارز انبار معلوم نیست، پس فقط مبلغ ریالی ثبت می‌شود.'
        : ` (${formatMoney(priceForWarehouse)} ${warehouseCurrency})`),
    );
    if (!confirmed) return;

    // Same shape as the calculator's write: the amount restated in the item's
    // own currency, and the currency itself restated rather than replaced.
    const warehousePrice = priceForWarehouse === null
      ? { currencyForeign: warehouseCurrency }
      : { priceForeign: priceForWarehouse, currencyForeign: warehouseCurrency };

    const saved = await updateProductById(prod.id, (full) => (variant
      ? {
          ...full,
          currencyForeign: warehouseCurrency,
          variants: (full.variants || []).map((v) =>
            v.id === variant.id ? { ...v, priceRIYAL: priceRial, ...warehousePrice } : v,
          ),
        }
      : { ...full, basePriceRIYAL: priceRial, ...warehousePrice }));

    if (!saved) return;
    setPublishedPriceIdx(index);
    window.setTimeout(() => setPublishedPriceIdx((n) => (n === index ? null : n)), 2500);
  };

  // Handle Item Select product
  const handleItemProductChange = (index: number, prodId: string) => {
    const prod = products.find((p) => p.id === prodId);
    if (!prod) return;

    /*
     * The product the line is leaving. Without it the outgoing product's
     * description reads as text the user typed and is kept — which is how a new
     * line, seeded from whichever product the picker held first, printed that
     * product's specification above the one actually chosen.
     *
     * **It has to still be findable, and that is what was wrong.** `products`
     * is the picker's current matches plus what this screen has written to, and
     * choosing a different product means typing a search term — which replaces
     * the matches. So by the time this ran, the product being left had usually
     * dropped out of the list, `previousProd` was `undefined`, and its four or
     * five description lines survived every subsequent change and every
     * configuration. Remembering a product when a line is put on it (below, and
     * in `handleAddItem`) is what keeps it reachable after the search moves on
     * — the same reason `productOverrides` exists at all.
     */
    const previousProd = products.find((p) => p.id === items[index]?.productId);
    rememberProduct(prod);

    const basePriceInSelectedCurrency = getProductOrVariantPriceInProformaCurrency(prod);

    const newItems = [...items];

    let currentQty = newItems[index].quantity;
    const effectiveSupplyType = prod.stockLevel === 0 ? "ORDER" : (prod.supplyType || "INVENTORY");
    if (effectiveSupplyType !== "ORDER" && prod.stockLevel !== undefined) {
      if (currentQty > prod.stockLevel) {
        const confirmQty = window.confirm(
          `موجودی کالا در انبار (${prod.stockLevel} ${prod.unit || "عدد"}) کمتر از تعداد درخواستی (${currentQty}) است.\nآیا می‌خواهید با وجود کسر موجودی، مقدار درخواستی ثبت شود؟`,
        );
        if (!confirmQty) {
          currentQty = prod.stockLevel;
        }
      }
    }

    newItems[index] = {
      editorKey: newItems[index].editorKey,
      requestKey: newItems[index].requestKey,
      productId: prodId,
      variantId: undefined, // Reset variant if product changes
      productName: prod.displayName,
      originCountryCode: newItems[index].originCountryCode,
      productCode: prod.code,
      brand: prod.brand,
      supplyMethod: prod.supplyType === "ORDER" ? "ORDER" : "INVENTORY",
      quantity: currentQty,
      // The product's own unit, so picking «متر» cable does not stay «عدد».
      unit: defaultUnitFor(prod.unit),
      unitPriceRIYAL: basePriceInSelectedCurrency,
      ...costPatchFor(prod),
      // No variant yet: the stored description alone, plus anything typed.
      techSpecs: describeProduct(prod, undefined, newItems[index].techSpecs, previousProd),
      selectedImage:
        prod.images && prod.images.length > 0 ? prod.images[0] : undefined,
    };
    setItems(newItems);
  };

  const handleItemVariantChange = (index: number, variantId: string) => {
    const newItems = [...items];
    const item = newItems[index];
    const prod = products.find((p) => p.id === item.productId);
    if (!prod || !prod.hasVariants || !prod.variants) return;

    const variant = prod.variants.find((v) => v.id === variantId);
    if (!variant) return;

    let currentQty = item.quantity;
    const effectiveSupplyType = variant.stockLevel === 0 ? "ORDER" : (prod.supplyType || "INVENTORY");
    if (effectiveSupplyType !== "ORDER" && variant.stockLevel !== undefined) {
      if (currentQty > variant.stockLevel) {
        const confirmQty = window.confirm(
          `موجودی کالا در انبار (${variant.stockLevel} ${prod.unit || "عدد"}) کمتر از تعداد درخواستی (${currentQty}) است.\nآیا می‌خواهید با وجود کسر موجودی، مقدار درخواستی ثبت شود؟`
        );
        if (!confirmQty) {
          currentQty = variant.stockLevel;
        }
      }
    }

    const newTechSpecs = describeProduct(prod, variant, item.techSpecs);

    newItems[index] = {
      ...item,
      variantId: variant.id,
      decision: variant.id === item.variantId ? item.decision : undefined,
      productCode: variant.sku,
      quantity: currentQty,
      supplyMethod: effectiveSupplyType === "ORDER" ? "ORDER" : "INVENTORY",
      // The previous SKU's working priced a different item: the new one's
      // cost comes from the catalogue, and so does the calculator's seed.
      ...(() => {
        const pricing = catalogueLinePricing(prod, variant);
        return pricing.unitPriceRIYAL || (item.decision && variant.id !== item.variantId) ? pricing : { ...pricing, unitPriceRIYAL: item.unitPriceRIYAL };
      })(),
      techSpecs: newTechSpecs,
    };
    setItems(newItems);
  };

  // Handle Item fields modifications (generic to support strings or numbers)
  /*
   * The unit a line is counted in.
   *
   * The list is user-editable (تنظیمات ← لیست‌های بازشو ← واحدهای سنجش), so it
   * is read from there rather than hardcoded; «عدد» is only the fallback for a
   * settings record that has none, which is also why every printed document
   * used to say «عدد» whatever the goods were.
   */
  const unitOptions = settings?.dropdownItems?.units?.length
    ? settings.dropdownItems.units
    : ["عدد"];

  /**
   * The payment arrangements this company offers, from its own settings.
   *
   * Read from `dropdownItems.paymentTerms` rather than written out here for the
   * same reason the units are: it is the company's list, editable on the
   * settings screen, and a second copy in a form is one that goes out of date
   * silently. There is no fallback list — a settings record with none offers
   * only «انتخاب نشده», which is the honest answer and points at the screen
   * where the terms are added.
   */
  const paymentTermOptions = settings?.dropdownItems?.paymentTerms ?? [];
  /**
   * The categories a hand-typed line can be filed under: the warehouse's own
   * list plus «سایر». A catalogue line takes its product's category and is
   * never asked — see `lineCategory`.
   */
  const manualCategoryOptions = manualLineCategoryOptions(settings?.dropdownItems?.categories ?? []);
  /** A catalogue product brings its own unit; anything else starts at the first. */
  const defaultUnitFor = (unit?: string) => unit || unitOptions[0];

  /**
   * Whether this user may see what the goods cost.
   *
   * The server already blanks the figures for anybody else, so this is the
   * courtesy half: without it they would be shown an empty cost box they cannot
   * fill and a save that refuses over it. The rule itself lives on the server —
   * hiding a column hides it from the person looking at the screen and from
   * nobody else.
   */
  const showCosts = canSeeCosts(currentUser);

  /**
   * Setting a line's cost, which is never one field on its own.
   *
   * `unitCost` and `costSource` have to move together: a figure with no source
   * cannot be told apart from the migration's guess, and a source with no figure
   * is not an answer. `costCurrency` is stamped from the document because that
   * is what the number is in — the server overwrites it with the same value, and
   * keeping the form honest about it means the margin shown here is the margin
   * that gets stored.
   */
  const setItemCost = (
    index: number,
    patch: Pick<ProformaItem, "unitCost" | "costSource">,
  ) => {
    const newItems = [...items];
    newItems[index] = {
      ...newItems[index],
      ...patch,
      costCurrency: currency || "ریال",
    };
    setItems(newItems);
  };

  const handleItemFieldChange = (index: number, field: string, value: any) => {
    const newItems = [...items];
    let sanitizedVal = value;
    if (field === "quantity" || field === "unitPriceRIYAL") {
      sanitizedVal = Math.max(0, Number(value));

      if (field === "quantity" && newItems[index].productId) {
        const prod = products.find((p) => p.id === newItems[index].productId);
        if (
          prod &&
          newItems[index].supplyMethod !== "ORDER" &&
          prod.stockLevel !== undefined
        ) {
          if (sanitizedVal > prod.stockLevel) {
            const confirmQty = window.confirm(
              `موجودی کالا در انبار (${prod.stockLevel} ${prod.unit || "عدد"}) کمتر از تعداد درخواستی (${sanitizedVal}) است.\nآیا می‌خواهید با وجود کسر موجودی، مقدار درخواستی ثبت شود؟`,
            );
            if (!confirmQty) {
              sanitizedVal = prod.stockLevel;
            }
          }
        }
      }
    }
    newItems[index] = {
      ...newItems[index],
      ...(field === "productCode" && newItems[index].decision && sanitizedVal !== newItems[index].productCode
        ? { decision: undefined, unitPriceRIYAL: 0, unitCost: null, costCurrency: null, costSource: null, priceCalc: null } : {}),
      [field]: sanitizedVal,
    };
    setItems(newItems);
  };
  /*
   * The document's money, from the one rule the server also runs.
   *
   * These four figures used to be worked out here and again, differently, on
   * the server: this side rounded the discount and the tax, that side did not,
   * so what was approved on screen as «۹۶۸ دلار» was stored and printed as
   * 968.22. Two calculations of one thing is how the form and the document come
   * to disagree — see `src/utils/proformaTotals.ts`.
   */
  const formTotals = proformaType === "TECHNICAL" ? UNPRICED_PROFORMA_TOTALS : computeProformaTotals({
    lineTotals: items.map((item) => item.quantity * item.unitPriceRIYAL),
    discountPercent,
    taxPercent,
  });
  const subTotal = formTotals.totalAmount;
  const discountAmount = formTotals.discountAmount;
  const taxAmount = formTotals.taxAmount;
  const finalAmount = formTotals.finalAmount;
  // Handle Save (Add / Update)
  const advisorRowKey = (row: DraftProformaItem) => row.advisorRowKey || row.id || `${advisorDraftId || "row"}-${row.editorKey}`;
  const advisorRowCost = (row: DraftProformaItem) =>
    showCosts && proformaType !== "TECHNICAL" && row.costSource
      && row.costCurrency === (currency || "ریال") && Number(row.unitCost) > 0
      ? Number(row.unitCost) : undefined;

  const applyAdvisorEdit = (before: DraftProformaItem, patch: Partial<DraftProformaItem>) => {
    const after = { ...before, ...patch };
    setItems(current => current.map(row => row === before ? after : row));
    setAdvisorEdits(old => [...old, { before, after }]);
  };
  const undoAdvisorEdit = (key?: string) => {
    const change = [...advisorEdits].reverse().find(entry =>
      items.includes(entry.after) && (!key || advisorRowKey(entry.after) === key));
    if (!change) return false;
    const { before, after } = change;
    setItems(current => current.flatMap(row => row !== after ? [row] : before ? [before] : []));
    setAdvisorEdits(old => old.filter(entry => entry !== change));
    return true;
  };

  const applyOfferCost = (key: string, offer: SupplierOffer, extra: number, apply: boolean) => {
    const row = items.find(item => advisorRowKey(item) === key);
    if (!row || !showCosts || proformaType === "TECHNICAL" || !Number.isFinite(extra) || extra < 0) return null;
    const rate = pricingRateFor(offer.currency);
    if (!rate || !documentExchangeRate) return null;
    const seed = skuCostCalcSeed({ currency: offer.currency, costForeign: offer.price, rate, profitPct: 0 });
    const stored = row.priceCalc;
    const reuse = stored?.calcMode === "BREAKDOWN" && stored.calcCurrency === offer.currency;
    const previousExtra = reuse ? Number(stored.advisorExtraRial || 0) : 0;
    const calc = { ...(reuse ? stored : seed), calcMode: seed.calcMode, calcCurrency: offer.currency,
      calcPriceForeign: offer.price, calcExchangeRate: rate,
      advisorExtraRial: extra * documentExchangeRate,
      calcOtherCostsRIYAL: (reuse ? Math.max(0, Number(stored.calcOtherCostsRIYAL || 0) - previousExtra) : 0) + extra * documentExchangeRate,
    };
    const landed = landedUnitCostOf(calc);
    if (!landed) return null;
    const cost = roundInCurrency(landed / documentExchangeRate, currency === "ریال");
    if (apply) {
      const code = row.decision?.orderCode || row.productCode;
      if (offer.validUntil && offer.validUntil < getTodayShamsi()) return null;
      if (code && offer.partNumber && comparableCode(code) !== comparableCode(offer.partNumber)) return null;
      const summary = [
        offer.supplier + " · " + offer.name + " · " + (offer.partNumber || "کد نامشخص"),
        "قیمت خرید واحد " + formatMoney(offer.price) + " " + offer.currency + " با نرخ " + formatMoney(rate),
        reuse ? "هزینه‌های ثبت‌شده در محاسبه‌گر لحاظ شد." : "قیمت خرید و هزینهٔ اضافی مبنای محاسبه است.",
        "بهای واحد " + formatMoney(cost) + " " + currency + " روی ردیف اعمال شود؟",
      ];
      if (window.confirm(summary.join("\n"))) applyAdvisorEdit(row, {
        unitCost: cost, costSource: COST_SOURCES.PRICE_CALCULATOR, costCurrency: currency, priceCalc: calc,
      });
    }
    return cost;
  };

  const handleSaveProforma = (e: React.FormEvent) => {
    e.preventDefault();
    if (specImageUploads > 0) return;
    if (!customerId) {
      alert('لطفاً خریدار پیش‌فاکتور را انتخاب کنید.');
      return;
    }
    if (proformaType !== "TECHNICAL" && !documentExchangeRate) {
      alert("نرخ تسعیر مبنا را به‌صورت عدد مثبت وارد کنید.");
      return;
    }

    // Project-Proforma Customer Mismatch Check on Save
    // A SearchableSelect, so the browser enforces nothing; the asterisk beside
    // this field was decoration until now.
    if (isFieldRequired(settings, "proformas", "projectId") && !projectId) {
      alert("انتخاب پروژه برای این پیش‌فاکتور الزامی است.");
      return;
    }

    /*
     * «نحوه پرداخت» per line. A `<select>` whose empty option is a real value,
     * so the browser enforces nothing and the check lives here; the rows are
     * named because the per-row block is folded away under the uniform one.
     * A technical proposal quotes no prices, so it has no payment to arrange.
     */
    if (
      isFieldRequired(settings, "proformas", "paymentTerm") &&
      proformaType !== "TECHNICAL"
    ) {
      const missing = items
        .map((it, i) => (String(it.paymentTerm ?? "").trim() ? null : i + 1))
        .filter((n): n is number => n !== null);
      if (missing.length > 0) {
        alert(
          isEqualDelivery
            ? "«نحوه پرداخت» را انتخاب کنید."
            : `«نحوه پرداخت» برای ردیف ${missing.map((n) => n.toLocaleString("fa-IR")).join("، ")} انتخاب نشده است.`,
        );
        return;
      }
    }

    if (projectId) {
      const selectedProj = projects.find((p) => p.id === projectId);
      if (selectedProj && selectedProj.customerId !== customerId) {
        const confirmProjCustomer = window.confirm(
          `هشدار مغایرت مشتری:\n` +
            `خریدار انتخاب شده در پیش‌فاکتور با مشتری ثبت شده در پروژه (${selectedProj.customerName}) مغایرت دارد.\n` +
            `آیا اطمینان دارید که می‌خواهید پیش‌فاکتور را برای خریدار متفاوتی ثبت کنید؟`,
        );
        if (!confirmProjCustomer) {
          return;
        }
      }
    }

    const selectedCustObj = customers.find((c) => c.id === customerId);
    const isLegal = selectedCustObj?.customerType === "حقوقی";
    const contactObj = isLegal
      ? customers.find((c) => c.id === contactCustomerId)
      : null;
    const finalContactName = contactObj
      ? `${contactObj.firstName || ""} ${contactObj.lastName || ""}`.trim()
      : undefined;
    const customerName = selectedCustObj?.companyName || "مشتری نامشخص";
    const projName = projects.find((p) => p.id === projectId)?.name || "";
    // Reconstruct items with subtotal price and correct item ID structure
    const formattedItems: ProformaItem[] = items.map(({ editorKey, ...item }, i) => ({
      id: `pfi-${Date.now()}-${i}`,
      ...item,
      advisorRowKey: advisorRowKey({ ...item, editorKey }),
      totalPriceRIYAL: item.quantity * item.unitPriceRIYAL,
    }));

    const finalSentMethod = status === "ارسال شده" ? (sentMethodType === "سایر" ? customSentMethod : sentMethodType) : undefined;
    /*
     * Resolved rather than taken: a quotation addressed to a natural person is
     * sent to that person, so the blank answers itself. Computing it here and
     * not only in the form is what makes a save correct even when the buyer's
     * record had not finished loading when the chip would have been drawn.
     */
    const finalSentRecipients =
      status === "ارسال شده"
        ? resolveSentRecipients(selectedCustObj, selectedSentRecipients)
        : undefined;

    if (status === "ارسال شده") {
      if (!finalSentMethod || !finalSentMethod.trim()) {
        alert("لطفاً طریقه ارسال پیش‌فاکتور را مشخص کنید.");
        return;
      }
      const recipientRefusal = sentRecipientsRefusal(selectedCustObj, selectedSentRecipients);
      if (recipientRefusal) {
        alert(recipientRefusal);
        return;
      }
    }

    const proformaCodeError = getCodeError(
      'proforma', proformaNumber, proformas, 'proformaNumber', editingProforma?.id,
    );
    if (proformaCodeError) {
      alert(proformaCodeError);
      return;
    }

    /*
     * No line leaves here without a cost.
     *
     * The server refuses the save too — this is not the guard, it is the one
     * that can say which lines and let the user fix them without losing the
     * form. A technical proforma quotes no prices at all, so it has nothing to
     * cost.
     */
    if (proformaType !== "TECHNICAL" && showCosts) {
      const uncosted = linesMissingCost(formattedItems);
      if (uncosted.length > 0) {
        alert(
          "بهای تمام‌شده برای این ردیف‌ها مشخص نشده است:\n"
          + uncosted.map((l) => `• ${l.name}`).join("\n")
          + "\n\nبرای هر ردیف بهای تمام‌شده را وارد کنید،"
          + " یا اگر این ردیف بهای تمام‌شده‌ای ندارد گزینه «بدون بهای تمام‌شده» را بزنید.",
        );
        return;
      }
    }

    // A deviation with nothing to say what is offered cannot go to a customer.
    const deviationProblem = deviationRefusal(formattedItems);
    if (deviationProblem) {
      alert(deviationProblem);
      return;
    }

    if (editingProforma) {
      updateProforma({
        ...editingProforma,
        proformaNumber: cleanCode(proformaNumber),
        proformaType,
        customerId,
        customerName,
        contactCustomerId: isLegal ? contactCustomerId : undefined,
        contactName: isLegal ? finalContactName : undefined,
        contactPrefix: contactPrefix || undefined,
        projectId: projectId || undefined,
        projectName: projectId ? projName : undefined,
        issueDate,
        expiryDate,
        deliveryDate,
        // Only meaningful once the document is sent; blank lets the server
        // stamp it on the save that first marks it so.
        sentDate: status === "ارسال شده" ? (sentDate || undefined) : undefined,
        status,
        currency,
        historicalExchangeRate: documentExchangeRate,
        items: formattedItems,
        totalAmount: subTotal,
        discountPercent,
        discountAmount,
        taxPercent,
        taxAmount,
        finalAmount,
        notes,
        sentMethod: finalSentMethod,
        sentRecipients: finalSentRecipients,
      });
      setEditingProforma(null);
    } else {
      if (savingAdvisorDraft) return;
      setSavingAdvisorDraft(true);
      void addProforma({
        proformaNumber: cleanCode(proformaNumber),
        proformaType,
        customerId,
        customerName,
        contactCustomerId: isLegal ? contactCustomerId : undefined,
        contactName: isLegal ? finalContactName : undefined,
        contactPrefix: contactPrefix || undefined,
        projectId: projectId || undefined,
        projectName: projectId ? projName : undefined,
        issueDate,
        expiryDate,
        deliveryDate,
        // Only meaningful once the document is sent; blank lets the server
        // stamp it on the save that first marks it so.
        sentDate: status === "ارسال شده" ? (sentDate || undefined) : undefined,
        status,
        currency,
        historicalExchangeRate: documentExchangeRate,
        items: formattedItems,
        totalAmount: subTotal,
        discountPercent,
        discountAmount,
        taxPercent,
        taxAmount,
        finalAmount,
        notes,
        sentMethod: finalSentMethod,
        sentRecipients: finalSentRecipients,
      }, { advisorDraftId }).then(created => {
        if (created) setShowCreateModal(false);
      }).finally(() => setSavingAdvisorDraft(false));
      return;
    }
    setShowCreateModal(false);
  };
  // Trigger Status adjustment modal
  const handleOpenStatusChange = (
    pfId: string,
    currentStatus: Proforma["status"],
  ) => {
    const targetPf = proformas.find((p) => p.id === pfId);
    setStatusTargetId(pfId);
    setNewStatusSelected(currentStatus);
    setLossReason("");

    // Initialize sending details if they exist in targetPf
    if (targetPf && targetPf.status === "ارسال شده") {
      if (targetPf.sentMethod) {
        const commonMethods = settings?.dropdownItems?.proformaSentMethods || ["ایمیل", "واتس‌اپ", "تلگرام", "پست", "حضوری", "سایر"];
        if (commonMethods.includes(targetPf.sentMethod)) {
          setSentMethodType(targetPf.sentMethod);
          setCustomSentMethod("");
        } else {
          setSentMethodType("سایر");
          setCustomSentMethod(targetPf.sentMethod);
        }
      } else {
        setSentMethodType((settings?.dropdownItems?.proformaSentMethods || [])[0] || "ایمیل");
        setCustomSentMethod("");
      }
      setSelectedSentRecipients(targetPf.sentRecipients || []);
    } else {
      setSentMethodType((settings?.dropdownItems?.proformaSentMethods || [])[0] || "ایمیل");
      setCustomSentMethod("");
      setSelectedSentRecipients([]);
    }
    recipientPicker.setTerm("");
    setShowStatusModal(true);
  };
  const handleSaveStatusChange = (e: React.FormEvent) => {
    e.preventDefault();

    const finalSentMethod = sentMethodType === "سایر" ? customSentMethod : sentMethodType;

    if (newStatusSelected === "ارسال شده") {
      if (!finalSentMethod || !finalSentMethod.trim()) {
        alert("لطفاً طریقه ارسال پیش‌فاکتور را مشخص کنید.");
        return;
      }
      const recipientRefusal = sentRecipientsRefusal(recipientBuyer, selectedSentRecipients);
      if (recipientRefusal) {
        alert(recipientRefusal);
        return;
      }
    }

    updateProformaStatus(
      statusTargetId,
      newStatusSelected,
      newStatusSelected === "باخته" ? lossReason : undefined,
      newStatusSelected === "ارسال شده" ? finalSentMethod : undefined,
      // Resolved through the same rule the form's own save uses, so marking a
      // document sent from the grid and from the form record one answer.
      newStatusSelected === "ارسال شده"
        ? resolveSentRecipients(recipientBuyer, selectedSentRecipients)
        : undefined,
    );
    setShowStatusModal(false);
  };
  // Open Preview layout
  /**
   * Opens the print preview on the whole record.
   *
   * The grid hands this a row, and a row carries each line's name, quantity and
   * status but no price, no discount, no notes and no contact — so the preview
   * and the downloaded file were a document with zeros in every money column.
   * The full record is fetched first; the preview opens when it arrives.
   */
  const handleOpenPrint = async (pf: Proforma) => {
    let full = pf;
    if (isPartial(pf)) {
      try {
        full = detailToProforma(await proformasApi.get(pf.id));
      } catch (err) {
        reportError(err, 'بارگذاری پیش‌فاکتور برای چاپ با خطا مواجه شد.');
        return;
      }
    }
    setSelectedProforma(full);
    setOverrideShowBrand(!!settings.showProductBrandInDocuments);
    setOverrideShowOriginFlags(full.showOriginFlags === true);
    setShowPrintView(true);
  };
  /**
   * Copies a proforma into a new draft.
   *
   * The grid hands this a row, and a row carries each line's name, quantity and
   * status and nothing else — no price, no cost, no product id, no technical
   * specification. So the copy came out with empty lines, and the first thing
   * to notice was the cost check refusing the save: «بهای تمام‌شده برای این
   * ردیف‌ها مشخص نشده است», about lines whose cost had been filled in perfectly
   * well on the document being copied.
   *
   * `assertComplete` could not catch this one. It fires on a record spread into
   * a write payload, and this builds a fresh object literal, so the `__partial`
   * marker never reached it. The full record is fetched first, exactly as
   * `handleOpenPrint` above does.
   */
  /**
   * Copying, which is two different things wearing one button.
   *
   * «نسخه جدید همین پیش‌فاکتور» is a revision: it records `previousVersionId`,
   * and once it is saved the screen asks what should become of the document it
   * replaced. «پیش‌فاکتور مستقل» is the old behaviour — a fresh quotation that
   * happens to start from the same lines, with no relation to anything.
   *
   * The distinction cannot be inferred later, which is why it is asked now: a
   * project routinely carries several open quotations (the temperature
   * instruments, the pressure instruments, the flow meters) and none of them
   * supersedes the others.
   */
  const handleCopyProforma = async (pf: Proforma, mode: CopyMode = 'INDEPENDENT') => {
    let full = pf;
    if (isPartial(pf)) {
      try {
        full = detailToProforma(await proformasApi.get(pf.id));
      } catch (err) {
        reportError(err, 'بارگذاری پیش‌فاکتور برای کپی با خطا مواجه شد.');
        return;
      }
    }

    const copiedItems: ProformaItem[] = full.items.map(({ advisorRowKey: _advisorRowKey, ...item }, i) => ({
      ...item,
      id: `pfi-${Date.now()}-${i}`,
      status: "جاری",
      lossReason: undefined,
    }));
    const previousStillOpen = !isTerminalOutcome(full.outcomeStatus ?? full.status);
    const willAskVersion = mode === 'NEW_VERSION' && previousStillOpen;
    const created = await addProforma({
      // A revision names what it revises; an independent copy names nothing.
      ...(mode === 'NEW_VERSION' ? { previousVersionId: full.id } : {}),
      proformaType: full.proformaType || "FINANCIAL",
      customerId: full.customerId,
      customerName: full.customerName,
      contactCustomerId: full.contactCustomerId,
      contactName: full.contactName,
      contactPrefix: full.contactPrefix,
      projectId: full.projectId,
      projectName: full.projectName,
      /*
        A copy is a new document issued today, and the validity window it was
        given travels with it — see `copiedProformaDates`. Both stay editable,
        so somebody re-issuing under the original date puts it back.
      */
      ...copiedProformaDates(full, getTodayShamsi()),
      deliveryDate: full.deliveryDate,
      status: "پیش‌نویس",
      currency: full.currency || "ریال",
      items: copiedItems,
      totalAmount: full.totalAmount,
      discountPercent: full.discountPercent,
      discountAmount: full.discountAmount,
      taxPercent: full.taxPercent,
      taxAmount: full.taxAmount,
      finalAmount: full.finalAmount,
      // Both come only with the detail record, and both belong to the
      // prices being copied: a document re-priced at today's rate against
      // yesterday's figures is not a copy of anything.
      extraCosts: full.extraCosts,
      historicalExchangeRate: full.historicalExchangeRate,
      notes: full.notes,
      customValues: full.customValues ? { ...full.customValues } : undefined,
    }, { askReopen: !willAskVersion });

    /*
     * The revision is saved; now the question the person actually has.
     *
     * Asked here rather than assumed, and only when the previous document is
     * still commercially open — a version that was already won, lost or
     * cancelled has an outcome nobody should be invited to overwrite. «باخته»
     * is deliberately not one of the answers: issuing a revision is not losing
     * a sale.
     */
    if (created && willAskVersion) {
      setVersionQuestion({
        newId: created.id,
        newNumber: created.proformaNumber,
        previousNumber: full.proformaNumber,
        projectId: created.projectId ?? full.projectId,
      });
    }
  };

  /** Answers «لغو نسخه قبلی»; «بدون تغییر» just closes the question. */
  const handleCancelPreviousVersion = async () => {
    if (!versionQuestion) return;
    try {
      await proformasApi.cancelPreviousVersion(versionQuestion.newId);
      list.refresh();
    } catch (err) {
      reportError(err, 'لغو نسخه قبلی با خطا مواجه شد.');
    } finally {
      closeVersionQuestion();
    }
  };
  // Filter proformas
  const filteredProformas = proformas.filter((p) => {
    const matchesSearch =
      (p.proformaNumber || '').toLowerCase().includes(search.toLowerCase()) ||
      (p.customerName || '').toLowerCase().includes(search.toLowerCase()) ||
      (p.projectName &&
        p.projectName.toLowerCase().includes(search.toLowerCase()));
    /*
     * The status filter is the server's, and only the server's.
     *
     * It used to run here as well, over the page the server had already
     * filtered — which meant the same rule applied twice, once to one page.
     * The server now understands the derived outcomes (`outcomeWhere`), so this
     * would only ever remove rows from a correct answer.
     */
    return matchesSearch;
  });
  const getProjectDetails = (projId: string) => {
    return projects.find((p) => p.id === projId);
  };
  const getProjectStatusColor = (st: Project["status"]) => {
    switch (st) {
      case "جدید":
        return "bg-blue-50 text-blue-700 border-blue-200";
      case "در حال مذاکره":
        return "bg-amber-50 text-amber-700 border-amber-200";
      case "ارائه پیش‌فاکتور":
        return "bg-indigo-50 text-indigo-700 border-indigo-200";
      // A technical offer is presented and priced by nothing — its own colour,
      // because reusing the quotation's would say a price had gone out.
      case "ارائه پیش‌فاکتور فنی":
        return "bg-violet-50 text-violet-700 border-violet-200";
      // Accepted technically and not yet won — teal, between the offer's
      // violet and the win's emerald, so it reads as neither.
      case "تأیید پیشنهاد فنی":
        return "bg-teal-50 text-teal-700 border-teal-200";
      case "برنده (موفق)":
        return "bg-emerald-50 text-emerald-700 border-emerald-200";
      case "باخته":
        return "bg-rose-50 text-rose-700 border-rose-200";
      case "لغو شده":
        return "bg-slate-100 text-slate-700 border-slate-200";
      case "نیمه برنده":
        return "bg-teal-50 text-teal-700 border-teal-200";
      default:
        return "bg-slate-100 text-slate-700 border-slate-200";
    }
  };
  /*
   * Money, in Latin digits, everywhere.
   *
   * These read `toLocaleString("fa-IR")` while the form beside them used a
   * plain `toLocaleString()`, so one proforma showed «۱۲٬۵۰۰٬۰۰۰» on the
   * summary and 12,500,000 on the line above it. Amounts get copied into bank
   * portals and spreadsheets; Persian digits survive neither.
   */
  const formatToman = (num: number) => `${formatMoney(num / 10)} تومان`;
  const formatRialEquivalent = (amount: number, basis: number, market = 0, withToman = false) => {
    const rate = basis || market;
    if (!rate) return "نرخ تسعیر مبنا ثبت نشده است.";
    const rial = Math.round(amount * rate);
    return `${basis ? "تسعیر مبنا" : "برآورد با نرخ روز"} ${formatMoney(rial)} ریال`
      + (withToman ? ` (${formatMoney(Math.round(rial / 10))} تومان)` : "");
  };
  const formatCurrency = (num: number, cur?: Proforma["currency"]) =>
    `${formatMoney(num)} ${cur || "ریال"}`;
  const renderListAmount = (pf: Proforma) => {
    if (pf.proformaType === "TECHNICAL") {
      return <span className="font-sans text-xs font-medium text-slate-500">بدون مبلغ</span>;
    }
    const beforeTax = roundCurrency(pf.finalAmount - pf.taxAmount);
    return (
      <>
        <div>{formatCurrency(beforeTax, pf.currency)}</div>
        <span className="text-[9px] text-slate-400 font-normal block mt-0.5">
          {!pf.currency || pf.currency === "ریال" ? formatToman(beforeTax) : formatRialEquivalent(
            beforeTax, positiveRate(pf.historicalExchangeRate), marketRateFor(pf.currency),
          )}
        </span>
      </>
    );
  };
  const activeTemplate = settings?.proformaTemplates?.[0] || {
    name: "قالب پیش‌فرض رسمی",
    companyName: "ابزار تامین ارشیا (سهامی خاص)",
    registrationNumber: "۱۰۴۸۲۷",
    nationalCode: "۱۰۲۶۰۴۸۲۷۳۱",
    economicCode: "۴۱۱۴۸۳۹۲۷۴۸۲",
    phone: "02188899000",
    email: "sales@abzartamin.com",
    website: "www.abzartamin.com",
    address: "تهران، خیابان ولیعصر، برج سپهر، طبقه ۸، واحد ۸۰۴",
    titleColor: "#0ea5e9",
    headerText:
      "مفتخریم پیشنهاد قیمت تجهیزات ابزار دقیق مورد نیاز آن مجموعه محترم را به شرح زیر تقدیم داریم.",
    termsAndConditions:
      "۱. مدت اعتبار این پیشنهاد ۱۰ روز کاری از تاریخ صدور می‌باشد.\n۲. زمان تحویل کالاهای موجود در انبار، ۲ روز کاری و کالاهای سفارشی ۶ هفته پس از دریافت پیش‌پرداخت می‌باشد.\n۳. گارانتی کلیه تجهیزات به مدت ۱۲ ماه شمسی و خدمات پس از فروش به مدت ۵ سال ارائه می‌گردد.",
    footerText:
      "از حسن توجه و اعتماد شما به شرکت ابزار تامین ارشیا صمیمانه سپاسگزاریم.",
    signatureLabel1: "کارشناس فروش - محمد توکل مقدم",
    signatureLabel2: "مدیرعامل - علیرضا ارشیا",
    showLogo: true,
    showTerms: true,
    showSignatures: true,
    showTotals: true,
  };
  /**
   * The proforma as a standalone HTML document, with its assets inlined.
   *
   * Split out from the export so the on-screen preview can show *this* rather
   * than a second, hand-written rendering of the same document — see
   * DocumentPreview. Everything below builds the file that gets printed.
   */
  const buildProformaDocument = async (pf: Proforma): Promise<string | null> => {
    const template = activeTemplate;
    if (!template) return null;
    /*
     * The buyer and the contact are read from the server when this screen
     * does not happen to hold them. `customers` is the picker's current
     * matches, and a document is printed long after anybody searched for its
     * contact — so the record was usually missing, and the renderer fell back
     * to splitting the stored display name, taking «everything after the first
     * word» as the family name. A contact whose first name is blank and whose
     * family name is «حق شناس» is stored as exactly «حق شناس», and printed as
     * «شناس». The record's own `lastName` is the answer; guessing it out of a
     * joined string is not.
     */
    /*
     * They come from the **proforma's** own detail read, not the customers
     * module: a picker row can be a projection with no `lastName` at all (the
     * page's buyers are exactly that), and `GET /api/customers/:id` needs the
     * `customers` permission, which an account that may print quotations need
     * not hold. Either way the renderer fell back to splitting the display
     * name. The structured fields are laid over whatever this screen holds.
     */
    const detail = pf.id ? await proformasApi.get(pf.id).catch(() => null) : null;
    const recordFor = (
      id: string | null | undefined,
      projected: Partial<Customer> | null | undefined,
    ): Customer | undefined => {
      if (!id) return undefined;
      const loaded = customers.find((c) => c.id === id);
      if (!loaded && !projected) return undefined;
      return { ...(loaded ?? {}), ...(projected ?? {}), id } as Customer;
    };
    const customerObj = recordFor(pf.customerId, detail?.customer ? {
      customerType: detail.customer.customerType as Customer["customerType"],
      lastName: detail.customer.lastName ?? undefined,
      gender: (detail.customer.gender ?? undefined) as Customer["gender"],
    } : null);
    const contactRecord = recordFor(pf.contactCustomerId, detail?.contact
      ? { lastName: detail.contact.lastName ?? undefined } : null);
    const creatorUser = pf.creatorId
      ? users.find((u) => u.id === pf.creatorId)
      : currentUser;

    const htmlContent = renderProformaDocument({
      proforma: { ...pf, showOriginFlags: overrideShowOriginFlags },
      template,
      customer: customerObj,
      contactRecord,
      creator: creatorUser,
      products,
      showBrand: overrideShowBrand,
    });
    // Same as the packing list: the logo, seal, signature and product photos
    // are `/uploads/…` paths that resolve to nothing outside the application.
    return inlineDocumentAssets(htmlContent);
  };

  /*
   * Straight to the print dialog, where "Save as PDF" lives.
   *
   * This used to download the page as an `.html` file, which the user then had
   * to find, open and print — four steps for one PDF, and a file left in
   * Downloads that nobody wanted. The same document is printed directly
   * instead, by the browser's own engine, so the text in the resulting PDF is
   * real text rather than a picture of text.
   */
  const exportProformaPdf = async (pf: Proforma) => {
    const standalone = await buildProformaDocument(pf);
    if (!standalone) return;
    // The saved file is named after the document, not after the application —
    // «ATA-05-26-C1.pdf», which is what it is filed under everywhere else.
    await printHtmlDocument(standalone, pf.proformaNumber);
  };
  // Grouping proformas by project
  const proformasByProject = filteredProformas.reduce(
    (acc, pf) => {
      const pId = pf.projectId || "no-project";
      if (!acc[pId]) {
        acc[pId] = [];
      }
      acc[pId].push(pf);
      return acc;
    },
    {} as Record<string, Proforma[]>,
  );
  // Sorting within each project group: latest version of proforma on top
  Object.keys(proformasByProject).forEach((pId) => {
    proformasByProject[pId].sort((a, b) => {
      const dateCompare = b.issueDate.localeCompare(a.issueDate);
      if (dateCompare !== 0) return dateCompare;
      return b.proformaNumber.localeCompare(a.proformaNumber);
    });
  });
  // Project IDs ordered: real projects first (by code/name), then 'no-project'
  const projectIdsOrdered = Object.keys(proformasByProject).sort((a, b) => {
    if (a === "no-project") return 1;
    if (b === "no-project") return -1;
    // Sort real projects based on code descending or name
    const projA = projects.find((p) => p.id === a);
    const projB = projects.find((p) => p.id === b);
    if (!projA) return 1;
    if (!projB) return -1;
    return projB.code.localeCompare(projA.code);
  });
  // The API already orders the full result before paging. In date view,
  // render its rows directly so projects never break the chronology.
  const documentGroups = groupByProject
    ? projectIdsOrdered.map((projectId) => ({ projectId, rows: proformasByProject[projectId] }))
    : [{ projectId: null, rows: filteredProformas }];
  return (
    <div className="space-y-6 animate-fade-in">
      <NextActionPrompt next={noteNextAction} kinds={settings.dropdownItems?.nextActionKinds} categories={settings.activityCategories} />
      {/* Print View Overlay */}
      {showPrintView && selectedProforma && activeTemplate && (
        <div className="fixed inset-0 bg-slate-900/80 backdrop-blur-xs overflow-y-auto p-4 md:p-8 z-50 flex justify-center">
          <div className="bg-white text-slate-900 w-full max-w-4xl rounded-2xl shadow-2xl p-6 md:p-10 flex flex-col justify-between h-fit min-h-screen text-right animate-scale-in">
            {/* Action Bar (Print / Close) */}
            <div className="flex flex-col sm:flex-row justify-between items-stretch sm:items-center gap-3 pb-6 mb-6 border-b border-slate-200 print:hidden">
              <div className="flex flex-wrap items-center gap-3">
                <button
                  onClick={() => { void exportProformaPdf(selectedProforma); }}
                  className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-sm font-semibold transition flex items-center gap-2 shadow-lg shadow-emerald-600/10"
                  title="سند در پنجره چاپ باز می‌شود؛ مقصد را روی «ذخیره به صورت PDF» بگذارید"
                >
                  <FileSpreadsheet size={16} />
                  خروجی PDF
                </button>

                {/* Instant Brand display toggle */}
                <label className="flex items-center gap-2 text-xs text-slate-600 bg-slate-50 px-3 py-2 rounded-xl border border-slate-150 cursor-pointer select-none hover:bg-slate-100 transition">
                  <input
                    type="checkbox"
                    checked={overrideShowBrand}
                    onChange={(e) => setOverrideShowBrand(e.target.checked)}
                    className="w-3.5 h-3.5 text-indigo-600 border-slate-300 rounded focus:ring-indigo-500 cursor-pointer"
                  />
                  <span>نمایش برند کالا در این پیش‌فاکتور</span>
                </label>
                <label className="flex items-center gap-2 text-xs text-slate-600 bg-slate-50 px-3 py-2 rounded-xl border border-slate-150 cursor-pointer select-none hover:bg-slate-100 transition">
                  <input
                    type="checkbox"
                    checked={overrideShowOriginFlags}
                    onChange={(e) => setOverrideShowOriginFlags(e.target.checked)}
                    className="w-3.5 h-3.5 text-indigo-600 border-slate-300 rounded focus:ring-indigo-500 cursor-pointer"
                  />
                  <span>نمایش پرچم کشور سازنده در خروجی</span>
                </label>
              </div>
              <button
                onClick={() => {
                  setShowPrintView(false);
                  onClearInitialPrintDocId?.();
                }}
                className="px-4 py-2 border border-slate-200 hover:bg-slate-100 rounded-xl text-sm font-semibold text-slate-600 transition"
              >
                بستن پیش‌نمایش
              </button>
            </div>
            {/* The document itself — the same HTML the PDF is made of. */}
            <DocumentPreview html={previewHtml} />


            {/* Proforma Global Module Notes & Agreements (Hidden on Print) */}
            <div className="print:hidden mt-8 text-right border-t border-slate-200 pt-8">
              <ModuleNotesSection
                notes={proformaNotes.notes}
                title="توافقات خاص و کامنت‌های این پیش‌فاکتور"
                placeholder="یادداشت یا کامنت جدید درباره شرایط پرداخت، تخفیفات، یا توافقات خاص مشتری بنویسید..."
                onAddNote={async (text, files) => {
                  const ok = await proformaNotes.addNote(text, files);
                  if (ok) setNoteFollowUpFor(selectedProforma.id);
                }}
                onDeleteNote={proformaNotes.deleteNote}
                onEditNote={proformaNotes.updateNote}
              />
              {noteFollowUpFor === selectedProforma.id && (
                <NoteFollowUpBar
                  projectId={selectedProforma.projectId || null}
                  canEditProject={hasModulePermission(currentUser, 'projects')}
                  onClose={() => setNoteFollowUpFor(null)}
                  onTask={() => {
                    void noteNextAction.ask(true, selectedProforma, (p) => ({
                      relatedToType: 'پیش‌فاکتور',
                      relatedToId: p.id,
                      relatedToName: p.proformaNumber || '',
                      assignedTo: currentUser?.fullName,
                      projectId: p.projectId || null,
                      module: 'proformas',
                    }));
                  }}
                />
              )}
            </div>
          </div>
        </div>
      )}
      {/* Main View Page */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 bg-white p-6 rounded-2xl shadow-sm border border-slate-100">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">
            پیش‌فاکتورها و مدارک تجاری
          </h1>
          <p className="text-slate-500 text-sm mt-1">
            صدور و مدیریت اسناد پیشنهاد قیمت، تعیین درصد تخفیف، احتساب مالیات
            ارزش افزوده و رهگیری بازرگانی
          </p>
        </div>
        <div className="flex items-center gap-2">
          {/*
            Two ways to read the same documents.

            «اسناد» is the register — every quotation, by project. «پیگیری فروش»
            is the sales desk's working list: the ones that have gone out and
            still need chasing, ordered by what needs attention first. It is a
            tab here rather than a module of its own because it is the same
            records, asked a different question.
          */}
          <div className="flex rounded-xl border border-slate-200 overflow-hidden">
            <button
              type="button"
              onClick={() => setMainTab('documents')}
              id="proformas-tab-documents"
              className={`px-4 py-2 text-xs font-bold transition ${
                mainTab === 'documents' ? 'bg-slate-800 text-white' : 'bg-white text-slate-600 hover:bg-slate-50'
              }`}
            >
              اسناد
            </button>
            <button
              type="button"
              onClick={() => setMainTab('follow-up')}
              id="proformas-tab-follow-up"
              className={`px-4 py-2 text-xs font-bold transition ${
                mainTab === 'follow-up' ? 'bg-slate-800 text-white' : 'bg-white text-slate-600 hover:bg-slate-50'
              }`}
            >
              پیگیری فروش
            </button>
            <button
              type="button"
              onClick={() => setMainTab('competitors')}
              id="proformas-tab-competitors"
              className={`px-4 py-2 text-xs font-bold transition ${
                mainTab === 'competitors' ? 'bg-slate-800 text-white' : 'bg-white text-slate-600 hover:bg-slate-50'
              }`}
            >
              رقبا
            </button>
          </div>
          <button
            onClick={handleOpenCreate}
            className="px-4 py-2 bg-sky-500 hover:bg-sky-600 text-white rounded-xl text-sm font-medium transition shadow-lg shadow-sky-500/15 flex items-center gap-2"
          >
            <Plus size={16} />
            صدور پیش‌فاکتور جدید
          </button>
        </div>
      </div>

      {/* The follow-up queue reads its own endpoint and is held off until it is
          opened — a list hook fetches on mount. */}
      {mainTab === 'follow-up' && (
        <SalesFollowUpTab active settings={settings} categoryCompletion={categoryCompletion} />
      )}

      {/* Fetches nothing until it is opened, like the queue above it. */}
      {mainTab === 'competitors' && (
        <CompetitorsTab
          active
          canEditCatalogue={hasModulePermission(currentUser, 'settings')}
        />
      )}

      {mainTab === 'documents' && (
      <>
      {/* Search and Filters row */}
      <div className="bg-white p-4 rounded-xl shadow-sm border border-slate-100 flex flex-col md:flex-row gap-4 items-center">
        <div className="relative w-full md:flex-1">
          <Search
            className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400"
            size={18}
          />
          <input
            type="text"
            placeholder="جستجو در شماره پیش‌فاکتور، نام کارفرما یا پروژه..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full pr-10 pl-4 py-2 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-sky-500/20 focus:border-sky-500 transition text-right"
          />
        </div>
        <div className="relative w-full md:w-64 flex items-center gap-2">
          <Filter size={16} className="text-slate-400 flex-shrink-0" />
          <select
            value={selectedStatus}
            onChange={(e) => setSelectedStatus(e.target.value)}
            className="w-full border border-slate-200 rounded-lg text-sm py-2 px-3 focus:outline-none focus:ring-2 focus:ring-sky-500/20 focus:border-sky-500 transition appearance-none text-right bg-white"
          >
            <option value="all">همه وضعیت‌ها</option>
            <option value="پیش‌نویس">پیش‌نویس</option>
            <option value="ارسال شده">ارسال شده (مذاکره)</option>
            <option value="تأیید شده (برنده)">تأیید شده (برنده نهایی)</option>
            <option value="نیمه برنده">نیمه برنده</option>
            <option value="لغو شده">لغو شده</option>
            <option value="باخته">باخته (عدم موافقت)</option>
          </select>
        </div>
        <select
          aria-label="ترتیب پیش‌فاکتورها"
          value={groupByProject ? "project" : list.order}
          onChange={(e) => {
            const order = e.target.value;
            setGroupByProject(order === "project");
            list.setSortOrder("issueDate", order === "asc" ? "asc" : "desc");
          }}
          className="w-full md:w-auto border border-slate-200 rounded-lg text-sm py-2 px-3 focus:outline-none focus:ring-2 focus:ring-sky-500/20 focus:border-sky-500 bg-white"
        >
          <option value="project">گروه‌بندی بر اساس پروژه</option>
          <option value="desc">تاریخ صدور: جدیدترین اول</option>
          <option value="asc">تاریخ صدور: قدیمی‌ترین اول</option>
        </select>
      </div>
      {/*
        Open and close everything at once.

        The groups start closed, so the screen opens on the list of jobs rather
        than on every proforma of every job — and somebody who does want the
        whole page should not have to click sixteen headers to get it.
      */}
      {groupByProject && projectIdsOrdered.length > 0 && (
        <div className="flex items-center gap-2 -mb-1">
          <button
            type="button"
            onClick={() => setAllProjectsExpanded(true)}
            className="px-2.5 py-1 text-[11px] font-bold text-slate-600 border border-slate-200 rounded-lg bg-white hover:bg-slate-50 transition"
          >
            باز کردن همه
          </button>
          <button
            type="button"
            onClick={() => setAllProjectsExpanded(false)}
            className="px-2.5 py-1 text-[11px] font-bold text-slate-600 border border-slate-200 rounded-lg bg-white hover:bg-slate-50 transition"
          >
            بستن همه
          </button>
        </div>
      )}

      <div className="space-y-4" aria-busy={list.loading}>
        {documentGroups.map(({ projectId: pId, rows: pfs }) => {
          if (pfs.length === 0) return null;
          const isNoProject = pId === "no-project";
          const project = pId && !isNoProject ? getProjectDetails(pId) : null;
          const isDateList = pId === null;
          const isExpanded = isDateList || isProjectExpanded(pId);
          return (
            <div
              key={pId ?? "issue-date-list"}
              className="bg-white rounded-2xl border border-slate-150 shadow-sm overflow-hidden transition-all duration-200"
            >
              {pId !== null && <div
                onClick={() => toggleProjectExpand(pId)}
                className={`p-4 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 cursor-pointer select-none transition ${
                  isExpanded
                    ? "bg-sky-50/40 border-b border-slate-100"
                    : "hover:bg-slate-50"
                }`}
              >
                <div className="flex items-center gap-3 text-right">
                  <div
                    className={`p-2 rounded-xl ${isNoProject ? "bg-slate-100 text-slate-600" : "bg-sky-100 text-sky-600"}`}
                  >
                    {isNoProject ? (
                      <Package size={18} />
                    ) : (
                      <Building size={18} />
                    )}
                  </div>
                  <div>
                    {/*
                      The code is the link: one gesture from a quotation to the
                      job it belongs to, which used to mean remembering the code
                      and typing it into another module's search box.
                    */}
                    <h3 className="font-bold text-sm text-slate-900 flex items-center gap-1.5 flex-wrap">
                      {isNoProject
                        ? "پیش‌فاکتورهای عمومی و خرید مستقیم (بدون پروژه)"
                        : (
                          <>
                            <span>پروژه: {project?.name || "نامشخص"}</span>
                            <ProjectCodeLink
                              code={project?.code}
                              onOpen={onOpenProject}
                              className="font-mono text-xs text-sky-700"
                            />
                          </>
                        )}
                    </h3>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      {isNoProject
                        ? "اقلام تامین مستقیم یا مصارف عمومی انبار"
                        : `کارفرما: ${project?.customerName || "نامشخص"}`}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-3 mr-auto sm:mr-0">
                  <span className="text-xs text-slate-600 bg-white border border-slate-200 px-2.5 py-1 rounded-full font-bold">
                    {pfs.length} نسخه پیش‌فاکتور
                  </span>
                  {!isNoProject && project && (
                    <>
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold border ${getProjectStatusColor(project.status)}`}
                      >
                        وضعیت پروژه: {project.status}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setCancelProjectId(project.id);
                          setCancelProjectName(project.name);
                          setCancelConfirmOpen(true);
                        }}
                        className="px-2.5 py-1 bg-amber-50 hover:bg-amber-100 text-amber-600 border border-amber-200 hover:border-amber-300 rounded-lg text-[10px] font-bold transition flex items-center gap-1 cursor-pointer"
                        title="لغو تمام نسخه‌های پیش‌فاکتور این پروژه"
                      >
                        <Ban size={10} />
                        لغو تمام نسخه‌ها
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleOpenBulkModal(project.id, project.name);
                        }}
                        className="px-2.5 py-1 bg-red-50 hover:bg-red-100 text-red-600 border border-red-200 hover:border-red-300 rounded-lg text-[10px] font-bold transition flex items-center gap-1 cursor-pointer"
                        title="ثبت باخت کلی تمام نسخه‌های پیش‌فاکتور این پروژه"
                      >
                        <XCircle size={10} />
                        ثبت باخت تمام نسخه‌ها
                      </button>
                    </>
                  )}
                  {/* Chevron Icon */}
                  <span
                    className="text-slate-400 transition-transform duration-200"
                    style={{
                      transform: isExpanded ? "rotate(180deg)" : "rotate(0deg)",
                    }}
                  >
                    ▼
                  </span>
                </div>
              </div>}
              {isExpanded && (
                <div className="overflow-x-auto">
                  <table className={`w-full text-right border-collapse ${isDateList
                    ? "table-fixed min-w-[880px] [overflow-wrap:anywhere] [&_th]:px-3 [&_td]:px-3"
                    : ""}`}>
                    {isDateList && (
                      // The date list mixes projects. Keep long values on their
                      // own line and reserve room for dates and row actions.
                      <colgroup>
                        <col className="w-[140px]" />
                        <col className="w-[120px]" />
                        <col />
                        <col className="w-[118px]" />
                        <col className="w-[110px]" />
                        <col className="w-[90px]" />
                        <col className="w-[148px]" />
                      </colgroup>
                    )}
                    <thead>
                      <tr className="bg-slate-50/80 border-b border-slate-100 text-slate-500 text-xs font-bold">
                        {/* The document number is the column people scan the
                            grid by and it was the narrowest one, so a number
                            like ATA-05-26-C1 wrapped or was cut; the goods
                            column had 300px it did not need. */}
                        <th className={isDateList ? "p-4" : "p-4 w-44"}>شماره نسخه/سند</th>
                        <th className={isDateList ? "p-4" : "p-4 w-44"} aria-sort={groupByProject || list.order === "desc" ? "descending" : "ascending"}>تاریخ صدور / انقضا</th>
                        <th className={isDateList ? "p-4" : "p-4 min-w-[200px]"}>مشتری/اقلام</th>
                        <th className={`p-4 text-left ${isDateList ? "" : "w-52"}`}>مبلغ کل قبل از مالیات</th>
                        <th className={`p-4 text-center ${isDateList ? "" : "w-36"}`}>وضعیت ارسال</th>
                        <th className={`p-4 text-center ${isDateList ? "" : "w-32"}`}>
                          وضعیت پیش‌فاکتور
                        </th>
                        <th className={`p-4 text-center ${isDateList ? "" : "w-60"}`}>عملیات مدیریت</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-slate-700 text-xs">
                      {pfs.map((pf) => (
                        <tr
                          key={pf.id}
                          className="hover:bg-slate-50/50 transition"
                        >
                          {/* Number */}
                          <td className="p-4">
                            <span
                              className={`font-mono font-extrabold text-slate-900 text-sm block ${isDateList ? "truncate" : "whitespace-nowrap"}`}
                              title={isDateList ? pf.proformaNumber : undefined}
                            >
                              {pf.proformaNumber}
                            </span>
                            {/*
                              Both ends of the revision chain, when there is one.

                              Only an explicit relation draws these. Two
                              quotations under one project are not versions of
                              each other, however alike they look, so nothing
                              here groups by project.
                            */}
                            {pf.previousVersionNumber && (
                              <button
                                type="button"
                                onClick={() => setSearch(pf.previousVersionNumber!)}
                                className="mt-1 block text-[10px] font-bold text-indigo-600 hover:underline"
                                title="نمایش نسخه قبلی"
                              >
                                نسخه جدید از {pf.previousVersionNumber}
                              </button>
                            )}
                            {pf.nextVersionNumber && (
                              <button
                                type="button"
                                onClick={() => setSearch(pf.nextVersionNumber!)}
                                className="mt-1 block text-[10px] font-bold text-amber-600 hover:underline"
                                title="نمایش نسخه بعدی"
                              >
                                نسخه بعدی: {pf.nextVersionNumber}
                              </button>
                            )}
                          </td>
                          {/* Dates */}
                          <td className="p-4 font-mono text-[11px] text-slate-600 space-y-1">
                            <div className="flex items-center gap-1.5">
                              <span className="text-slate-400 text-[10px]">
                                صدور:
                              </span>
                              <span className="font-bold">{pf.issueDate}</span>
                            </div>
                            <div className="flex items-center gap-1.5 text-rose-600">
                              <span className="text-rose-400 text-[10px]">
                                اعتبار:
                              </span>
                              <span className="font-extrabold">
                                {pf.expiryDate}
                              </span>
                            </div>
                          </td>
                          {/* Items description column */}
                          <td className="p-4">
                            <div className="space-y-1">
                              <div className="font-semibold text-slate-800 line-clamp-1">
                                {pf.customerName}
                              </div>
                              {!groupByProject && pf.projectId && (
                                <div className="flex items-center flex-wrap gap-1 text-[10px] text-slate-500">
                                  <ProjectCodeLink
                                    code={getProjectDetails(pf.projectId)?.code}
                                    onOpen={onOpenProject}
                                    className="font-mono text-sky-700"
                                  />
                                  <span>{pf.projectName}</span>
                                </div>
                              )}
                              <div className="text-[10px] text-slate-500 line-clamp-2 leading-relaxed">
                                {pf.items && pf.items.length > 0
                                  ? pf.items
                                      .map(
                                        (item) =>
                                          `${item.productName} (${item.quantity} ${item.status === "برنده" ? "✅" : item.status === "بازنده" ? "❌" : ""})`,
                                      )
                                      .join("، ")
                                  : "فاقد کالا"}
                              </div>
                            </div>
                          </td>
                          {/* Amount */}
                          <td className="p-4 text-left font-mono font-bold text-slate-950 text-sm">
                            {renderListAmount(pf)}
                          </td>
                          {/* Status Badge */}
                          <td className="p-4 text-center">
                            <div className="flex flex-col items-center gap-1">
                              {pf.status === "پیش‌نویس" ? (
                                <span className="px-2.5 py-1 rounded-full font-bold text-[10px] border bg-slate-100 text-slate-700 border-slate-200">
                                  پیش‌نویس
                                </span>
                              ) : (
                                <div className="space-y-1">
                                  <span className="px-2.5 py-1 rounded-full font-bold text-[10px] border bg-sky-50 text-sky-700 border-sky-200 block">
                                    ارسال شده برای کارفرما
                                  </span>
                                  {/* When it went out, which is not the issue
                                      date: a quotation written on Sunday and
                                      sent on Wednesday is three days younger
                                      than the document says, and this column is
                                      where somebody looks for that. */}
                                  {pf.sentDate && (
                                    <span className="text-[9px] text-slate-500 block font-mono font-bold">
                                      تاریخ ارسال: {pf.sentDate}
                                    </span>
                                  )}
                                  {pf.sentMethod && (
                                    <span className="text-[9px] text-slate-400 block font-medium">
                                      طریق: {pf.sentMethod}
                                    </span>
                                  )}
                                  {pf.sentRecipients && pf.sentRecipients.length > 0 && (
                                    <span className="text-[9px] text-slate-500 block font-medium max-w-[120px] truncate" title={pf.sentRecipients.join("، ")}>
                                      به: {pf.sentRecipients.join("، ")}
                                    </span>
                                  )}
                                </div>
                              )}
                            </div>
                          </td>
                          {/* Computed Status Badge */}
                          <td className="p-4 text-center">
                            <div className="flex flex-col items-center gap-1">
                              {(() => {
                                /*
                                  A technical proposal is its own document with its
                                  own destination — technical approval, not a win —
                                  so it is drawn from its own short list rather than
                                  from an outcome read off lines that describe no
                                  sale. The financial quotation beside it on the
                                  same project keeps the win/loss column below.
                                */
                                if (pf.proformaType === "TECHNICAL") {
                                  const tech = technicalDocumentStatus(pf);
                                  const tone = tech === "تأیید فنی"
                                    ? "bg-teal-50 text-teal-700 border-teal-200"
                                    : tech === "لغو شده"
                                      ? "bg-slate-200 text-slate-700 border-slate-300"
                                      : tech === "پیش‌نویس"
                                        ? "bg-slate-100 text-slate-600 border-slate-200"
                                        : "bg-violet-50 text-violet-700 border-violet-200";
                                  return (
                                    <span
                                      data-technical-status={tech}
                                      title={tech === "تأیید فنی" && pf.technicalApprovedDate
                                        ? `تأیید پیشنهاد فنی: ${pf.technicalApprovedDate}` : undefined}
                                      className={`px-2.5 py-1 rounded-full font-bold text-[10px] border ${tone}`}
                                    >
                                      {tech}
                                    </span>
                                  );
                                }
                                const outcome = getProformaOutcomeStatus(pf);
                                if (outcome === "لغو شده")
                                  return (
                                    <span className="px-2.5 py-1 rounded-full font-bold text-[10px] border bg-slate-200 text-slate-700 border-slate-300 shadow-sm">
                                      لغو شده
                                    </span>
                                  );
                                if (outcome === "تأیید شده (برنده)")
                                  return (
                                    <span className="px-2.5 py-1 rounded-full font-bold text-[10px] border bg-emerald-50 text-emerald-700 border-emerald-200 shadow-sm shadow-emerald-500/10">
                                      برنده
                                    </span>
                                  );
                                if (outcome === "باخته")
                                  return (
                                    <span className="px-2.5 py-1 rounded-full font-bold text-[10px] border bg-red-50 text-red-700 border-red-200 shadow-sm shadow-red-500/10">
                                      بازنده
                                    </span>
                                  );
                                if (outcome === "نیمه برنده")
                                  return (
                                    <span className="px-2.5 py-1 rounded-full font-bold text-[10px] border bg-teal-50 text-teal-700 border-teal-200 shadow-sm shadow-teal-500/10">
                                      نیمه برنده
                                    </span>
                                  );
                                if (outcome === "پیش‌نویس")
                                  return (
                                    <span className="px-2.5 py-1 rounded-full font-bold text-[10px] border bg-slate-100 text-slate-600 border-slate-200">
                                      پیش‌نویس
                                    </span>
                                  );
                                return (
                                  <span className="px-2.5 py-1 rounded-full font-bold text-[10px] border bg-sky-50 text-sky-700 border-sky-200">
                                    جاری
                                  </span>
                                );
                              })()}
                              {pf.lossReason && (
                                <span
                                  className="text-[9px] text-red-500 max-w-xs font-bold bg-red-50 px-1 py-0.5 rounded border border-red-100"
                                  title="علت باخت"
                                >
                                  علت: {pf.lossReason}
                                </span>
                              )}
                            </div>
                          </td>
                          {/* Actions */}
                          <td className="p-4">
                            {(() => {
                              const isAdminUser = currentUser?.role === "admin" || currentUser?.isSystemAdmin;
                              const isLocked = pf.status === "ارسال شده" && !isAdminUser;
                              return (
                                <div className="flex flex-col items-center gap-1.5">
                                  {/* Row 1: Icon buttons */}
                                  <div className="flex items-center justify-center gap-1">
                                    <button
                                      onClick={() => handleOpenPrint(pf)}
                                      className="p-1.5 text-sky-600 hover:bg-sky-50 rounded-md transition"
                                      title="مشاهده و چاپ"
                                    >
                                      <Eye size={15} />
                                    </button>
                                    <button
                                      onClick={() => { if (!isLocked) void handleOpenEdit(pf); }}
                                      disabled={isLocked}
                                      className={`p-1.5 rounded-md transition ${
                                        isLocked
                                          ? "text-slate-300 cursor-not-allowed"
                                          : "text-amber-600 hover:bg-amber-50"
                                      }`}
                                      title={isLocked ? "قفل شده" : "ویرایش"}
                                    >
                                      <Edit size={15} />
                                    </button>
                                    <button
                                      onClick={() => setCopyTarget(pf)}
                                      className="p-1.5 text-emerald-600 hover:bg-emerald-50 rounded-md transition"
                                      title="کپی"
                                    >
                                      <Copy size={15} />
                                    </button>
                                    <button
                                      onClick={() => {
                                        if (isLocked) return;
                                        setProformaToDeleteId(pf.id);
                                        setProformaToDeleteNumber(pf.proformaNumber || "");
                                        setDeleteConfirmOpen(true);
                                      }}
                                      disabled={isLocked}
                                      className={`p-1.5 rounded-md transition ${
                                        isLocked
                                          ? "text-slate-300 cursor-not-allowed"
                                          : "text-slate-400 hover:text-red-600 hover:bg-red-50"
                                      }`}
                                      title={isLocked ? "قفل شده" : "حذف"}
                                    >
                                      <Trash2 size={15} />
                                    </button>
                                  </div>
                                  {/* Row 2: Text action buttons */}
                                  <div className={`flex items-center justify-center gap-1 ${isDateList ? "flex-wrap" : ""}`}>
                                    <button
                                      onClick={() => handleOpenStatusChange(pf.id, pf.status)}
                                      className="px-2 py-1 bg-sky-500 hover:bg-sky-600 text-white rounded-md text-[10px] font-bold transition flex items-center gap-1"
                                      title="تغییر وضعیت کلی"
                                    >
                                      <Settings size={10} />
                                      وضعیت
                                    </button>
                                    <button
                                      onClick={() => { void handleOpenItemsModal(pf); }}
                                      className="px-2 py-1 bg-amber-50 hover:bg-amber-100 text-amber-700 border border-amber-200 rounded-md text-[10px] font-bold transition"
                                      title="مدیریت ردیف‌ها"
                                    >
                                      ردیف‌ها
                                    </button>
                                  </div>
                                </div>
                              );
                            })()}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          );
        })}
        {/* Nothing to report before the first response — showing "none found"
            while still loading reads as an empty database. */}
        {list.initialLoading && (
          <div className="bg-white rounded-2xl border border-slate-100 p-12 text-center text-slate-400">
            <Loader2 className="mx-auto text-slate-300 mb-3 animate-spin" size={40} />
            در حال دریافت اطلاعات…
          </div>
        )}

        {list.error && !list.initialLoading && (
          <div className="bg-white rounded-2xl border border-slate-100 p-12 text-center">
            <p className="text-sm text-rose-600 font-medium">{list.error}</p>
            <button
              onClick={() => list.refresh()}
              className="mt-3 text-xs text-sky-600 hover:underline font-bold"
            >
              تلاش دوباره
            </button>
          </div>
        )}

        {filteredProformas.length === 0 && !list.initialLoading && !list.error && (
          <div className="bg-white rounded-2xl border border-slate-100 p-12 text-center text-slate-400">
            <FileText className="mx-auto text-slate-300 mb-3" size={40} />
            هیچ فاکتور یا پیش‌فاکتوری با معیارهای مدنظر شما یافت نشد.
          </div>
        )}

        {/* Pagination uses the active server order. */}
        {list.totalPages > 1 && (
          <div className="flex items-center justify-between gap-3 px-4 py-3 rounded-2xl border border-slate-100 bg-white flex-wrap">
            <span className="text-[11px] text-slate-500 font-medium">
              نمایش {list.rows.length.toLocaleString('fa-IR')} از {list.total.toLocaleString('fa-IR')} پیش‌فاکتور
              {' — '}صفحه {list.page.toLocaleString('fa-IR')} از {list.totalPages.toLocaleString('fa-IR')}
            </span>
            <div className="flex items-center gap-1.5">
              {[
                { label: 'اول', to: 1, disabled: list.page === 1 },
                { label: 'قبلی', to: list.page - 1, disabled: list.page === 1 },
                { label: 'بعدی', to: list.page + 1, disabled: list.page >= list.totalPages },
                { label: 'آخر', to: list.totalPages, disabled: list.page >= list.totalPages },
              ].map((btn) => (
                <button
                  key={btn.label}
                  type="button"
                  onClick={() => list.setPage(btn.to)}
                  disabled={btn.disabled || list.loading}
                  className="px-2.5 py-1.5 text-[11px] font-bold rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed transition"
                >
                  {btn.label}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
      </>
      )}
      {/* Status Adjustment Modal */}
      {showStatusModal && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-2xl shadow-xl border border-slate-100 w-full max-w-md overflow-hidden animate-scale-in">
            <div className="px-6 py-4 border-b border-slate-100 flex justify-between items-center bg-slate-50">
              <h3 className="font-bold text-slate-800">
                تغییر وضعیت پیش‌فاکتور
              </h3>
              <button
                onClick={() => setShowStatusModal(false)}
                className="p-1 hover:bg-slate-200 text-slate-500 rounded-lg transition"
              >
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleSaveStatusChange} className="p-6 space-y-4">
              <div className="bg-sky-50 border border-sky-100 rounded-xl p-3 text-[11px] text-sky-700 space-y-1 leading-relaxed">
                <span className="font-bold block text-sky-800">
                  💡 راهنمای تعیین وضعیت:
                </span>
                <p>
                  تغییر وضعیت کلی در این بخش صرفاً جهت مشخص کردن وضعیت ارسال
                  پیش‌فاکتور (پیش‌نویس یا ارسال شده) می‌باشد.
                </p>
                <p>
                  برای تعیین وضعیت نهایی پیش‌فاکتور (جاری، برنده، یا بازنده)،
                  لطفاً از دکمه{" "}
                  <span className="font-semibold text-sky-900">«ردیف‌ها»</span>{" "}
                  در جدول اقلام استفاده نمایید. با تغییر وضعیت ردیف‌ها، وضعیت
                  پیش‌فاکتور و پروژه مادر به صورت کاملاً خودکار و یکپارچه به یکی
                  از حالت‌های برنده، نیمه‌برنده یا باخته محاسبه و به‌روزرسانی
                  خواهد شد.
                </p>
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-slate-500">
                  وضعیت پیش‌فاکتور
                </label>
                <select
                  value={newStatusSelected}
                  onChange={(e) =>
                    setNewStatusSelected(e.target.value as Proforma["status"])
                  }
                  className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-sky-500/20 focus:border-sky-500 outline-none text-right bg-white font-semibold"
                >
                  {(!(proformas.find((p) => p.id === statusTargetId)?.status === "ارسال شده" && !((currentUser?.role as string) === "admin" || currentUser?.isSystemAdmin)) || ((currentUser?.role as string) === "admin" || currentUser?.isSystemAdmin)) && (
                    <option value="پیش‌نویس">پیش‌نویس (Draft)</option>
                  )}
                  <option value="ارسال شده">ارسال شده به کارفرما (Sent)</option>
                </select>
              </div>

              {newStatusSelected === "ارسال شده" && (() => {
                return (
                  <div className="space-y-4 border-t border-slate-100 pt-3 animate-fade-in">
                    <div className="space-y-1.5">
                      <label className="text-xs font-semibold text-slate-600">طریقه ارسال پیش‌فاکتور *</label>
                      <select
                        value={sentMethodType}
                        onChange={(e) => setSentMethodType(e.target.value)}
                        className="w-full border border-slate-200 rounded-lg px-3 py-2 text-xs focus:ring-2 focus:ring-sky-500/20 focus:border-sky-500 outline-none text-right bg-white"
                      >
                        {(settings?.dropdownItems?.proformaSentMethods || ["ایمیل", "واتس‌اپ", "تلگرام", "پست", "حضوری", "سایر"]).map((m) => (
                          <option key={m} value={m}>{m}</option>
                        ))}
                      </select>
                    </div>

                    {sentMethodType === "سایر" && (
                      <div className="space-y-1.5">
                        <label className="text-xs font-semibold text-slate-600">توضیح طریقه ارسال *</label>
                        <input
                          type="text"
                          value={customSentMethod}
                          onChange={(e) => setCustomSentMethod(e.target.value)}
                          placeholder="مثلاً: بورد پروژه، اتوماسیون اداری و..."
                          className="w-full border border-slate-200 rounded-lg px-3 py-2 text-xs focus:ring-2 focus:ring-sky-500/20 focus:border-sky-500 outline-none text-right"
                          required
                        />
                      </div>
                    )}

                    <div className="space-y-1.5 relative">
                      <label className="text-xs font-semibold text-slate-600">ارسال شده برای چه شخص یا اشخاصی؟ (مشتریان حقیقی) *</label>
                      
                      <div className="flex flex-wrap gap-1 p-1.5 border border-slate-200 rounded-lg bg-slate-50 min-h-[36px]">
                        {selectedSentRecipients.length === 0 ? (
                          <span className="text-slate-400 text-[10px] self-center">هیچ شخصی انتخاب نشده است</span>
                        ) : (
                          selectedSentRecipients.map(name => (
                            <span key={name} className="inline-flex items-center gap-1 bg-sky-50 text-sky-700 border border-sky-150 px-2 py-0.5 rounded-full text-[10px] font-medium">
                              {name}
                              <button
                                type="button"
                                onClick={() => setSelectedSentRecipients(prev => prev.filter(n => n !== name))}
                                className="hover:bg-sky-200 text-sky-500 hover:text-sky-800 rounded-full p-0.5 transition"
                              >
                                <X size={10} />
                              </button>
                            </span>
                          ))
                        )}
                      </div>
                      
                      <div className="mt-1 flex gap-1.5 items-center w-full min-w-0">
                        {/*
                          Closing on blur is safe because the list below
                          swallows its own mousedown, so the click that picks
                          somebody lands before the field loses focus — the
                          classic ordering bug that would otherwise make every
                          selection do nothing.
                        */}
                        <div className="relative flex-1 min-w-0">
                          <input
                            type="text"
                            value={recipientPicker.term}
                            onChange={(e) => {
                              recipientPicker.setTerm(e.target.value);
                              setRecipientListOpen(true);
                            }}
                            onFocus={() => setRecipientListOpen(true)}
                            onBlur={() => setRecipientListOpen(false)}
                            placeholder="جستجوی نام شخص (مشتری حقیقی)..."
                            className="w-full border border-slate-200 rounded-lg pr-8 pl-3 py-1.5 text-[11px] focus:ring-2 focus:ring-sky-500/20 focus:border-sky-500 outline-none text-right"
                          />
                          <div className="absolute right-2.5 top-2 text-slate-400">
                            <Search size={12} />
                          </div>
                          
                          {recipientListOpen && (
                          <div
                            className="absolute z-10 w-full mt-1 bg-white border border-slate-200 rounded-lg shadow-lg max-h-32 overflow-y-auto"
                            onMouseDown={(e) => e.preventDefault()}
                          >
                            {(() => {
                              // Scoped and searched by the server, plus the buyer
                              // themselves when the buyer is a person; see
                              // recipientOptions.
                              const filtered = recipientOptions;

                              // Three different situations, and one message used
                              // to cover all of them.
                              if (!recipientOwnerId) {
                                return <div className="p-2 text-[10px] text-slate-400 text-center">ابتدا کارفرما را انتخاب کنید.</div>;
                              }
                              if (recipientPicker.loading) {
                                return <div className="p-2 text-[10px] text-slate-400 text-center">در حال جستجو…</div>;
                              }
                              if (filtered.length === 0) {
                                return (
                                  <div className="p-2 text-[10px] text-slate-400 text-center">
                                    {recipientPicker.term
                                      ? 'مشتری حقیقی با این نام یافت نشد.'
                                      : 'هیچ مشتری حقیقی به این کارفرما متصل نشده است.'}
                                    {!recipientPicker.term && (
                                      <span className="block mt-0.5 text-slate-400">
                                        در فرم مشتری، بخش «تعریف ارتباط» می‌توانید اشخاص این کارفرما را تعریف کنید.
                                      </span>
                                    )}
                                  </div>
                                );
                              }
                              
                              return filtered.map(c => {
                                const fullName = recipientName(c);
                                const isSelected = selectedSentRecipients.includes(fullName);
                                
                                return (
                                  <button
                                    key={c.id}
                                    type="button"
                                    onClick={() => {
                                      if (isSelected) {
                                        setSelectedSentRecipients(prev => prev.filter(n => n !== fullName));
                                      } else {
                                        setSelectedSentRecipients(prev => [...prev, fullName]);
                                      }
                                      recipientPicker.setTerm("");
                                      // Asked for: the list goes away once
                                      // somebody has been chosen. Typing again
                                      // brings it back for the next one.
                                      setRecipientListOpen(false);
                                    }}
                                    className={`w-full text-right px-3 py-1.5 text-[11px] transition flex items-center justify-between hover:bg-slate-50 ${
                                      isSelected ? "bg-sky-50/50 text-sky-700 font-semibold" : "text-slate-700"
                                    }`}
                                  >
                                    <span>{fullName}</span>
                                    {isSelected && <Check size={10} className="text-sky-600" />}
                                  </button>
                                );
                              });
                            })()}
                          </div>
                          )}
                        </div>
                        {addCustomer && (
                          <><button
                            type="button"
                            onClick={() => {
                              setIsQuickAddingSentRecipient(true);
                              setQuickAddType("customer");
                            }}
                            className="px-2 py-1.5 text-violet-600 hover:text-violet-700 bg-violet-50 hover:bg-violet-100 rounded-lg border border-violet-200 hover:border-violet-300 transition shrink-0 flex items-center justify-center font-bold"
                            title="تعریف سریع مخاطب حقیقی جدید"
                          >
                            <Plus size={14} />
                          </button>{(recipientPicker.matches as unknown as Customer[]).filter((c) => selectedSentRecipients.includes(recipientName(c))).map((c) => <CustomerEditButton key={c.id} customerId={c.id} name={recipientName(c)} settings={settings} onSaved={(row) => { recipientPicker.include(row); setSelectedSentRecipients((prev) => prev.map((n) => n === recipientName(c) ? recipientName(row as unknown as Customer) : n)); }} />)}</>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })()}
              <div className="flex justify-end gap-3 pt-4 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowStatusModal(false)}
                  className="px-4 py-2 border border-slate-200 hover:bg-slate-50 text-slate-600 rounded-xl text-sm font-medium transition"
                >
                  انصراف
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 bg-sky-500 hover:bg-sky-600 text-white rounded-xl text-sm font-medium transition"
                >
                  ثبت وضعیت سند
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* Manage Individual Items Status Modal */}
      {showItemsModal && selectedProformaForItems && (
        <div
          className={`fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center z-50 overflow-y-auto ${isItemsModalFullscreen ? "p-0" : "p-4"}`}
        >
          <div
            className={`bg-white shadow-xl border border-slate-100 overflow-hidden animate-scale-in transition-all duration-300 flex flex-col ${
              isItemsModalFullscreen
                ? "w-screen h-screen rounded-none my-0 max-w-full"
                : "rounded-2xl w-full max-w-4xl my-8"
            }`}
          >
            <div className="px-6 py-4 border-b border-slate-100 flex justify-between items-center bg-slate-50">
              <div>
                <h3 className="font-bold text-slate-800">
                  مدیریت و ثبت علت باخت ردیف‌های پیش‌فاکتور
                </h3>
                <p className="text-[10px] text-slate-400 mt-0.5">
                  شماره سند: {selectedProformaForItems.proformaNumber} | مشتری:{" "}
                  {selectedProformaForItems.customerName}
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    setIsItemsModalFullscreen(!isItemsModalFullscreen)
                  }
                  className="p-1.5 hover:bg-slate-200 text-slate-500 rounded-lg transition flex items-center justify-center"
                  title={
                    isItemsModalFullscreen ? "خروج از تمام‌صفحه" : "تمام‌صفحه"
                  }
                >
                  {isItemsModalFullscreen ? (
                    <Minimize2 size={18} />
                  ) : (
                    <Maximize2 size={18} />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowItemsModal(false);
                    setIsItemsModalFullscreen(false);
                  }}
                  className="p-1 hover:bg-slate-200 text-slate-500 rounded-lg transition flex items-center justify-center"
                >
                  <X size={18} />
                </button>
              </div>
            </div>
            <form
              onSubmit={handleSaveItemsStatus}
              className={`p-6 space-y-4 overflow-y-auto ${isItemsModalFullscreen ? "max-h-[calc(100vh-140px)] flex-1" : "max-h-[80vh]"}`}
            >
              <p className="text-slate-500 text-xs">
                چنانچه بعضی از ردیف‌های پیش‌فاکتور برنده و بعضی دیگر بازنده
                شده‌اند، وضعیت هر ردیف را به صورت مستقل به همراه علت باخت ثبت
                کنید. این کار به صورت اتوماتیک وضعیت کل پروژه را نیز
                همگام‌سازی خواهد کرد.
              </p>

              <div className="flex gap-2 mb-4">
                <button
                  type="button"
                  onClick={() =>
                    setEditingItemsList((prev) =>
                      prev.map((item) => ({ ...item, status: "برنده" })),
                    )
                  }
                  className="px-3 py-1.5 bg-emerald-50 text-emerald-600 border border-emerald-200 hover:bg-emerald-100 rounded-lg text-xs font-bold transition flex items-center gap-1"
                >
                  <CheckCircle size={14} />
                  همه برنده
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setEditingItemsList((prev) =>
                      prev.map((item) => ({ ...item, status: "بازنده" })),
                    )
                  }
                  className="px-3 py-1.5 bg-red-50 text-red-600 border border-red-200 hover:bg-red-100 rounded-lg text-xs font-bold transition flex items-center gap-1"
                >
                  <XCircle size={14} />
                  همه بازنده
                </button>
                {/*
                  «لغو شده» the way the per-row select writes it: a cancelled
                  line carries no loss reason, since a withdrawn opportunity is
                  not a lost one.
                */}
                <button
                  type="button"
                  onClick={() =>
                    setEditingItemsList((prev) =>
                      prev.map((item) => ({
                        ...item,
                        status: "لغو شده",
                        lossReason: undefined,
                      })),
                    )
                  }
                  className="px-3 py-1.5 bg-slate-50 text-slate-600 border border-slate-200 hover:bg-slate-100 rounded-lg text-xs font-bold transition flex items-center gap-1"
                >
                  <Ban size={14} />
                  همه لغو
                </button>
              </div>
              {/*
                One card per line, not a table. The table was 750px wide inside
                a horizontal scroll box, so on anything narrower than a laptop
                the status and the loss reason — the two things this modal is
                for — sat off the edge of the card. A card stacks them under the
                goods at every width.
              */}
              <div className="space-y-3" data-outcome-item-cards>
                {editingItemsList.map((item, idx) => (
                  <div
                    key={item.id || idx}
                    className="border border-slate-150 rounded-xl p-3 space-y-3 text-xs"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="flex items-center gap-1.5 flex-wrap min-w-0 font-semibold text-slate-800">
                        <span className="text-[10px] font-bold text-slate-500 bg-slate-100 rounded px-1.5 py-0.5 shrink-0">
                          ردیف {(idx + 1).toLocaleString("fa-IR")}
                        </span>
                        <span className="break-words">{item.productName}</span>
                        {item.brand && (
                          <span className="text-xs text-indigo-600 font-semibold">
                            ({item.brand})
                          </span>
                        )}
                        {item.tagNumber && (
                          <span className="text-[10px] text-rose-600 font-mono font-bold bg-rose-50 border border-rose-100 px-1 py-0.2 rounded">
                            تگ: {item.tagNumber}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-3 shrink-0">
                        <span className="font-mono font-bold text-slate-700">
                          {item.quantity}
                          {item.unit ? <span className="text-slate-400 text-[10px] font-normal mr-1">{item.unit}</span> : null}
                        </span>
                        <span className="font-mono text-slate-600" dir="ltr">
                          {formatMoney(item.quantity * item.unitPriceRIYAL)}{" "}
                          <span className="text-[10px] text-slate-400 font-sans">
                            {selectedProformaForItems.currency || "ریال"}
                          </span>
                        </span>
                      </div>
                    </div>
                    <div
                      className={`grid grid-cols-1 gap-3 ${showCosts ? "sm:grid-cols-3" : "sm:grid-cols-2"}`}
                    >
                        {/*
                          The cost belongs here, not only on the edit form: this is
                          the screen where a line becomes a sale, and a line marked
                          won with no cost is the one that corrupts the customer
                          ranking. Documents written before the cost existed get
                          answered here rather than dead-ending on save.
                        */}
                        {showCosts && (
                        <div className="space-y-1">
                          <label className="text-[10px] font-bold text-slate-500 block">
                            بهای تمام‌شده واحد
                          </label>
                          {(() => {
                            const noCost = item.costSource === COST_SOURCES.NONE;
                            return (
                              <div className="space-y-1">
                                <NumberField grouped
                                  min={0}
                                  value={noCost ? null : item.unitCost}
                                  disabled={noCost}
                                  placeholder="وارد کنید"
                                  onClear={() => setEditingItemCost(idx, { unitCost: null, costSource: null })}
                                  onChange={(unitCost) => setEditingItemCost(idx, { unitCost, costSource: COST_SOURCES.MANUAL })}
                                  className={`w-full rounded px-2 py-1 text-xs font-mono text-left bg-white border disabled:bg-slate-100 ${
                                    lineNeedsCost(item)
                                      ? "border-amber-300 bg-amber-50/60"
                                      : "border-slate-200"
                                  }`}
                                />
                                <label className="flex items-center gap-1 text-[10px] text-slate-500 cursor-pointer select-none">
                                  <input
                                    type="checkbox"
                                    checked={noCost}
                                    onChange={(e) =>
                                      setEditingItemCost(idx, e.target.checked
                                        ? { unitCost: 0, costSource: COST_SOURCES.NONE }
                                        : { unitCost: null, costSource: null })
                                    }
                                    className="accent-slate-500"
                                  />
                                  بدون بها
                                </label>
                              </div>
                            );
                          })()}
                        </div>
                        )}
                        <div className="space-y-1">
                          <label className="text-[10px] font-bold text-slate-500 block">
                            وضعیت ردیف کالا
                          </label>
                          <select
                            value={item.status || "جاری"}
                            onChange={(e) =>
                              handleItemStatusChangeInList(
                                idx,
                                e.target.value as ProformaItem["status"],
                              )
                            }
                            className="w-full border border-slate-200 rounded px-2 py-1 text-xs bg-white text-right font-medium"
                          >
                            <option value="جاری">جاری / در حال مذاکره</option>
                            <option value="برنده">برنده شده (Won) ★</option>
                            <option value="بازنده">بازنده شده (Lost)</option>
                            <option value="لغو شده">لغو شده (Cancelled)</option>
                          </select>
                        </div>
                        <div className="space-y-1">
                          <label className="text-[10px] font-bold text-slate-500 block">
                            علت باخت (در صورت باخت)
                          </label>
                          {item.status === "بازنده" ? (
                            <select
                              value={item.lossReason || ""}
                              onChange={(e) =>
                                handleItemLossReasonChangeInList(
                                  idx,
                                  e.target.value,
                                )
                              }
                              required
                              className="w-full border border-rose-200 focus:border-rose-400 rounded px-2 py-1 text-xs bg-white text-right font-medium text-rose-700"
                            >
                              <option value="">-- انتخاب علت باخت --</option>
                              {settings.lossReasons?.map((reason, i) => (
                                <option key={i} value={reason}>
                                  {reason}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <span className="block text-slate-400 text-[10px] py-1">
                              -
                            </span>
                          )}
                        </div>
                    </div>
                  </div>
                ))}
              </div>
              {outcomesProject && hasModulePermission(currentUser, "projects") && (showProjectLossNotes || showProjectCancellationNotes) && (
                <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <ProjectOutcomeNotesFields
                    value={projectOutcomeNotes}
                    showLoss={showProjectLossNotes}
                    showCancellation={showProjectCancellationNotes}
                    onChange={(field, text) => setProjectOutcomeNotes(previous => ({ ...previous, [field]: text }))}
                  />
                </div>
              )}
              {/*
                Who we were up against, asked on the screen that decides the
                deal — the one moment somebody actually knows it. Optional, and
                offered on a win too: «در برابر چه کسی بردیم» is the same
                question and the same field.
              */}
              <div className="mt-4 pt-4 border-t border-slate-100">
                <CompetitorFields
                  competitors={competitors}
                  competitorId={outcomeCompetitorId}
                  competitorAmount={outcomeCompetitorAmount}
                  currency={selectedProformaForItems.currency || "ریال"}
                  onChange={(patch) => {
                    if ("competitorId" in patch) setOutcomeCompetitorId(patch.competitorId ?? "");
                    if ("competitorAmount" in patch) {
                      setOutcomeCompetitorAmount(patch.competitorAmount ?? null);
                    }
                  }}
                />
              </div>

              <div className="flex justify-end gap-3 pt-4 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowItemsModal(false)}
                  className="px-4 py-2 border border-slate-200 hover:bg-slate-50 text-slate-600 rounded-xl text-xs font-semibold transition"
                >
                  انصراف
                </button>
                <button
                  type="submit"
                  disabled={savingItemOutcomes}
                  className="px-5 py-2 bg-sky-500 hover:bg-sky-600 text-white rounded-xl text-xs font-semibold transition shadow-lg shadow-sky-500/15 disabled:opacity-50"
                >
                  بروزرسانی وضعیت اقلام پیش‌فاکتور
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* Create / Edit Proforma Modal */}
      {showCreateModal && (
        <div
          className={`fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center z-50 overflow-y-auto ${isCreateModalFullscreen ? "p-0" : "p-4"}`}
        >
          <div
            className={`bg-white shadow-xl border border-slate-100 overflow-hidden animate-scale-in transition-all duration-300 flex flex-col ${
              isCreateModalFullscreen
                ? "w-screen h-screen rounded-none my-0 max-w-full"
                : "rounded-2xl w-full max-w-4xl my-8"
            }`}
          >
            <div className="px-6 py-4 border-b border-slate-100 flex justify-between items-center bg-slate-50">
              <h3 className="font-bold text-slate-800">
                {editingProforma
                  ? `ویرایش پیش‌فاکتور ${editingProforma.proformaNumber}`
                  : "صدور پیش‌فاکتور اتوماتیک جدید"}
              </h3>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    setIsCreateModalFullscreen(!isCreateModalFullscreen)
                  }
                  className="p-1.5 hover:bg-slate-200 text-slate-500 rounded-lg transition flex items-center justify-center"
                  title={
                    isCreateModalFullscreen ? "خروج از تمام‌صفحه" : "تمام‌صفحه"
                  }
                >
                  {isCreateModalFullscreen ? (
                    <Minimize2 size={18} />
                  ) : (
                    <Maximize2 size={18} />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowCreateModal(false);
                    setEditingProforma(null);
                    setIsCreateModalFullscreen(false);
                  }}
                  className="p-1 hover:bg-slate-200 text-slate-500 rounded-lg transition flex items-center justify-center"
                >
                  <X size={18} />
                </button>
              </div>
            </div>
            <form
              onSubmit={handleSaveProforma}
              className={`p-6 space-y-6 overflow-y-auto ${isCreateModalFullscreen ? "max-h-[calc(100vh-140px)] flex-1" : "max-h-[80vh]"}`}
            >
              {/* Proforma Type Selection */}
              <div className="bg-slate-100 p-1.5 rounded-xl grid grid-cols-1 sm:grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={() => changeProformaType("FINANCIAL")}
                  className={`py-2.5 px-4 rounded-lg font-bold text-xs transition flex items-center justify-center gap-2 ${
                    proformaType === "FINANCIAL" || !proformaType
                      ? "bg-white text-sky-700 shadow-xs"
                      : "text-slate-600 hover:bg-slate-200/60"
                  }`}
                >
                  <span className="text-sm">💰</span>
                  پیش‌فاکتور مالی
                </button>
                <button
                  type="button"
                  onClick={() => changeProformaType("TECHNICAL")}
                  className={`py-2.5 px-4 rounded-lg font-bold text-xs transition flex items-center justify-center gap-2 ${
                    proformaType === "TECHNICAL"
                      ? "bg-white text-indigo-700 shadow-xs"
                      : "text-slate-600 hover:bg-slate-200/60"
                  }`}
                >
                  <span className="text-sm">⚙️</span>
                  پیش‌فاکتور فنی
                </button>
                <button
                  type="button"
                  onClick={() => changeProformaType("AFTER_SALES")}
                  className={`py-2.5 px-4 rounded-lg font-bold text-xs transition flex items-center justify-center gap-2 ${
                    proformaType === "AFTER_SALES"
                      ? "bg-white text-emerald-700 shadow-xs"
                      : "text-slate-600 hover:bg-slate-200/60"
                  }`}
                >
                  <span className="text-sm">🔧</span>
                  خدمات پس از فروش
                </button>
              </div>

              {/* Header Info */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
                {/* Project Select */}
                <div className="space-y-1.5 w-full min-w-0">
                  <label className="text-xs font-semibold text-slate-500">
                    {renderFieldLabelWithAsterisk(settings, 'proformas', 'projectId', 'کد پروژه')}
                  </label>
                  <div className="flex gap-1.5 items-center w-full min-w-0">
                    <SearchableSelect
                      wrapperClassName="flex-1 min-w-0"
                      value={projectId}
                      onChange={(val) => { void applyProjectSelection(val); }}
                      onSearchChange={projectPicker.setTerm}
                      loading={projectPicker.loading}
                      options={[
                        { value: "", label: "بدون پروژه (خرید مستقیم)" },
                        // The picker's own matches, not the merged list the grid
                        // reads: that one also carries the projects the page's
                        // rows refer to, which the search never asked for.
                        ...projectPicker.matches.map((p) => ({
                          value: p.id,
                          label: `${p.name} (${p.code})`,
                        })),
                      ]}
                      placeholder="بدون پروژه (خرید مستقیم)"
                      className="font-bold text-sky-700 border-sky-300"
                    />
                    {addProject && (
                      <button
                        type="button"
                        onClick={() => setQuickAddType("project")}
                        className="px-2.5 py-2 text-sky-600 hover:text-sky-700 bg-sky-50 hover:bg-sky-100 rounded-lg border border-sky-200 hover:border-sky-300 transition shrink-0 flex items-center justify-center font-bold"
                        title="تعریف سریع پروژه جدید"
                      >
                        <Plus size={18} />
                      </button>
                    )}
                  </div>
                </div>
                {/* Customer Select */}
                <div className="space-y-1.5 w-full min-w-0">
                  <label className="text-xs font-semibold text-slate-500">
                    {renderFieldLabelWithAsterisk(settings, 'proformas', 'customerId', 'انتخاب خریدار / کارفرما')}
                  </label>
                  <div className="flex gap-1.5 items-center w-full min-w-0">
                    <SearchableSelect
                      wrapperClassName="flex-1 min-w-0"
                      value={customerId}
                      onChange={(val) => {
                        const newCustId = val;
                        setCustomerId(newCustId);
                        // Reset contact choice on customer change
                        setContactCustomerId("");
                        // Auto set prefix for Real Customer
                        const selectedCust = modalCustomers.find(
                          (c) => c.id === newCustId,
                        );
                        if (
                          selectedCust &&
                          selectedCust.customerType === "حقیقی"
                        ) {
                          applyPrefixFor(newCustId);
                        } else {
                          applyPrefixFor("");
                        }
                        /*
                         * The recipients belong to the buyer that was there a
                         * moment ago — people linked to *that* company — so
                         * carrying them across records the document as sent to
                         * somebody who has nothing to do with it. Cleared in the
                         * handler rather than in an effect on purpose: an effect
                         * could not tell a buyer somebody changed from a buyer
                         * an edit had just loaded, and would wipe the stored
                         * list of every document opened.
                         */
                        setSelectedSentRecipients([]);
                      }}
                      required={isFieldRequired(settings, 'proformas', 'customerId')}
                      onSearchChange={customerPicker.setTerm}
                      loading={customerPicker.loading}
                      options={[
                        { value: "", label: "-- انتخاب مشتری --" },
                        ...buildCustomerOptions(modalCustomers),
                      ]}
                      placeholder="-- انتخاب مشتری --"
                    />
                    {addCustomer && (
                      <><button
                        type="button"
                        onClick={() => setQuickAddType("customer")}
                        className="px-2.5 py-2 text-sky-600 hover:text-sky-700 bg-sky-50 hover:bg-sky-100 rounded-lg border border-sky-200 hover:border-sky-300 transition shrink-0 flex items-center justify-center font-bold"
                        title="تعریف سریع مشتری جدید"
                      >
                        <Plus size={18} />
                      </button><CustomerEditButton customerId={customerId} settings={settings} onSaved={customerPicker.include} /></>
                    )}
                  </div>
                  <div className="mt-2">
                    <CustomerAgreementAlert
                      customer={modalCustomers.find(c => c.id === customerId)}
                      moduleName="proformas"
                    />
                  </div>
                  {(() => {
                    const selectedProjObj = projects.find(
                      (p) => p.id === projectId,
                    );
                    const showCustomerMismatchWarning =
                      selectedProjObj &&
                      customerId &&
                      selectedProjObj.customerId !== customerId;
                    if (!showCustomerMismatchWarning) return null;
                    return (
                      <p className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200/60 rounded-lg px-2.5 py-1.5 mt-1.5 flex items-center gap-1.5 font-bold animate-pulse">
                        <AlertCircle size={12} className="flex-shrink-0" />
                        مشتری انتخاب‌شده با مشتری پروژه (
                        {selectedProjObj?.customerName}) مغایرت دارد!
                      </p>
                    );
                  })()}
                </div>
                {/* Prefix for Individual (حقیقی) Customer (rendered after Customer Name) */}
                {(() => {
                  const selectedCustObj = modalCustomers.find(
                    (c) => c.id === customerId,
                  );
                  const isRealCustomer =
                    selectedCustObj?.customerType === "حقیقی";
                  if (!isRealCustomer) return null;
                  return (
                    <div className="space-y-1.5 animate-fade-in">
                      <label className="text-xs font-semibold text-slate-500">
                        {renderFieldLabelWithAsterisk(settings, 'proformas', 'contactPrefix', 'پیشوند نام مشتری')}
                      </label>
                      <input
                        type="text"
                        required={isFieldRequired(settings, 'proformas', 'contactPrefix')}
                        value={contactPrefix}
                        onChange={(e) => setContactPrefix(e.target.value)}
                        placeholder="مانند: جناب آقای مهندس"
                        className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-sky-500/20 focus:border-sky-500 outline-none text-right bg-white"
                      />
                    </div>
                  );
                })()}
                {/* Contact Select (مخاطب) when Customer is Legal (حقوقی) */}
                {(() => {
                  const selectedCustObj = modalCustomers.find(
                    (c) => c.id === customerId,
                  );
                  const isLegalCustomer =
                    selectedCustObj?.customerType === "حقوقی";
                  // The linked contacts the server found, plus the namesake
                  // fallback this field has always had.
                  const filteredContacts = isLegalCustomer
                    ? [
                        ...contactCustomers,
                        ...modalCustomers.filter(
                          (c) =>
                            c.customerType === "حقیقی" &&
                            c.companyName === selectedCustObj.companyName &&
                            !contactCustomers.some((k) => k.id === c.id),
                        ),
                      ]
                    : [];
                  if (!isLegalCustomer) return null;
                  return (
                    <>
                      <div className="space-y-1.5 animate-fade-in w-full min-w-0">
                        <label className="text-xs font-semibold text-slate-500">
                          {renderFieldLabelWithAsterisk(settings, 'proformas', 'contactCustomerId', 'مخاطب')}
                        </label>
                        <div className="flex gap-1.5 items-center w-full min-w-0">
                          <SearchableSelect
                            wrapperClassName="flex-1 min-w-0"
                            value={contactCustomerId}
                            onChange={(val) => {
                              const newContactId = val;
                              setContactCustomerId(newContactId);
                              // The contact's own record decides the
                              // honorific — see `applyPrefixFor`.
                              applyPrefixFor(newContactId);
                            }}
                            required={isFieldRequired(settings, 'proformas', 'contactCustomerId')}
                            onSearchChange={contactPicker.setTerm}
                            loading={contactPicker.loading}
                            options={[
                              { value: "", label: "-- انتخاب مخاطب --" },
                              ...buildCustomerOptionsFromSubset(filteredContacts, [...contactCustomers, ...modalCustomers]),
                            ]}
                            placeholder="-- انتخاب مخاطب --"
                          />
                          {addCustomer && (
                            <><button
                              type="button"
                              onClick={() => {
                                setIsQuickAddingContact(true);
                                setQuickAddType("customer");
                              }}
                              className="px-2.5 py-2 text-violet-600 hover:text-violet-700 bg-violet-50 hover:bg-violet-100 rounded-lg border border-violet-200 hover:border-violet-300 transition shrink-0 flex items-center justify-center font-bold"
                              title="تعریف سریع مخاطب حقیقی جدید"
                            >
                              <Plus size={18} />
                            </button><CustomerEditButton customerId={contactCustomerId} settings={settings} onSaved={contactPicker.include} /></>
                          )}
                        </div>
                      </div>
                      {/* Prefix after Contact field */}
                      <div className="space-y-1.5 animate-fade-in">
                        <label className="text-xs font-semibold text-slate-500">
                          پیشوند مخاطب *
                        </label>
                        <input
                          type="text"
                          value={contactPrefix}
                          onChange={(e) => setContactPrefix(e.target.value)}
                          placeholder="مانند: جناب آقای مهندس"
                          className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-sky-500/20 focus:border-sky-500 outline-none text-right bg-white"
                        />
                      </div>
                    </>
                  );
                })()}

                {/* A blank number uses the selected series when issuing or changing kinds. */}
                <div className="space-y-1.5">
                  <label htmlFor="proforma-number" className="text-xs font-semibold text-slate-500 flex justify-between items-center">
                    <span>شماره پیش‌فاکتور</span>
                    {willGenerateNumber && (
                      <span className="text-[10px] text-slate-400 font-normal">
                        شماره هنگام ثبت بر اساس نوع سند تعیین می‌شود
                      </span>
                    )}
                  </label>
                  <input
                    id="proforma-number"
                    type="text"
                    value={proformaNumber}
                    onChange={(e) => setProformaNumber(e.target.value)}
                    placeholder={willGenerateNumber ? "شماره‌گذاری خودکار" : undefined}
                    className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-sky-500/20 focus:border-sky-500 outline-none text-left font-mono bg-white"
                    dir="ltr"
                  />
                </div>

                {/* Dates */}
                <div
                  className="space-y-1.5"
                  id="proforma-issue-date-picker-wrapper"
                >
                  <ShamsiDatePicker
                    label={renderFieldLabelWithAsterisk(settings, 'proformas', 'issueDate', 'تاریخ صدور پیشنهاد')}
                    required={isFieldRequired(settings, 'proformas', 'issueDate')}
                    value={issueDate}
                    onChange={(val) => setIssueDate(val)}
                  />
                </div>
                <div
                  className="space-y-1.5"
                  id="proforma-expiry-date-picker-wrapper"
                >
                  <ShamsiDatePicker
                    label={renderFieldLabelWithAsterisk(settings, 'proformas', 'expiryDate', 'تاریخ انقضای اعتبار پیشنهاد')}
                    required={isFieldRequired(settings, 'proformas', 'expiryDate')}
                    value={expiryDate}
                    onChange={(val) => setExpiryDate(val)}
                  />
                </div>
                {/*
                  When it went to the customer.

                  Shown only for a sent document, because that is the only state
                  in which it means anything — and left blank, the server stamps
                  today on the save that marks it sent, which is right for the
                  ordinary case of sending it as you issue it.
                */}
                {status === "ارسال شده" && (
                  <div className="space-y-1.5" id="proforma-sent-date-picker-wrapper">
                    <ShamsiDatePicker
                      label="تاریخ ارسال به کارفرما"
                      value={sentDate}
                      onChange={(val) => setSentDate(val)}
                      placeholder="در صورت خالی بودن، تاریخ امروز ثبت می‌شود"
                    />
                  </div>
                )}
                {/* Status */}
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-slate-500">
                    وضعیت سند
                  </label>
                  <select
                    value={status}
                    onChange={(e) =>
                      setStatus(e.target.value as Proforma["status"])
                    }
                    className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-sky-500/20 focus:border-sky-500 outline-none text-right bg-white font-bold"
                  >
                    {(!(editingProforma?.status === "ارسال شده" && !((currentUser?.role as string) === "admin" || currentUser?.isSystemAdmin)) || ((currentUser?.role as string) === "admin" || currentUser?.isSystemAdmin)) && (
                      <option value="پیش‌نویس">پیش‌نویس</option>
                    )}
                    <option value="ارسال شده">ارسال شده به کارفرما</option>
                  </select>
                </div>

                {status === "ارسال شده" && (
                  <div className="space-y-4 border border-slate-100 bg-slate-50/50 p-3.5 rounded-xl animate-fade-in md:col-span-2">
                    <h4 className="text-xs font-extrabold text-slate-700 flex items-center gap-1.5 border-b border-slate-100 pb-1.5 mb-2">
                      <span>📬 جزئیات ارسال پیش‌فاکتور به کارفرما</span>
                    </h4>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div className="space-y-1.5">
                        <label className="text-xs font-semibold text-slate-600">طریقه ارسال پیش‌فاکتور *</label>
                        <select
                          value={sentMethodType}
                          onChange={(e) => setSentMethodType(e.target.value)}
                          className="w-full border border-slate-200 rounded-lg px-3 py-2 text-xs focus:ring-2 focus:ring-sky-500/20 focus:border-sky-500 outline-none text-right bg-white"
                        >
                          {(settings?.dropdownItems?.proformaSentMethods || ["ایمیل", "واتس‌اپ", "تلگرام", "پست", "حضوری", "سایر"]).map((m) => (
                            <option key={m} value={m}>{m}</option>
                          ))}
                        </select>
                      </div>

                      {sentMethodType === "سایر" && (
                        <div className="space-y-1.5">
                          <label className="text-xs font-semibold text-slate-600">توضیح طریقه ارسال *</label>
                          <input
                            type="text"
                            value={customSentMethod}
                            onChange={(e) => setCustomSentMethod(e.target.value)}
                            placeholder="مثلاً: بورد پروژه، اتوماسیون اداری و..."
                            className="w-full border border-slate-200 rounded-lg px-3 py-2 text-xs focus:ring-2 focus:ring-sky-500/20 focus:border-sky-500 outline-none text-right"
                            required
                          />
                        </div>
                      )}
                    </div>

                    <div className="space-y-1.5 relative">
                      <label className="text-xs font-semibold text-slate-600">ارسال شده برای چه شخص یا اشخاصی؟ (مشتریان حقیقی) *</label>
                      
                      <div className="flex flex-wrap gap-1 p-1.5 border border-slate-200 rounded-lg bg-slate-50 min-h-[36px]">
                        {selectedSentRecipients.length === 0 ? (
                          <span className="text-slate-400 text-[10px] self-center">هیچ شخصی انتخاب نشده است</span>
                        ) : (
                          selectedSentRecipients.map(name => (
                            <span key={name} className="inline-flex items-center gap-1 bg-sky-50 text-sky-700 border border-sky-150 px-2 py-0.5 rounded-full text-[10px] font-medium">
                              {name}
                              <button
                                type="button"
                                onClick={() => setSelectedSentRecipients(prev => prev.filter(n => n !== name))}
                                className="hover:bg-sky-200 text-sky-500 hover:text-sky-800 rounded-full p-0.5 transition"
                              >
                                <X size={10} />
                              </button>
                            </span>
                          ))
                        )}
                      </div>
                      
                      <div className="mt-1 flex gap-1.5 items-center w-full min-w-0">
                        {/*
                          Closing on blur is safe because the list below
                          swallows its own mousedown, so the click that picks
                          somebody lands before the field loses focus — the
                          classic ordering bug that would otherwise make every
                          selection do nothing.
                        */}
                        <div className="relative flex-1 min-w-0">
                          <input
                            type="text"
                            value={recipientPicker.term}
                            onChange={(e) => {
                              recipientPicker.setTerm(e.target.value);
                              setRecipientListOpen(true);
                            }}
                            onFocus={() => setRecipientListOpen(true)}
                            onBlur={() => setRecipientListOpen(false)}
                            placeholder="جستجوی نام شخص (مشتری حقیقی)..."
                            className="w-full border border-slate-200 rounded-lg pr-8 pl-3 py-1.5 text-[11px] focus:ring-2 focus:ring-sky-500/20 focus:border-sky-500 outline-none text-right"
                          />
                          <div className="absolute right-2.5 top-2 text-slate-400">
                            <Search size={12} />
                          </div>
                          
                          {recipientListOpen && (
                          <div
                            className="absolute z-10 w-full mt-1 bg-white border border-slate-200 rounded-lg shadow-lg max-h-32 overflow-y-auto"
                            onMouseDown={(e) => e.preventDefault()}
                          >
                            {(() => {
                              // Scoped and searched by the server, plus the buyer
                              // themselves when the buyer is a person; see
                              // recipientOptions.
                              const filtered = recipientOptions;

                              // Three different situations, and one message used
                              // to cover all of them.
                              if (!recipientOwnerId) {
                                return <div className="p-2 text-[10px] text-slate-400 text-center">ابتدا کارفرما را انتخاب کنید.</div>;
                              }
                              if (recipientPicker.loading) {
                                return <div className="p-2 text-[10px] text-slate-400 text-center">در حال جستجو…</div>;
                              }
                              if (filtered.length === 0) {
                                return (
                                  <div className="p-2 text-[10px] text-slate-400 text-center">
                                    {recipientPicker.term
                                      ? 'مشتری حقیقی با این نام یافت نشد.'
                                      : 'هیچ مشتری حقیقی به این کارفرما متصل نشده است.'}
                                    {!recipientPicker.term && (
                                      <span className="block mt-0.5 text-slate-400">
                                        در فرم مشتری، بخش «تعریف ارتباط» می‌توانید اشخاص این کارفرما را تعریف کنید.
                                      </span>
                                    )}
                                  </div>
                                );
                              }
                              
                              return filtered.map(c => {
                                const fullName = recipientName(c);
                                const isSelected = selectedSentRecipients.includes(fullName);
                                
                                return (
                                  <button
                                    key={c.id}
                                    type="button"
                                    onClick={() => {
                                      if (isSelected) {
                                        setSelectedSentRecipients(prev => prev.filter(n => n !== fullName));
                                      } else {
                                        setSelectedSentRecipients(prev => [...prev, fullName]);
                                      }
                                      recipientPicker.setTerm("");
                                      // Asked for: the list goes away once
                                      // somebody has been chosen. Typing again
                                      // brings it back for the next one.
                                      setRecipientListOpen(false);
                                    }}
                                    className={`w-full text-right px-3 py-1.5 text-[11px] transition flex items-center justify-between hover:bg-slate-50 ${
                                      isSelected ? "bg-sky-50/50 text-sky-700 font-semibold" : "text-slate-700"
                                    }`}
                                  >
                                    <span>{fullName}</span>
                                    {isSelected && <Check size={10} className="text-sky-600" />}
                                  </button>
                                );
                              });
                            })()}
                          </div>
                          )}
                        </div>
                        {addCustomer && (
                          <><button
                            type="button"
                            onClick={() => {
                              setIsQuickAddingSentRecipient(true);
                              setQuickAddType("customer");
                            }}
                            className="px-2 py-1.5 text-violet-600 hover:text-violet-700 bg-violet-50 hover:bg-violet-100 rounded-lg border border-violet-200 hover:border-violet-300 transition shrink-0 flex items-center justify-center font-bold"
                            title="تعریف سریع مخاطب حقیقی جدید"
                          >
                            <Plus size={14} />
                          </button>{(recipientPicker.matches as unknown as Customer[]).filter((c) => selectedSentRecipients.includes(recipientName(c))).map((c) => <CustomerEditButton key={c.id} customerId={c.id} name={recipientName(c)} settings={settings} onSaved={(row) => { recipientPicker.include(row); setSelectedSentRecipients((prev) => prev.map((n) => n === recipientName(c) ? recipientName(row as unknown as Customer) : n)); }} />)}</>
                        )}
                      </div>
                    </div>
                  </div>
                )}
                {/*
                  The currency and the rate it is priced at, stacked.

                  They were two cells of the same grid row, so with the sending
                  panel above them the rate landed directly under the list of
                  recipients — which is where it was reported. The rate is a
                  property of the currency, so it belongs under it.
                */}
                <div className="space-y-3">
                {/* Currency Selection */}
                <div className="space-y-1.5">
                  <label htmlFor="proforma-currency" className="text-xs font-semibold text-slate-500">
                    {renderFieldLabelWithAsterisk(settings, 'proformas', 'currency', 'نوع ارز پیش‌فاکتور')}
                  </label>
                  <select
                    id="proforma-currency"
                    value={currency}
                    onChange={(e) =>
                      handleCurrencyChange(
                        e.target.value as Proforma["currency"],
                      )
                    }
                    className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-sky-500/20 focus:border-sky-500 outline-none text-right bg-white font-bold text-emerald-700 border-emerald-300"
                    required={isFieldRequired(settings, 'proformas', 'currency')}
                  >
                    <option value="ریال">ریال (IRR)</option>
                    <option value="دلار">دلار آمریکا (USD)</option>
                    <option value="یورو">یورو (EUR)</option>
                    <option value="درهم">درهم امارات (AED)</option>
                    <option value="یوان">یوان چین (CNY)</option>
                  </select>
                </div>
                {/* Historical Exchange Rate input */}
                {currency !== "ریال" && (
                  <div className="space-y-1.5 bg-amber-50/30 p-2 rounded-lg border border-amber-200/50">
                    <label htmlFor="proforma-exchange-rate" className="text-xs font-bold text-amber-800">
                      نرخ تسعیر مبنا (به ریال) *
                    </label>

                    <NumberField grouped
                      id="proforma-exchange-rate"
                      value={historicalExchangeRate || null}
                      onClear={() => setHistoricalExchangeRate(0)}
                      onChange={setHistoricalExchangeRate}
                      disabled={(() => {
                        if (!editingProforma) return false;
                        return (
                          getProformaOutcomeStatus(editingProforma) === "تأیید شده (برنده)" &&
                          (editingProforma.historicalExchangeRate || 0) > 0
                        );
                      })()}

                      placeholder="مثال: ۶۵۰۰۰۰"
                      className="w-full border border-amber-300 rounded-lg px-3 py-1.5 text-sm focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500 outline-none font-mono text-left bg-white"
                      required
                    />
                    <span className="text-[10px] text-amber-700 block leading-relaxed">
                      نرخ تسعیر مبنای این پیش‌فاکتور ارزی را وارد کنید. این نرخ
                      در تمام گزارش‌ها و محاسبات سود و زیان تسعیر مبنا قرار
                      خواهد گرفت.
                    </span>
                  </div>
                )}
                </div>
              </div>
              {/* Items multi-row block */}
              <div className="space-y-3">
                <div className="flex justify-between items-center pb-2 border-b border-slate-100 flex-wrap gap-3">
                  <h4 className="font-bold text-xs text-slate-700">
                    اقلام پیشنهاد تجهیزات ابزاردقیق
                  </h4>
                  <div className="flex flex-wrap items-center gap-3">
                    <label className="flex items-center gap-1.5 cursor-pointer select-none text-xs font-bold text-slate-600 bg-slate-100 hover:bg-slate-200/80 px-2.5 py-1.5 rounded-lg border border-slate-200 transition">
                      <input
                        type="checkbox"
                        checked={isEqualDelivery}
                        onChange={(e) =>
                          handleToggleEqualDelivery(e.target.checked)
                        }
                        className="rounded border-slate-300 text-sky-500 focus:ring-sky-500 w-4 h-4 cursor-pointer"
                      />
                      {/*
                        One switch for both, because it answers one question —
                        «do these lines share their terms?» — and a second
                        checkbox beside it would let somebody set uniform
                        delivery with per-row payment, which no quotation here
                        has ever needed and which doubles the states this form
                        can be in.
                      */}
                      <span>زمان تحویل و نحوه پرداخت یکسان برای همه ردیف‌ها</span>
                    </label>
                    <button
                      type="button"
                      onClick={() => setShowAdvisor(true)}
                      className="px-3 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-600 rounded-lg text-xs font-semibold flex items-center gap-1 transition border border-indigo-100"
                      title="درخواست مشتری را بدهید تا اقلام مناسب پیشنهاد شود"
                    >
                      <Bot size={14} />
                      راهنمای هوش مصنوعی
                    </button>
                    {/*
                      «افزودن ردیف کالا» used to live here and always appended
                      to the **end**, so a line wanted in the middle of a
                      document could only be added at the bottom with no way to
                      move it. The «+» is on each row now, beside the copy and
                      the delete — the three things a person does to a line, in
                      one place. This stays for the one case a row cannot
                      answer: a document with no rows has no «+» to press, and
                      a form that is a dead end on every new quotation is a
                      worse fault than the button it replaced.
                    */}
                    {items.length === 0 && (
                      <button
                        type="button"
                        onClick={handleAddItemLine}
                        id="proforma-item-add-first"
                        className="px-3 py-1.5 bg-sky-50 hover:bg-sky-100 text-sky-600 rounded-lg text-xs font-semibold flex items-center gap-1 transition"
                      >
                        <PlusCircle size={14} />
                        افزودن اولین ردیف
                      </button>
                    )}
                  </div>
                </div>

                {isEqualDelivery && items.length > 0 && (
                  <div className="bg-sky-50/50 p-4 rounded-xl border border-sky-100/80 space-y-2 text-right">
                    <span className="text-[11px] font-extrabold text-sky-800 block">
                      ⏱️ تعیین زمان تحویل کلیه اقلام پیش‌فاکتور (یکسان برای همه
                      ردیف‌ها):
                    </span>
                    <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                      {/* Field 1: Numerical Range */}
                      <div className="space-y-1">
                        <label className="text-[10px] font-bold text-slate-500 block">
                          بازه عددی
                        </label>
                        {/*
                          `??`, not `||`.
                          A stored empty string is what you have the instant
                          you press backspace to replace «۳-۴» with «۲-۳», and
                          `|| "۳-۴"` re-rendered the default over it — so the
                          box snapped back on every keystroke that emptied it
                          and the value could not be changed by typing at all.
                          Only an absent value falls back to the default.
                        */}
                        <input
                          type="text"
                          required={items[0]?.deliveryUnit !== DELIVERY_READY_UNIT}
                          disabled={items[0]?.deliveryUnit === DELIVERY_READY_UNIT}
                          value={items[0]?.deliveryUnit === DELIVERY_READY_UNIT
                            ? "—"
                            : items[0]?.deliveryRange ?? "۳-۴"}
                          onChange={(e) =>
                            handleItemDeliveryFieldChange(
                              0,
                              "deliveryRange",
                              e.target.value,
                            )
                          }
                          placeholder="مثال: ۳-۴"
                          className="w-full border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs text-center font-bold bg-white focus:ring-1 focus:ring-sky-500 focus:border-sky-500 outline-none disabled:bg-slate-100 disabled:text-slate-400 disabled:cursor-not-allowed"
                        />
                      </div>

                      {/* Field 2: Unit */}
                      <div className="space-y-1">
                        <label className="text-[10px] font-bold text-slate-500 block">
                          واحد زمانی
                        </label>
                        <select
                          value={items[0]?.deliveryUnit || "هفته"}
                          onChange={(e) =>
                            handleItemDeliveryFieldChange(
                              0,
                              "deliveryUnit",
                              e.target.value,
                            )
                          }
                          className="w-full border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs text-center font-bold bg-white focus:ring-1 focus:ring-sky-500 focus:border-sky-500 outline-none"
                        >
                          <option value="روز">روز</option>
                          <option value="هفته">هفته</option>
                          <option value="ماه">ماه</option>
                          {/*
                            Goods on the shelf. Not a length of time at all, which
                            is why the range and the type of days beside it stand
                            down when it is chosen — `deliveryPhrase` does not read
                            them, and offering boxes whose answers are dropped is
                            worse than not offering them.
                          */}
                          <option value={DELIVERY_READY_UNIT}>{DELIVERY_READY_UNIT}</option>
                        </select>
                      </div>

                      {/* Field 3: Type */}
                      <div className="space-y-1">
                        <label className="text-[10px] font-bold text-slate-500 block">
                          نوع روزها
                        </label>
                        <select
                          disabled={items[0]?.deliveryUnit === DELIVERY_READY_UNIT}
                          value={items[0]?.deliveryType || "کاری"}
                          onChange={(e) =>
                            handleItemDeliveryFieldChange(
                              0,
                              "deliveryType",
                              e.target.value,
                            )
                          }
                          className="w-full border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs text-center font-bold bg-white focus:ring-1 focus:ring-sky-500 focus:border-sky-500 outline-none"
                        >
                          <option value="کاری">کاری</option>
                          <option value="تقویمی">تقویمی</option>
                        </select>
                      </div>

                      {/* Field 4: Text postfix */}
                      <div className="space-y-1 col-span-1">
                        <label className="text-[10px] font-bold text-slate-500 block">
                          توضیح تکمیلی پس‌وند
                        </label>
                        <input
                          type="text"
                          required
                          value={
                            items[0]?.deliveryPostfix ??
                            "پس از تایید پیش فاکتور و دریافت پیش پرداخت"
                          }
                          onChange={(e) =>
                            handleItemDeliveryFieldChange(
                              0,
                              "deliveryPostfix",
                              e.target.value,
                            )
                          }
                          placeholder="توضیح تکمیلی..."
                          className="w-full border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs bg-white focus:ring-1 focus:ring-sky-500 focus:border-sky-500 outline-none text-right"
                        />
                      </div>

                      {/*
                        The payment terms, from the company's own list.

                        Required by default (`requiredFields.proformas.paymentTerm`,
                        checked per line in `handleSaveProforma`). Where the
                        company switches that off, «انتخاب نشده» is a real answer:
                        ready stock still prints «۱۰۰٪ کل مبلغ در زمان تحویل
                        کالا» when nothing is chosen — the rule that shipped
                        before this field existed — and ordinary goods print no
                        payment section at all, because an arrangement nobody
                        agreed to must not appear in a document that goes to a
                        customer.
                      */}
                      <div className="space-y-1 sm:col-span-2">
                        <label className="text-[10px] font-bold text-slate-500 block">
                          {renderFieldLabelWithAsterisk(settings, 'proformas', 'paymentTerm', 'نحوه پرداخت')}
                        </label>
                        <select
                          value={items[0]?.paymentTerm ?? ""}
                          onChange={(e) =>
                            handleItemDeliveryFieldChange(
                              0,
                              "paymentTerm",
                              e.target.value,
                            )
                          }
                          className="w-full border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs font-bold bg-white focus:ring-1 focus:ring-sky-500 focus:border-sky-500 outline-none text-right"
                        >
                          <option value="">انتخاب نشده</option>
                          {/* A stored term the list no longer holds is drawn, or the select shows «انتخاب نشده» over a value it still has. */}
                          {items[0]?.paymentTerm && !paymentTermOptions.includes(items[0].paymentTerm) && (
                            <option value={items[0].paymentTerm} disabled>{items[0].paymentTerm}</option>
                          )}
                          {paymentTermOptions.map((term) => (
                            <option key={term} value={term}>{term}</option>
                          ))}
                        </select>
                        {paymentTermOptions.length === 0 && (
                          <span className="text-[9px] text-amber-600 block">
                            فهرست «نحوه پرداخت» در تنظیمات خالی است.
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                )}
                {/* Grid headers */}
                {/*
                  Two lines, because the rows are: the goods span the whole
                  width and the figures share the grid underneath them.
                */}
                <div className="hidden md:block px-3 py-1 text-slate-400 font-bold text-[10px]">
                  <div className="pb-1">انتخاب کالا</div>
                  <div className="grid grid-cols-12 gap-3">
                    <div className="col-span-4 text-center">تعداد و واحد</div>
                    {proformaType !== "TECHNICAL" && (
                      <>
                        {/*
                          A rial price is ten digits and this cell also carries
                          the calculator button, so it keeps the widest of the
                          number columns — the one figure on the row nobody can
                          afford to misread.
                        */}
                        <div className="col-span-4 text-left">
                          بهای واحد ({currency})
                        </div>
                        <div className="col-span-3 text-left">
                          بهای کل ردیف ({currency})
                        </div>
                      </>
                    )}
                    <div className="col-span-1 text-center">حذف</div>
                  </div>
                </div>
                {/* Items rows */}
                {/*
                  One scrollbar on the form, not two.

                  The item rows had their own 400px window inside a modal that
                  already scrolls, so a long proforma meant scrolling a box
                  inside a box — and on a phone the inner one swallows the
                  gesture, leaving the page under it unreachable. The rows are
                  as tall as they are; the modal scrolls them.
                */}
                <div className="space-y-3 pl-1">
                  {items.map((item, idx) => (
                    <div
                      key={item.editorKey}
                      className="bg-slate-50 p-3 rounded-xl border border-slate-150 space-y-3"
                    >
                      {/*
                        Which row this is, in the document's own terms.

                        The printed page numbers every line and the outcome
                        modal, the purchase order and the delivery note all
                        refer to «ردیف ۳» — the form was the one screen where
                        the goods were an unnumbered stack, so checking a line
                        against the document a customer is holding meant
                        counting cards. Persian digits because this is a count
                        in prose and not an amount somebody copies out
                        (`formatMoney`'s rule, from the other side).
                      */}
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          data-item-row-number={idx + 1}
                          className="inline-flex items-center justify-center min-w-[1.5rem] h-6 px-1.5 rounded-lg bg-white border border-slate-200 text-[11px] font-bold text-slate-500"
                        >
                          {(idx + 1).toLocaleString("fa-IR")}
                        </span>
                        <span className="text-[10px] font-semibold text-slate-400">ردیف</span>
                        <label className="mr-auto flex items-center gap-2 text-xs font-medium text-slate-600">
                          کشور سازنده
                          <select
                            aria-label={`کشور سازنده ردیف ${idx + 1}`}
                            value={item.originCountryCode ?? ""}
                            onChange={(e) => handleItemFieldChange(idx, "originCountryCode", e.target.value || null)}
                            className="w-32 max-w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-800 focus:outline-none focus:ring-1 focus:ring-sky-500"
                          >
                            <option value="">نامشخص</option>
                            {ORIGIN_COUNTRIES.map(({ code, name }) => <option key={code} value={code}>{name}</option>)}
                          </select>
                        </label>
                      </div>
                      {/*
                        The goods first, across the whole row.

                        It used to be three twelfths of the line — a quarter of
                        the width, carrying the name, the code, the brand and
                        the SKU selector — so «شیر کنترل پنوماتیک ۴ اینچ کلاس
                        ۳۰۰» arrived as four visible characters and a scrollbar.
                        It is the longest text on the row and the one thing a
                        reader has to be certain of, and no twelfth-based column
                        was ever going to hold it; the figures below are short
                        and share the grid comfortably without it.
                      */}
                      <div className="space-y-2.5">
                        <div className="w-full min-w-0">
                          <div className="flex flex-col gap-2 w-full min-w-0">
                            <div className="flex gap-1.5 items-center w-full min-w-0">
                              {item.productName && (() => {
                                const flag = originFlag(item.originCountryCode);
                                return flag && <img src={flag.url} alt={flag.name} title={flag.name} width={20} height={14} className="h-3.5 w-5 shrink-0 rounded-sm border border-slate-200 object-cover" />;
                              })()}
                              {!item.productId ? (
                                <div className="flex-1 flex flex-col gap-1.5 w-full min-w-0">
                                  <input
                                    type="text"
                                    required
                                    value={item.productName}
                                    onChange={(e) => {
                                      const newItems = [...items];
                                      newItems[idx].productName =
                                        e.target.value;
                                      setItems(newItems);
                                    }}
                                    placeholder="نام کالا یا عنوان خدمات دستی..."
                                    className="w-full border border-sky-200 focus:border-sky-500 rounded-lg px-3 py-2 text-sm bg-white text-right"
                                  />
                                  <div className="grid grid-cols-2 gap-2 w-full">
                                    <input
                                      type="text"
                                      value={item.productCode || ""}
                                      onChange={(e) => {
                                        const newItems = [...items];
                                        newItems[idx].productCode =
                                          e.target.value;
                                        setItems(newItems);
                                      }}
                                      placeholder="کد کالا/خدمات (اختیاری)"
                                      className="w-full border border-slate-200 rounded-lg px-2 py-1 text-[10px] bg-white text-right font-mono"
                                    />
                                    <input
                                      type="text"
                                      value={item.brand || ""}
                                      onChange={(e) => {
                                        const newItems = [...items];
                                        newItems[idx].brand = e.target.value;
                                        setItems(newItems);
                                      }}
                                      placeholder="برند (اختیاری)"
                                      className="w-full border border-slate-200 rounded-lg px-2 py-1 text-[10px] bg-white text-right"
                                    />
                                  </div>
                                  {/*
                                    Which warehouse category this hand-typed
                                    line counts under on the dashboard's
                                    category figures. Without it every manual
                                    line reported as «سایر تجهیزات».
                                  */}
                                  <select
                                    data-manual-line-category
                                    value={item.category ?? ""}
                                    onChange={(e) => {
                                      const value = e.target.value;
                                      setItems((prev) => prev.map((it, i) =>
                                        i === idx ? { ...it, category: value || undefined } : it));
                                    }}
                                    className="w-full border border-slate-200 rounded-lg px-2 py-1 text-[10px] bg-white text-right"
                                    title="دسته‌بندی انبار این کالا"
                                  >
                                    <option value="">دسته‌بندی انبار (انتخاب نشده — سایر)</option>
                                    {manualCategoryOptions.map((option) => (
                                      <option key={option.value} value={option.value}>{option.label}</option>
                                    ))}
                                    {item.category && !manualCategoryOptions.some((o) => o.value === item.category) && (
                                      <option value={item.category} disabled>{item.category}</option>
                                    )}
                                  </select>
                                </div>
                              ) : (
                                <div className="flex-1 flex flex-col gap-2 min-w-0">
                                  <SearchableSelect
                                    wrapperClassName="w-full min-w-0"
                                    value={item.productId}
                                    onChange={(val) => handleItemProductChange(idx, val)}
                                    onSearchChange={productPicker.setTerm}
                                    loading={productPicker.loading}
                                    options={[
                                      { value: "", label: "-- انتخاب کالا --" },
                                      // A row's own product must stay selectable whatever is
                                      // being searched for: every row shares one options list,
                                      // so typing in one would otherwise blank the others.
                                      ...(item.productId && !products.some(p => p.id === item.productId)
                                        ? [{ value: item.productId, label: item.productName || item.productId }]
                                        : []),
                                      ...products.map((p) => {
                                        let stockText = "";
                                        const hasVariants = p.hasVariants || (p.variants && p.variants.length > 0);
                                        if (hasVariants && p.variants && p.variants.length > 0) {
                                            const totalStock = p.variants.reduce((acc, v) => {
                                                const s = Number(v.stockLevel);
                                                return acc + (isNaN(s) ? 0 : s);
                                            }, 0);
                                            const hasOrderVariant = p.variants.some(v => {
                                                const s = Number(v.stockLevel);
                                                return isNaN(s) || s === 0;
                                            });
                                            const hasInventoryVariant = p.variants.some(v => {
                                                const s = Number(v.stockLevel);
                                                return !isNaN(s) && s > 0;
                                            });
                                            
                                            if (hasInventoryVariant && hasOrderVariant) {
                                                stockText = ` | موجودی: ${totalStock} + تامین سفارشی`;
                                            } else if (hasInventoryVariant) {
                                                stockText = ` | موجودی: ${totalStock}`;
                                            } else {
                                                stockText = ` | تامین سفارشی`;
                                            }
                                        } else {
                                            const sLevel = Number(p.stockLevel) || 0;
                                            const effectiveST = sLevel === 0 ? "ORDER" : (p.supplyType || "INVENTORY");
                                            stockText = effectiveST === "INVENTORY" ? ` | موجودی: ${sLevel}` : " | تامین سفارشی";
                                        }
                                        return {
                                          value: p.id,
                                          label: productPickerLabel(p, stockText),
                                        };
                                      }),
                                    ]}
                                    placeholder="-- انتخاب کالا --"
                                    className="text-xs"
                                  />
                                  {item.productId && (products.find(p => p.id === item.productId)?.hasVariants || products.find(p => p.id === item.productId)?.features?.length) && (
                                    <div className="flex gap-2 items-center">
                                      {(() => {
                                        const prod = products.find((p) => p.id === item.productId);
                                        if (prod && prod.features && prod.features.length > 0) {
                                          return (
                                            <button
                                              type="button"
                                              onClick={() => {
                                                setShowConfigModal(idx);
                                                const currentVariant = item.variantId ? prod.variants?.find(v => v.id === item.variantId) : null;
                                                const initialSelections: Record<string, string[]> = {};
                                                
                                                if (currentVariant) {
                                                  for (const feature of prod.features) {
                                                    const val = currentVariant.attributes[feature.name];
                                                    if (val) initialSelections[feature.id] = [val];
                                                  }
                                                } else if (item.techSpecs) {
                                                  Object.assign(initialSelections, selectionsFromSpecText(prod.features, item.techSpecs));
                                                }
                                                setConfigSelections(initialSelections);
                                              }}
                                              className="shrink-0 text-[10px] bg-sky-50 text-sky-600 hover:bg-sky-100 px-2 py-1.5 rounded font-bold flex items-center gap-1 transition"
                                            >
                                              <Settings size={12} />
                                              کانفیگ کالا
                                            </button>
                                          );
                                        }
                                        return null;
                                      })()}
                                      {products.find(p => p.id === item.productId)?.hasVariants && (
                                          <select
                                            className="w-full border border-slate-200 rounded-lg px-2 py-1.5 text-[11px] bg-slate-50 focus:bg-white text-right outline-none focus:ring-1 focus:ring-sky-500"
                                            value={item.variantId || ""}
                                            onChange={(e) => handleItemVariantChange(idx, e.target.value)}
                                          >
                                            <option value="">-- انتخاب ترکیب مشخصات (SKU) --</option>
                                            {products.find(p => p.id === item.productId)?.variants?.map(v => (
                                              <option key={v.id} value={v.id}>
                                                {v.sku} - {Object.values(v.attributes).join(', ')} {(v.stockLevel || 0) > 0 ? `(موجودی: ${v.stockLevel})` : '(قابل سفارش)'}
                                              </option>
                                            ))}
                                          </select>
                                      )}
                                    </div>
                                  )}
                                </div>
                              )}

                              {/* Toggle between select and manual write */}
                              <button
                                type="button"
                                onClick={() => {
                                  const newItems = [...items];
                                  if (item.productId) {
                                    // Switch to Manual
                                    newItems[idx].productId = "";
                                    newItems[idx].productName = "";
                                    newItems[idx].productCode = "";
                                    newItems[idx].brand = "";
                                    // A cost read off the catalogue described
                                    // the product that just left the line, so it
                                    // goes with it. An answer somebody typed
                                    // stays — it was about this line.
                                    if (
                                      item.costSource === COST_SOURCES.PRICE_CALCULATOR
                                      || item.costSource === COST_SOURCES.PURCHASE_ORDER
                                      || item.costSource === COST_SOURCES.BACKFILL
                                    ) {
                                      newItems[idx].unitCost = null;
                                      newItems[idx].costSource = null;
                                    }
                                  } else {
                                    // Switch to Select from List
                                    const firstP = products[0];
                                    if (firstP) {
                                      newItems[idx].productId = firstP.id;
                                      newItems[idx].productName =
                                        firstP.displayName;
                                      newItems[idx].productCode = firstP.code;
                                      newItems[idx].brand = firstP.brand;
                                      newItems[idx].unitPriceRIYAL =
                                        getProductOrVariantPriceInProformaCurrency(firstP);
                                      Object.assign(newItems[idx], costPatchFor(firstP));
                                    }
                                  }
                                  setItems(newItems);
                                }}
                                className="px-2 py-1.5 text-[10px] text-sky-600 hover:text-sky-700 bg-sky-50 hover:bg-sky-100 border border-sky-150 rounded-lg font-bold shrink-0 transition"
                                title={
                                  item.productId
                                    ? "ثبت دستی نام کالا/خدمات"
                                    : "انتخاب کالا از کاتالوگ انبار"
                                }
                              >
                                {item.productId
                                  ? "✍️ ثبت دستی"
                                  : "📋 لیست کالا"}
                              </button>

                              {item.productId && addProduct && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setQuickAddProductIndex(idx);
                                    setQuickAddType("product");
                                  }}
                                  className="px-2 py-1.5 text-sky-600 hover:text-sky-700 bg-sky-50 hover:bg-sky-100 rounded-lg border border-sky-200 hover:border-sky-300 transition shrink-0 flex items-center justify-center font-bold"
                                  title="تعریف سریع کالای جدید"
                                >
                                  <Plus size={14} />
                                </button>
                              )}
                            </div>

                            {/* Additional row for item config */}
                            <div className="flex flex-wrap gap-3 mt-1 pt-1 border-t border-slate-100/50 w-full">
                              <div className="flex items-center gap-2">
                                <label className="text-[10px] text-slate-500">
                                  منبع تامین:
                                </label>

                                {(() => {
                                  const selectedProd = products.find(
                                    (p) => p.id === item.productId,
                                  );
                                  const isOrderOnly =
                                    selectedProd?.supplyType === "ORDER";
                                  return (
                                    <select
                                      value={item.supplyMethod || "INVENTORY"}
                                      onChange={(e) => {
                                        const newItems = [...items];
                                        newItems[idx].supplyMethod = e.target
                                          .value as any;
                                        if (e.target.value !== "ORDER") {
                                          const prod = products.find(
                                            (p) => p.id === item.productId,
                                          );
                                          let stockToCheck = undefined;
                                          if (prod && item.variantId) {
                                            const variant = prod.variants?.find(v => v.id === item.variantId);
                                            if (variant) stockToCheck = variant.stockLevel;
                                          } else if (prod) {
                                            stockToCheck = prod.stockLevel;
                                          }

                                          if (
                                            prod &&
                                            stockToCheck !== undefined &&
                                            newItems[idx].quantity > stockToCheck
                                          ) {
                                            const confirmQty = window.confirm(
                                              `موجودی کالا در انبار (${stockToCheck} ${prod.unit || "عدد"}) کمتر از تعداد درخواستی (${newItems[idx].quantity}) است.\nآیا می‌خواهید با وجود کسر موجودی، مقدار درخواستی ثبت شود؟`,
                                            );
                                            if (!confirmQty) {
                                              newItems[idx].quantity = stockToCheck;
                                            }
                                          }
                                        }
                                        setItems(newItems);
                                      }}
                                      className="border border-slate-200 rounded-md px-1.5 py-1 text-[10px] bg-white focus:outline-none focus:ring-1 focus:ring-sky-500"
                                    >
                                      {!isOrderOnly && (
                                        <option value="INVENTORY">
                                          از انبار
                                        </option>
                                      )}
                                      <option value="ORDER">
                                        سفارش خارجی (قابل سفارش)
                                      </option>
                                      <option value="NONE">
                                        بدون نیاز به تامین (خدمات پس از فروش)
                                      </option>
                                    </select>
                                  );
                                })()}
                              </div>

                              <div className="flex items-center gap-2 border-r pr-3 border-slate-200">
                                <label className="text-[10px] text-slate-500">
                                  تگ نامبر:
                                </label>
                                <textarea
                                  rows={3}
                                  dir="ltr"
                                  aria-label="تگ نامبرهای ردیف پیش‌فاکتور"
                                  maxLength={MAX_TAG_NUMBERS_LENGTH}
                                  value={item.tagNumber || ""}
                                  onChange={(e) => {
                                    const newItems = [...items];
                                    newItems[idx].tagNumber = e.target.value;
                                    setItems(newItems);
                                  }}
                                  placeholder={"PIT-101\nPIT-102\nPIT-103"}
                                  className="w-full min-w-[220px] min-h-[80px] resize-y border border-slate-200 rounded-md px-2 py-1.5 text-xs bg-white focus:outline-none focus:ring-1 focus:ring-sky-500 font-mono text-left leading-relaxed"
                                />
                              </div>
                            </div>
                          </div>
                        </div>
                        <div className="grid grid-cols-2 md:grid-cols-12 gap-3 items-start">
                        {/* Quantity and its unit */}
                        <div className="col-span-1 md:col-span-4 flex flex-col gap-1">
                          <label className="text-[10px] font-bold text-slate-400 md:hidden block">
                            تعداد و واحد *
                          </label>
                          <div className="flex items-center gap-1.5">
                            <input
                              type="number"
                              min={1}
                              required
                              value={item.quantity}
                              onChange={(e) =>
                                handleItemFieldChange(
                                  idx,
                                  "quantity",
                                  Number(e.target.value),
                                )
                              }
                              className="w-full min-w-0 flex-1 border border-slate-200 rounded-lg px-2 py-1.5 text-xs font-mono text-center bg-white"
                            />
                            {/* The unit the line is quoted in — «عدد», «متر»,
                                «ست» … — from the settings list. It is stored on
                                the line, so the document keeps what it was
                                quoted in even if the catalogue changes later. */}
                            <select
                              value={item.unit || defaultUnitFor()}
                              onChange={(e) =>
                                handleItemFieldChange(idx, "unit", e.target.value)
                              }
                              title="واحد شمارش"
                              className="w-20 shrink-0 border border-slate-200 rounded-lg px-1 py-1.5 text-xs bg-white text-center"
                            >
                              {/* A line saved under a unit later removed from
                                  the settings list still shows its own. */}
                              {(unitOptions.includes(item.unit || "")
                                ? unitOptions
                                : [...(item.unit ? [item.unit] : []), ...unitOptions]
                              ).map((u) => (
                                <option key={u} value={u}>{u}</option>
                              ))}
                            </select>
                          </div>
                        </div>
                        {proformaType !== "TECHNICAL" && (
                          <>
                            {/* Unit Price */}
                            <div className="col-span-1 md:col-span-4 flex flex-col gap-1">
                              <label className="text-[10px] font-bold text-slate-400 md:hidden block">
                                بهای واحد ({currency}) *
                              </label>
                              <div className="flex items-center gap-1">
                                {/*
                                  A text field, so the whole figure is visible:
                                  a number input reserves room for its spinner
                                  arrows, which on a ten-digit rial price is the
                                  difference between reading it and guessing at
                                  it. It also lets a decimal be typed — see
                                  `src/utils/numberInput.ts`.
                                */}
                                <NumberField
                                  grouped
                                  min={0}
                                  value={item.unitPriceRIYAL}
                                  onChange={(value) =>
                                    handleItemFieldChange(idx, "unitPriceRIYAL", value)
                                  }
                                  className="w-full min-w-0 border border-slate-200 rounded-lg px-2 py-1.5 text-xs font-mono text-left bg-white"
                                />
                                {/*
                                  Gated on `costs` alone, not on the catalogue.
                                  The calculator is a breakdown of what the item
                                  cost, so for a user who may not see costs it
                                  would open on a row of zeros — but a **manual**
                                  line needs it most: goods quoted all-in or
                                  bought locally have no catalogue record to
                                  inherit a price from, so the person was left
                                  working the margin out on paper and typing the
                                  answer. It opens empty for those and its
                                  MANUAL mode is exactly that case.
                                */}
                                {showCosts && (
                                  <button
                                    type="button"
                                    onClick={() => setCalcModalItemIdx(idx)}
                                    className="p-1.5 text-sky-600 hover:bg-sky-50 hover:text-sky-700 rounded-lg transition-colors flex items-center justify-center flex-shrink-0 border border-sky-100 bg-white"
                                    title="محاسبه‌گر قیمت فروش"
                                  >
                                    <Calculator size={13} />
                                  </button>
                                )}
                                {/*
                                  Publishing a typed price is deliberate, and now
                                  visible. Without it nothing said that the
                                  calculator writes back to the catalogue and
                                  typing here does not — see
                                  `publishPriceToWarehouse`. Not gated on
                                  `showCosts`: a sale price is what the company
                                  charges, and the warehouse needs it.
                                */}
                                {item.productId && (!item.variantId || showCosts) && (
                                  <button
                                    type="button"
                                    onClick={() => publishPriceToWarehouse(idx)}
                                    className={`p-1.5 rounded-lg transition-colors flex items-center justify-center flex-shrink-0 border bg-white ${
                                      publishedPriceIdx === idx
                                        ? 'text-emerald-600 border-emerald-200'
                                        : 'text-slate-500 hover:bg-slate-50 hover:text-slate-700 border-slate-200'
                                    }`}
                                    title={item.variantId
                                      ? "ثبت بهای تمام‌شده این ردیف به‌عنوان قیمت تمام‌شده SKU در انبار"
                                      : "ثبت این قیمت به‌عنوان قیمت فروش کالا در انبار"}
                                  >
                                    {publishedPriceIdx === idx
                                      ? <CheckCircle2 size={13} />
                                      : <Warehouse size={13} />}
                                  </button>
                                )}
                              </div>
                            </div>
                            {/* Total price for line */}
                            <div className="col-span-1 md:col-span-3 flex flex-col justify-center text-left px-2">
                              <label className="text-[10px] font-bold text-slate-400 md:hidden block text-right">
                                بهای کل ردیف
                              </label>
                              <div className="font-mono font-bold text-xs text-slate-700 py-1.5 text-left md:text-left">
                                {formatMoney(item.quantity * item.unitPriceRIYAL)}{" "}
                                {currency}
                                {currency !== "ریال" && documentExchangeRate > 0 && (
                                  <small className="mt-0.5 block text-[10px] font-normal text-slate-500">
                                    {formatRialEquivalent(item.quantity * item.unitPriceRIYAL, documentExchangeRate)}
                                  </small>
                                )}
                              </div>
                            </div>
                          </>
                        )}
                        {/* Copy and remove, on the line they act on. */}
                        <div className="col-span-1 md:col-span-1 flex flex-col justify-end md:justify-center items-center gap-1">
                          <label className="text-[10px] font-bold text-slate-400 md:hidden block select-none">
                            &nbsp;
                          </label>
                          {/*
                            A *new* line below this one — not a copy, which is
                            the button beside it and says so. Round, because it
                            is the one control on the row that adds rather than
                            acting on what is already there.
                          */}
                          <button
                            type="button"
                            onClick={() => handleInsertItemLine(idx)}
                            title="افزودن ردیف جدید زیر این ردیف"
                            id={`proforma-item-insert-${idx}`}
                            className="w-full md:w-auto py-1.5 md:py-1 px-3 md:px-1 text-slate-400 hover:text-emerald-600 hover:bg-emerald-50 md:hover:bg-white rounded-lg md:rounded-full border border-slate-200 md:border-0 flex items-center justify-center gap-1 transition text-xs font-semibold"
                          >
                            <PlusCircle size={16} />
                            <span className="md:hidden">ردیف جدید</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDuplicateItemLine(idx)}
                            title="کپی این ردیف"
                            id={`proforma-item-copy-${idx}`}
                            className="w-full md:w-auto py-1.5 md:py-1 px-3 md:px-1 text-slate-400 hover:text-sky-600 hover:bg-sky-50 md:hover:bg-white rounded-lg md:rounded border border-slate-200 md:border-0 flex items-center justify-center gap-1 transition text-xs font-semibold"
                          >
                            <Copy size={15} />
                            <span className="md:hidden">کپی ردیف</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRemoveItemLine(idx)}
                            className="w-full md:w-auto py-1.5 md:py-1 px-3 md:px-1 text-slate-400 hover:text-red-500 hover:bg-red-50 md:hover:bg-white rounded-lg md:rounded border border-slate-200 md:border-0 flex items-center justify-center gap-1 transition text-xs font-semibold"
                            disabled={items.length === 1}
                          >
                            <MinusCircle size={16} />
                            <span className="md:hidden">حذف</span>
                          </button>
                        </div>
                        </div>
                      </div>
                      {/*
                        Every line's cost, on its own row.

                        The grid above is full, and this needs three controls
                        rather than one: the figure, an explicit "there isn't
                        one", and what the margin comes out at. A line saved
                        without any of them is refused — an uncosted sale reads
                        as pure profit in the customer ranking, which is the
                        expensive kind of wrong.
                      */}
                      {proformaType !== "TECHNICAL" && showCosts && (() => {
                        const noCost = item.costSource === COST_SOURCES.NONE;
                        const missing = lineNeedsCost(item);
                        const cost = Number(item.unitCost ?? 0);
                        const revenue = item.quantity * item.unitPriceRIYAL;
                        const margin = revenue > 0
                          ? Math.round(((revenue - cost * item.quantity) / revenue) * 1000) / 10
                          : null;

                        return (
                          <div
                            className={`flex flex-wrap items-center gap-2 rounded-lg border px-2.5 py-2 ${
                              missing
                                ? "border-amber-300 bg-amber-50/70"
                                : "border-slate-200 bg-slate-50/70"
                            }`}
                          >
                            <label className="text-[10px] font-bold text-slate-500 shrink-0">
                              بهای تمام‌شده واحد ({currency})
                              <span className="text-rose-500"> *</span>
                            </label>
                            <NumberField grouped
                              min={0}
                              value={noCost ? null : item.unitCost}
                              disabled={noCost}
                              placeholder={noCost ? "—" : "وارد کنید"}
                              onClear={() => setItemCost(idx, { unitCost: null, costSource: null })}
                              onChange={(unitCost) => setItemCost(idx, { unitCost, costSource: COST_SOURCES.MANUAL })}
                              className="w-32 border border-slate-200 rounded-lg px-2 py-1 text-xs font-mono text-left bg-white disabled:bg-slate-100 disabled:text-slate-400"
                            />

                            <label className="flex items-center gap-1 text-[10px] font-bold text-slate-500 cursor-pointer select-none">
                              <input
                                type="checkbox"
                                checked={noCost}
                                onChange={(e) =>
                                  setItemCost(idx, e.target.checked
                                    ? { unitCost: 0, costSource: COST_SOURCES.NONE }
                                    : { unitCost: null, costSource: null })
                                }
                                className="accent-slate-500"
                              />
                              بدون بهای تمام‌شده
                            </label>

                            {item.costSource && (
                              <span className="text-[10px] text-slate-400">
                                ({COST_SOURCE_LABELS[item.costSource]})
                              </span>
                            )}

                            {!missing && !noCost && margin !== null && (
                              <span
                                className={`text-[10px] font-bold font-mono mr-auto ${
                                  margin < 0 ? "text-rose-600" : "text-emerald-600"
                                }`}
                              >
                                حاشیه سود قبل از ارزش افزوده: {margin}%
                              </span>
                            )}

                            {missing && (
                              <span className="text-[10px] font-bold text-amber-700 mr-auto">
                                برای ذخیره، بهای تمام‌شده این ردیف را مشخص کنید.
                              </span>
                            )}
                          </div>
                        );
                      })()}

                      {/* Technical specifications manual input */}
                      <div className="space-y-1">
                        <div className="flex justify-between items-center">
                          <label className="text-[10px] font-bold text-slate-400 block">
                            مشخصات فنی و توضیحات اختصاصی ردیف (مثال: سایز،
                            متریال، سیگنال خروجی و ...)
                          </label>

                        </div>
                        {/*
                          Plain text with markers, not stored HTML: the
                          configurator reads this field line by line, and it is
                          interpolated into the printed document — where
                          `renderRichText` escapes it first, which also closes
                          the hole a stray «<» in a tolerance used to open.
                        */}
                        <RichTextField
                          /*
                            Twelve lines, not two. A line's specification here
                            is routinely a dozen features — size, pressure
                            class, body material, output — and a two-row window
                            onto it meant checking the last one blind. The box
                            grows past this to fit what is in it, so a longer
                            paste is not hidden behind an inner scrollbar
                            either; this is the floor.
                          */
                          rows={12}
                          lineDirections
                          uploadSpecImages={uploadSpecificationImages}
                          value={item.techSpecs || ""}
                          onChange={(next) =>
                            setItems((current) => current.map((row) =>
                              row.editorKey === item.editorKey ? { ...row, techSpecs: next } : row,
                            ))
                          }
                          placeholder="مثال: سایز: ۲ اینچ، کلاس فشاری: PN16، متریال بدنه: WCB، خروجی: 4-20mA..."
                          className="w-full border border-slate-200 rounded-lg px-3 py-1.5 text-xs focus:ring-1 focus:ring-sky-500 focus:border-sky-500 outline-none bg-white leading-relaxed"
                        />
                        {/* Deviation from the customer's request — printed on
                            the Technical Deviation List when ticked. */}
                        <ProformaDeviationFields
                          rowIndex={idx}
                          value={item}
                          onChange={(next) => {
                            const newItems = items.map((row, i) => (i === idx ? { ...row, ...next } : row));
                            setItems(newItems);
                            // The compliance sentence follows the answer, and only
                            // when it changes — so a deleted one stays deleted.
                            if (hasDeviations(items) !== hasDeviations(newItems)) {
                              setNotes((prev) => setNoDeviationStatement(prev, !hasDeviations(newItems)));
                            }
                          }}
                        />
                      </div>
                      {/* Product Image Selection */}
                      {(() => {
                        const prod = products.find(
                          (p) => p.id === item.productId,
                        );
                        if (prod && prod.images && prod.images.length > 0) {
                          return (
                            <div className="space-y-1 bg-white p-2 rounded-lg border border-slate-200 mt-2">
                              <label className="text-[10px] font-bold text-slate-500 block">
                                تصویر انتخابی برای این ردیف در پیش‌فاکتور:
                              </label>
                              <div className="flex flex-wrap gap-2 items-center mt-1">
                                {prod.images.map((img, imgIdx) => {
                                  const isSelected =
                                    item.selectedImage === img ||
                                    (!item.selectedImage && imgIdx === 0);
                                  return (
                                    <button
                                      type="button"
                                      key={imgIdx}
                                      onClick={() =>
                                        handleItemFieldChange(
                                          idx,
                                          "selectedImage",
                                          img,
                                        )
                                      }
                                      className={`relative w-10 h-10 rounded-md border-2 overflow-hidden bg-slate-50 transition-all shrink-0 ${
                                        isSelected
                                          ? "border-sky-500 ring-2 ring-sky-500/20 scale-105 shadow-sm"
                                          : "border-slate-200 hover:border-slate-400"
                                      }`}
                                    >
                                      <img
                                        src={img}
                                        alt={`Product image ${imgIdx + 1}`}
                                        className="w-full h-full object-cover"
                                        referrerPolicy="no-referrer"
                                      />
                                    </button>
                                  );
                                })}
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleItemFieldChange(
                                      idx,
                                      "selectedImage",
                                      "none",
                                    )
                                  }
                                  className={`px-2 py-1 text-[9px] rounded border font-medium transition shrink-0 ${
                                    item.selectedImage === "none"
                                      ? "border-red-500 bg-red-50 text-red-700 font-bold"
                                      : "border-slate-200 hover:border-slate-300 text-slate-500"
                                  }`}
                                >
                                  عدم نمایش تصویر
                                </button>
                                {renderItemImageUpload(idx, item)}
                              </div>
                            </div>
                          );
                        }

                        /*
                         * A line typed by hand, or one whose product has no
                         * picture. It used to get nothing at all here — the
                         * whole control appeared only for a catalogue product
                         * with images — so a manual line could never be
                         * illustrated, even though the printed document has a
                         * column for it.
                         */
                        return (
                          <div className="space-y-1 bg-white p-2 rounded-lg border border-slate-200 mt-2">
                            <label className="text-[10px] font-bold text-slate-500 block">
                              تصویر این ردیف در پیش‌فاکتور:
                            </label>
                            <div className="flex flex-wrap gap-2 items-center mt-1">
                              {item.selectedImage && item.selectedImage !== "none" && (
                                <img
                                  src={item.selectedImage}
                                  alt=""
                                  className="w-10 h-10 rounded-md border-2 border-sky-500 object-cover shrink-0"
                                  referrerPolicy="no-referrer"
                                />
                              )}
                              {renderItemImageUpload(idx, item)}
                              {item.selectedImage && item.selectedImage !== "none" && (
                                <button
                                  type="button"
                                  onClick={() => handleItemFieldChange(idx, "selectedImage", "none")}
                                  className="px-2 py-1 text-[9px] rounded border border-slate-200 hover:border-slate-300 text-slate-500 font-medium transition shrink-0"
                                >
                                  حذف تصویر
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })()}

                      {/* Delivery Time Fields (4 inputs side-by-side) */}
                      {!isEqualDelivery && (
                        <div className="bg-sky-50/40 p-3 rounded-lg border border-sky-100 space-y-2 mt-2 text-right">
                          <span className="text-[10px] font-extrabold text-sky-700 block">
                            ⏱️ تعیین زمان تحویل ردیف {idx + 1}:
                          </span>
                          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                            {/* Field 1: Numerical Range */}
                            <div className="space-y-1">
                              <label className="text-[9px] font-bold text-slate-500 block">
                                بازه عددی
                              </label>
                              <input
                                type="text"
                                required={item.deliveryUnit !== DELIVERY_READY_UNIT}
                                disabled={item.deliveryUnit === DELIVERY_READY_UNIT}
                                value={item.deliveryUnit === DELIVERY_READY_UNIT
                                  ? "—"
                                  : item.deliveryRange ?? "۳-۴"}
                                onChange={(e) =>
                                  handleItemDeliveryFieldChange(
                                    idx,
                                    "deliveryRange",
                                    e.target.value,
                                  )
                                }
                                placeholder="مثال: ۳-۴"
                                className="w-full border border-slate-200 rounded-lg px-2 py-1.5 text-xs text-center font-bold bg-white focus:ring-1 focus:ring-sky-500 focus:border-sky-500 outline-none disabled:bg-slate-100 disabled:text-slate-400 disabled:cursor-not-allowed"
                              />
                            </div>

                            {/* Field 2: Unit */}
                            <div className="space-y-1">
                              <label className="text-[9px] font-bold text-slate-500 block">
                                واحد زمانی
                              </label>
                              <select
                                value={item.deliveryUnit || "هفته"}
                                onChange={(e) =>
                                  handleItemDeliveryFieldChange(
                                    idx,
                                    "deliveryUnit",
                                    e.target.value,
                                  )
                                }
                                className="w-full border border-slate-200 rounded-lg px-2 py-1.5 text-xs text-center font-bold bg-white focus:ring-1 focus:ring-sky-500 focus:border-sky-500 outline-none"
                              >
                                <option value="روز">روز</option>
                                <option value="هفته">هفته</option>
                                <option value="ماه">ماه</option>
                                {/*
                                  Goods on the shelf. Not a length of time at all, which
                                  is why the range and the type of days beside it stand
                                  down when it is chosen — `deliveryPhrase` does not read
                                  them, and offering boxes whose answers are dropped is
                                  worse than not offering them.
                                */}
                                <option value={DELIVERY_READY_UNIT}>{DELIVERY_READY_UNIT}</option>
                              </select>
                            </div>

                            {/* Field 3: Type */}
                            <div className="space-y-1">
                              <label className="text-[9px] font-bold text-slate-500 block">
                                نوع روزها
                              </label>
                              <select
                                disabled={item.deliveryUnit === DELIVERY_READY_UNIT}
                                value={item.deliveryType || "کاری"}
                                onChange={(e) =>
                                  handleItemDeliveryFieldChange(
                                    idx,
                                    "deliveryType",
                                    e.target.value,
                                  )
                                }
                                className="w-full border border-slate-200 rounded-lg px-2 py-1.5 text-xs text-center font-bold bg-white focus:ring-1 focus:ring-sky-500 focus:border-sky-500 outline-none"
                              >
                                <option value="کاری">کاری</option>
                                <option value="تقویمی">تقویمی</option>
                              </select>
                            </div>

                            {/* Field 4: Text postfix */}
                            <div className="space-y-1 col-span-1">
                              <label className="text-[9px] font-bold text-slate-500 block">
                                توضیح تکمیلی پس‌وند
                              </label>
                              <input
                                type="text"
                                required
                                value={
                                  item.deliveryPostfix ??
                                  "پس از تایید پیش فاکتور و دریافت پیش پرداخت"
                                }
                                onChange={(e) =>
                                  handleItemDeliveryFieldChange(
                                    idx,
                                    "deliveryPostfix",
                                    e.target.value,
                                  )
                                }
                                placeholder="توضیح تکمیلی..."
                                className="w-full border border-slate-200 rounded-lg px-2 py-1.5 text-xs bg-white focus:ring-1 focus:ring-sky-500 focus:border-sky-500 outline-none text-right"
                              />
                            </div>

                            {/* This row's own payment terms — see the uniform block. */}
                            <div className="space-y-1 sm:col-span-2">
                              <label className="text-[9px] font-bold text-slate-500 block">
                                {renderFieldLabelWithAsterisk(settings, 'proformas', 'paymentTerm', 'نحوه پرداخت')}
                              </label>
                              <select
                                value={item.paymentTerm ?? ""}
                                onChange={(e) =>
                                  handleItemDeliveryFieldChange(
                                    idx,
                                    "paymentTerm",
                                    e.target.value,
                                  )
                                }
                                className="w-full border border-slate-200 rounded-lg px-2 py-1.5 text-xs font-bold bg-white focus:ring-1 focus:ring-sky-500 focus:border-sky-500 outline-none text-right"
                              >
                                <option value="">انتخاب نشده</option>
                                {item.paymentTerm && !paymentTermOptions.includes(item.paymentTerm) && (
                                  <option value={item.paymentTerm} disabled>{item.paymentTerm}</option>
                                )}
                                {paymentTermOptions.map((term) => (
                                  <option key={term} value={term}>{term}</option>
                                ))}
                              </select>
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
              {/* Financial Bottom Block */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-5 border-t border-slate-100 pt-5">
                {/* Notes and custom variables */}
                <div
                  className={`space-y-3 text-xs ${proformaType === "TECHNICAL" ? "md:col-span-2" : ""}`}
                >
                  <div className="space-y-1.5">
                    <label className="text-xs font-semibold text-slate-500">
                      {renderFieldLabelWithAsterisk(settings, 'proformas', 'notes', 'شرایط و توضیحات')}
                    </label>
                    {/*
                      Same plain-text-with-markers as the line specification.
                      This block is not only printed: `updateNotesForItems`
                      writes and rewrites two sections inside it — «زمان تحویل»
                      and, for goods that are on the shelf, «نحوه پرداخت» — and
                      it finds each by the words at the start of a line. What
                      somebody types under those headings themselves is left
                      alone; only what the rule wrote is ever taken back.
                    */}
                    <RichTextField
                      /*
                        Same floor as a line's specification, and for the same
                        reason: this block carries the validity, the delivery
                        terms, the payment terms and the guarantee, and the two
                        managed sections are written in at the top — so four
                        rows showed the machine's sentences and hid the ones
                        somebody wrote underneath them.
                      */
                      rows={12}
                      dir="rtl"
                      /*
                        Twelve rows of box with the same twelve repeated under
                        it doubled the height of the one control people scroll
                        past most. The preview folds here and starts folded —
                        the words are already on the screen above it, and what
                        it answers («how will the markers print») is asked once
                        after formatting something rather than on every edit.
                      */
                      collapsiblePreview
                      required={isFieldRequired(settings, 'proformas', 'notes')}
                      value={notes}
                      onChange={setNotes}
                      placeholder="اعتبار پیشنهاد، شرایط تحویل، گارانتی قطعات..."
                      className="w-full border border-slate-200 rounded-lg px-3 py-2 text-xs focus:ring-2 focus:ring-sky-500/20 focus:border-sky-500 outline-none text-right"
                    />
                  </div>
                  {proformaType === "TECHNICAL" && (
                    <div className="p-3 bg-indigo-50 border border-indigo-100 rounded-lg text-indigo-700 font-medium">
                      ℹ️ این پیش‌فاکتور از نوع <strong>فنی</strong> است. کلیه
                      اطلاعات قیمتی، تخفیف، مالیات و مبالغ نهایی از پیش‌نمایش و
                      فایل چاپی حذف خواهند شد.
                    </div>
                  )}
                </div>
                {/* Numerical Totals Panel */}
                {proformaType !== "TECHNICAL" && (
                  <div className="bg-slate-50 p-4 rounded-xl border border-slate-150 space-y-2.5 text-xs">
                    <div className="flex justify-between items-center flex-wrap gap-2">
                      <span className="text-slate-500">جمع ناخالص اقلام:</span>
                      <span className="font-mono text-slate-700">
                        {formatMoney(subTotal)} {currency}
                      </span>
                    </div>
                    {/* Discount percentage input */}
                    <div className="flex justify-between items-center flex-wrap gap-2">
                      <span className="text-slate-500">
                        اعمال درصد تخفیف کلی:
                      </span>
                      <div className="flex items-center gap-1.5 flex-wrap justify-end">
                        <input
                          type="number"
                          min={0}
                          max={100}
                          value={discountPercent}
                          onChange={(e) =>
                            setDiscountPercent(
                              Math.min(
                                100,
                                Math.max(0, Number(e.target.value)),
                              ),
                            )
                          }
                          className="w-14 border border-slate-200 rounded px-1.5 py-0.5 text-xs text-center font-mono"
                        />
                        <span className="text-slate-400">%</span>
                        <span className="font-mono text-red-600 font-semibold">
                          ({formatMoney(discountAmount)} {currency})
                        </span>
                      </div>
                    </div>
                    {/* Tax percentage input */}
                    <div className="flex justify-between items-center flex-wrap gap-2">
                      <label htmlFor="proforma-tax-percent" className="text-slate-500">
                        مالیات بر ارزش افزوده (VAT):
                      </label>
                      <div className="flex items-center gap-1.5 flex-wrap justify-end">
                        <input
                          id="proforma-tax-percent"
                          type="number"
                          min={0}
                          max={100}
                          value={taxPercent}
                          onChange={(e) =>
                            setTaxPercent(
                              Math.min(
                                100,
                                Math.max(0, Number(e.target.value)),
                              ),
                            )
                          }
                          className="w-14 border border-slate-200 rounded px-1.5 py-0.5 text-xs text-center font-mono"
                        />
                        <span className="text-slate-400">%</span>
                        <span className="font-mono text-slate-600 font-semibold">
                          ({formatMoney(taxAmount)} {currency})
                        </span>
                      </div>
                    </div>
                    <div className="border-t border-slate-200 pt-2 flex justify-between items-center flex-wrap gap-2 text-sm font-bold text-sky-700">
                      <span>مبلغ کل خالص فاکتور:</span>
                      <span className="font-mono text-base">
                        {formatMoney(finalAmount)} {currency}
                      </span>
                    </div>
                    {currency === "ریال" ? (
                      <div className="text-left font-semibold text-slate-500 text-[10px]">
                        معادل تومان: {formatToman(finalAmount)}
                      </div>
                    ) : (
                      <div className="text-left font-semibold text-slate-500 text-[10px]">
                        {formatRialEquivalent(finalAmount, documentExchangeRate, 0, true)}
                      </div>
                    )}
                  </div>
                )}
              </div>
              {/* Form Actions */}
              <div className="flex justify-end gap-3 pt-4 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => {
                    setShowCreateModal(false);
                    setEditingProforma(null);
                  }}
                  className="px-4 py-2 border border-slate-200 hover:bg-slate-50 text-slate-600 rounded-xl text-sm font-medium transition"
                >
                  انصراف
                </button>
                <button
                  type="submit"
                  disabled={specImageUploads > 0 || savingAdvisorDraft}
                  className="px-5 py-2 bg-sky-500 hover:bg-sky-600 text-white rounded-xl text-sm font-medium transition shadow-lg shadow-sky-500/15 disabled:opacity-50"
                >
                  {specImageUploads > 0 ? "در حال بارگذاری تصاویر…" : editingProforma
                    ? "اعمال تغییرات پیش‌فاکتور"
                    : "ذخیره و ثبت پیش‌فاکتور خودکار"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* Confirm Delete Modal */}
      {/*
        Copying is two different things, so it asks which.

        A revision records `previousVersionId` and starts the "what about the
        old one?" question below; an independent copy is the behaviour this
        button always had. Nothing about the source document changes either way
        — superseding it is a separate answer to a separate question.
      */}
      {copyTarget && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4" dir="rtl">
          <div className="bg-white rounded-2xl w-full max-w-lg shadow-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100">
              <h3 className="text-sm font-bold text-slate-800">نوع کپی را انتخاب کنید</h3>
              <p className="text-[11px] text-slate-500 mt-1">
                پیش‌فاکتور مبدأ: <span className="font-mono">{copyTarget.proformaNumber}</span>
              </p>
            </div>
            <div className="p-5 space-y-3">
              <button
                type="button"
                id="copy-as-version"
                onClick={() => { const t = copyTarget; setCopyTarget(null); void handleCopyProforma(t, 'NEW_VERSION'); }}
                className="w-full text-right p-4 rounded-xl border border-sky-200 bg-sky-50/60 hover:bg-sky-50 transition"
              >
                <span className="block text-xs font-bold text-sky-700">نسخه جدید همین پیش‌فاکتور</span>
                <span className="block text-[11px] text-slate-500 mt-1 leading-relaxed">
                  نسخه جدید به همین پیش‌فاکتور متصل می‌شود و پس از ثبت می‌پرسیم وضعیت نسخه قبلی چه شود. وضعیت اقلام به «جاری» برمی‌گردد.
                </span>
              </button>
              <button
                type="button"
                id="copy-as-independent"
                onClick={() => { const t = copyTarget; setCopyTarget(null); void handleCopyProforma(t, 'INDEPENDENT'); }}
                className="w-full text-right p-4 rounded-xl border border-slate-200 hover:bg-slate-50 transition"
              >
                <span className="block text-xs font-bold text-slate-700">پیش‌فاکتور مستقل</span>
                <span className="block text-[11px] text-slate-500 mt-1 leading-relaxed">
                  یک پیش‌فاکتور کاملاً مستقل با همین اقلام؛ هیچ ارتباطی با پیش‌فاکتور مبدأ ثبت نمی‌شود و مبدأ بدون تغییر می‌ماند.
                </span>
              </button>
            </div>
            <div className="px-5 py-3 bg-slate-50 border-t border-slate-100 flex justify-start">
              <button
                type="button"
                onClick={() => setCopyTarget(null)}
                className="px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-200 rounded-lg transition"
              >
                انصراف
              </button>
            </div>
          </div>
        </div>
      )}

      {/*
        The revision is saved; what becomes of the one it replaced?

        Only «لغو نسخه قبلی» or «بدون تغییر». «باخته» is deliberately absent —
        a revision is not a lost sale, and filing one as a loss would poison
        every report built on why sales are lost.
      */}
      {versionQuestion && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4" dir="rtl">
          <div className="bg-white rounded-2xl w-full max-w-lg shadow-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100">
              <h3 className="text-sm font-bold text-slate-800">نسخه جدید پیش‌فاکتور ثبت شد.</h3>
              <p className="text-xs text-slate-600 mt-2">وضعیت نسخه قبلی چه شود؟</p>
            </div>
            <div className="p-5 space-y-2 text-xs">
              <div className="flex items-center justify-between bg-slate-50 border border-slate-100 rounded-lg px-3 py-2">
                <span className="text-slate-500">نسخه قبلی</span>
                <span className="font-mono font-bold text-slate-700">{versionQuestion.previousNumber}</span>
              </div>
              <div className="flex items-center justify-between bg-emerald-50 border border-emerald-100 rounded-lg px-3 py-2">
                <span className="text-emerald-600">نسخه جدید</span>
                <span className="font-mono font-bold text-emerald-700">{versionQuestion.newNumber}</span>
              </div>
              <p className="text-[11px] text-slate-400 leading-relaxed pt-1">
                لغو نسخه قبلی دلیل باخت ثبت نمی‌کند و پیگیری‌های باز آن را می‌بندد.
              </p>
            </div>
            <div className="px-5 py-3 bg-slate-50 border-t border-slate-100 flex justify-between gap-2">
              <button
                type="button"
                id="keep-previous-version"
                onClick={closeVersionQuestion}
                className="px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-200 rounded-lg transition"
              >
                بدون تغییر باقی بماند
              </button>
              <button
                type="button"
                id="cancel-previous-version"
                onClick={() => void handleCancelPreviousVersion()}
                className="px-4 py-2 text-xs font-bold bg-rose-500 hover:bg-rose-600 text-white rounded-lg transition"
              >
                لغو نسخه قبلی
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmModal
        isOpen={deleteConfirmOpen}
        onClose={() => {
          setDeleteConfirmOpen(false);
          setProformaToDeleteId(null);
          setProformaToDeleteNumber("");
          setAlsoRemoveActivities(false);
        }}
        onConfirm={() => {
          if (proformaToDeleteId) {
            void deleteProforma(proformaToDeleteId, alsoRemoveActivities);
          }
          setAlsoRemoveActivities(false);
        }}
        title="حذف پیش‌فاکتور"
        message={`آیا از حذف پیش‌فاکتور "${proformaToDeleteNumber}" اطمینان دارید؟ این عمل غیرقابل بازگشت است.`}
      >
        <DeleteActivitiesOption
          checked={alsoRemoveActivities}
          onChange={setAlsoRemoveActivities}
          what="این پیش‌فاکتور"
        />
      </ConfirmModal>

      {/* Confirm Cancel All Modal */}
      <ConfirmModal
        isOpen={cancelConfirmOpen}
        onClose={() => {
          setCancelConfirmOpen(false);
          setCancelProjectId("");
          setCancelProjectName("");
        }}
        onConfirm={() => {
          if (cancelProjectId) {
            batchUpdateProjectProformasStatus(cancelProjectId, "لغو شده");
            setCancelConfirmOpen(false);
          }
        }}
        title="لغو تمام نسخه‌ها"
        message={`آیا از لغو تمام نسخه‌های پیش‌فاکتور مربوط به پروژه "${cancelProjectName}" اطمینان دارید؟`}
        confirmText="بله، لغو شود"
      />

      {/* Row-Level Price Calculator Modal */}
      {calcModalItemIdx !== null && !calcLoading && (() => {
        const item = items[calcModalItemIdx];
        if (!item) return null;
        /*
         * The loaded record, never the picker row it came from — and **null
         * for a manual line**, which is not a failure to load.
         *
         * A free-text line has no catalogue item behind it, so there is
         * nothing to seed the figures from and nothing to write the result
         * back to. That is the whole case: goods quoted all-in or bought
         * locally, where somebody knows what they paid and wants the margin
         * worked out. The modal opens empty and its MANUAL mode is exactly
         * that. `productId` is what tells the two apart — the effect above
         * fetches nothing without one, so a null here on a *catalogue* line
         * really is a record that would not load, and that path already
         * reported itself and closed the modal.
         */
        const prod = calcProduct;
        if (item.productId && !prod) return null;
        const variant = item.variantId && prod
          ? prod.variants?.find(v => v.id === item.variantId)
          : undefined;

        // Determine the initial foreign price
        // The product's currency leads — every SKU under it follows, so the
        // calculator opens in the currency the figures will be stored in.
        const modalCurrency: string = prod?.currencyForeign || variant?.currencyForeign
          || (currency && currency !== "ریال" ? currency : "یورو");
        let initialForeign = 0;
        if (variant?.priceForeign !== undefined) {
          initialForeign = variant.priceForeign;
        } else if (variant?.attributes && prod?.features) {
          initialForeign = getCombinedFeaturePrice(prod.features, variant.attributes);
        } else if (prod?.priceForeign !== undefined) {
          initialForeign = prod.priceForeign;
        }

        // Both branches of this used to spell out the same eleven calculator
        // fields, and a field added to one and not the other simply never
        // reached the modal. One list now, the same one that decides what gets
        // saved.
        // A manual line has no stored calculator, so it opens on empty boxes —
        // which is the honest starting point rather than another item's figures.
        /*
         * The line's own working first.
         *
         * What was applied to *this* line is what reopening it should show —
         * the yuan purchase price and its rate behind a dollar quotation, or a
         * free-text line's whole breakdown, which has no product to live on.
         * The catalogue's copy is only the fallback for a line never priced
         * here: it is the standard, not this deal's figures.
         */
        const calcSource = variant ?? prod;
        const initialValues: Partial<ProductVariant> = item.priceCalc
          ? calcSeedOf(item.priceCalc)
          : calcSource ? calcSeedOf(calcSource) : {};

        const subtitle = variant
          ? `SKU: ${variant.sku} — ${Object.entries(variant.attributes).map(([k, v]) => `${k}: ${v}`).join(" ، ")}`
          : (prod?.displayName || item.productName || "ردیف دستی");

        const documentCode = mapCurrencyToEnglish(currency);
        const calculatorRates = documentCode !== "IRR" && documentExchangeRate > 0
          ? [...exchangeRates.filter((rate) => rate.currency !== documentCode), {
              id: documentCode, currency: documentCode, name: currency, rateToRIYAL: documentExchangeRate, lastUpdated: "",
            }]
          : exchangeRates;

        return (
          <PriceCalculatorModal
            open={calcModalItemIdx !== null}
            onClose={() => setCalcModalItemIdx(null)}
            subtitle={subtitle}
            initialPriceForeign={initialForeign}
            currency={modalCurrency}
            initialValues={initialValues}
            // The line being priced. Moving to another line reseeds; a
            // re-render of the screen behind the modal does not.
            seedKey={calcModalItemIdx}
            exchangeRates={calculatorRates}
            onApply={(sellingForeign, sellingRial, details, appliedCurrency, landed) => {
              if (appliedCurrency !== currency && !pricingExchangeRate) {
                alert("برای تبدیل مبلغ ماشین‌حساب، نرخ تسعیر مبنا را وارد کنید.");
                return;
              }
              const toProformaCurrency = (foreign: number, rial: number) => roundInCurrency(
                appliedCurrency === currency ? foreign : rial / pricingExchangeRate, currency === "ریال",
              );

              const unitPriceInProformaCurrency = toProformaCurrency(sellingForeign, sellingRial);

              // The cost the calculator just worked out, converted by the very
              // same rate as the price beside it — so the margin on this line is
              // arithmetic between two figures in one currency, whatever the
              // rate turns out to have been.
              const unitCostInProformaCurrency = toProformaCurrency(landed.landedForeign, landed.landedRial);

              // Update the proforma item
              const newItems = [...items];
              newItems[calcModalItemIdx] = {
                ...newItems[calcModalItemIdx],
                unitPriceRIYAL: unitPriceInProformaCurrency,
                unitCost: unitCostInProformaCurrency,
                costCurrency: currency || "ریال",
                costSource: details.calcMode === "MANUAL"
                  ? COST_SOURCES.MANUAL
                  : COST_SOURCES.PRICE_CALCULATOR,
                // Kept with the line, in the calculator's own currency, so the
                // working comes back the next time this line is opened.
                priceCalc: { ...details, calcCurrency: appliedCurrency },
              };
              setItems(newItems);

              /*
               * Back to the warehouse — in the warehouse's own currency.
               *
               * A catalogue item has **one** reference currency and every SKU
               * under it follows: changing it on the product form rewrites all
               * of them. The calculator, though, can be run in any currency —
               * often the proforma's — and this used to write its figure and
               * its currency straight onto one SKU. That left that SKU out of
               * step with its product and its siblings, and since the product
               * form reads the *product's* currency, the number then displayed
               * as if it were in a currency it was never in. The rial stayed
               * right, which is exactly why it went unnoticed.
               *
               * So the amount is converted into the item's own currency first,
               * and the currency itself is restated rather than replaced —
               * which also repairs a SKU that had already drifted.
               */
              /*
               * A manual line writes the row and stops.
               *
               * There is no catalogue record behind it, so the whole write-back
               * below — the SKU's price, the product's reference currency —
               * has no subject. The line's own price and cost are already set
               * above, which is everything this calculator was opened for.
               */
              if (!prod) {
                setCalcModalItemIdx(null);
                return;
              }

              // The product's currency leads: it is what every SKU follows.
              const warehouseCurrency =
                prod.currencyForeign || variant?.currencyForeign || appliedCurrency;

              /*
               * Only the rial when the conversion cannot be made honestly.
               *
               * An unknown rate means the foreign figure cannot be stated in
               * this item's currency at all, and writing the calculator's
               * number under the wrong label is the bug being fixed. The rial
               * price is still exact, so it is written and the stored foreign
               * figure is left for somebody to correct.
               */
              const priceForWarehouse = priceInWarehouseCurrency(
                sellingForeign, sellingRial, appliedCurrency, warehouseCurrency, marketRateFor,
              );

              const warehousePrice = priceForWarehouse === null
                ? { currencyForeign: warehouseCurrency }
                : { priceForeign: priceForWarehouse, currencyForeign: warehouseCurrency };

              /*
               * A SKU's warehouse price is its **cost** (`skuCostPricing.ts`),
               * so the SKU receives the landed figure the calculator worked out,
               * never the selling price — written the other way, the next line
               * priced from this SKU would add the margin on top of a price that
               * already carried it.
               */
              const costForWarehouse = priceInWarehouseCurrency(
                landed.landedForeign, landed.landedRial, appliedCurrency, warehouseCurrency, marketRateFor,
              );
              const warehouseCost = costForWarehouse === null
                ? { currencyForeign: warehouseCurrency }
                : { priceForeign: costForWarehouse, currencyForeign: warehouseCurrency };

              // Persist to the variant (or product if no variant). The
              // mutation runs against the loaded record, not the picker
              // projection this screen holds.
              if (variant) {
                void updateProductById(prod.id, (full) => ({
                  ...full,
                  // A SKU cannot carry a currency of its own, so the product's
                  // is restated here too — that is what the SKU now follows.
                  currencyForeign: warehouseCurrency,
                  variants: (full.variants || []).map((v) =>
                    v.id === variant.id
                      ? {
                          ...v,
                          priceRIYAL: Math.round(landed.landedRial),
                          ...warehouseCost,
                          ...details,
                        }
                      : v,
                  ),
                }));
              } else {
                void updateProductById(prod.id, (full) => ({
                  ...full,
                  basePriceRIYAL: Math.round(sellingRial),
                  ...warehousePrice,
                  ...details,
                }));
              }

              setCalcModalItemIdx(null);
            }}
          />
        );
      })()}

      {/* Product Configurator Modal */}
      {showConfigModal !== null &&
        (() => {
          const itemIdx = showConfigModal;
          const item = items[itemIdx];
          const prod = products.find((p) => p.id === item.productId);
          if (!prod || !prod.features || prod.features.length === 0)
            return null;

          const handleConfirmConfig = async () => {
            const attributes = attributesFromSelections(prod.features, configSelections);

            let productForItem = prod;
            let matchedVariantId: string | null = null;
            try {
              const ensured = await ensureVariantForAttributes(prod, attributes);
              productForItem = ensured.product;
              matchedVariantId = ensured.variantId;
              // The SKU list is drawn from these, and the one just created is
              // not among the rows the picker fetched.
              rememberProduct(ensured.product);
            } catch (err) {
              // The SKU could not be stored: the line keeps its specifications
              // and its manual price, and simply carries no SKU link. Refusing
              // the user's configuration over a catalogue write would be worse.
              reportError(err, 'ثبت SKU جدید در انبار با خطا مواجه شد.');
            }

            const newTechSpecs = mergeSpecText(
              item.techSpecs,
              prod.features,
              specLinesFrom(prod.features, configSelections),
            );

            // Applied to the rows as they are *now*: storing the SKU is a round
            // trip to the server, and the user may have typed on another line
            // while it ran — writing back the copy captured before the call
            // would undo that.
            setItems((prev) => {
                const newItems = [...prev];
                newItems[itemIdx] = {
                    ...(newItems[itemIdx] ?? item),
                    techSpecs: newTechSpecs,
                };
                if (matchedVariantId) {
                    const variant = productForItem.variants!.find(v => v.id === matchedVariantId);
                    newItems[itemIdx].variantId = matchedVariantId;
                    if (variant) {
                        newItems[itemIdx].productCode = variant.sku;
                        Object.assign(newItems[itemIdx], catalogueLinePricing(productForItem, variant));
                        const effectiveSupplyType = variant.stockLevel === 0 ? "ORDER" : (productForItem.supplyType || "INVENTORY");
                        newItems[itemIdx].supplyMethod = effectiveSupplyType === "ORDER" ? "ORDER" : "INVENTORY";
                    }
                } else {
                    newItems[itemIdx].variantId = undefined;
                }
                return newItems;
            });
            setShowConfigModal(null);
          };

          return (
            <ProductConfiguratorModal
              product={prod}
              selections={configSelections}
              onSelectionsChange={setConfigSelections}
              onCancel={() => setShowConfigModal(null)}
              onConfirm={() => void handleConfirmConfig()}
              confirmLabel="تایید و افزودن به مشخصات فنی"
              /*
                Defining a feature or an option without leaving the quotation.

                Gated on the products permission: this writes to the catalogue,
                and a sales account that may quote from it must not be able to
                add to it. The write goes through `updateProductById`, which
                loads the full record — sending a picker row back would erase
                the config rules and the price calculator — and the result is
                remembered so the new option is on screen at once.
              */
              onCatalogueEdit={hasModulePermission(currentUser, 'products') ? async (mutate) => {
                const saved = await applyProductChange(prod.id, mutate);
                if (saved) rememberProduct(saved);
              } : undefined}
              intro={(
                <>
                  در این بخش می‌توانید مقادیر ویژگی‌های تعریف شده برای محصول{" "}
                  <span className="font-bold">{prod.displayName}</span> را
                  انتخاب کنید. پس از تایید، مقادیر انتخاب شده به متن مشخصات
                  فنی ردیف اضافه شده و SKU متناظر انتخاب — و در صورت نبود، ساخته — می‌شود.
                </>
              )}
            />
          );
        })()}

      {showCreateModal && (
        <ProductAdvisorModal
          key={JSON.stringify([editingProforma?.id, projectId, advisorDraftId])}
          projectId={projectId || undefined}
          quoteId={editingProforma?.id}
          draftId={!editingProforma ? advisorDraftId : undefined}
          open={showAdvisor}
          onClose={() => setShowAdvisor(false)}
          onAdd={handleAddSuggestion}
          preview={() => buildProformaDocument({
            ...editingProforma, id: editingProforma?.id || "", proformaNumber: proformaNumber || "پیش‌نویس", proformaType,
            customerId, customerName: customers.find(c => c.id === customerId)?.companyName || "",
            projectId, projectName: projects.find(p => p.id === projectId)?.name, contactCustomerId, contactPrefix,
            issueDate, expiryDate, deliveryDate, currency, status, notes, discountPercent, discountAmount,
            totalAmount: subTotal, taxAmount, taxPercent, finalAmount, historicalExchangeRate: documentExchangeRate,
            items: items.map(row => ({ ...row, id: advisorRowKey(row), totalPriceRIYAL: row.unitPriceRIYAL * row.quantity })),
          })}
          discountPercent={discountPercent}
          offerCost={applyOfferCost}
          canPrice={showCosts && proformaType !== "TECHNICAL"}
          undoRow={undoAdvisorEdit}
          rows={items.map(row => ({ key: advisorRowKey(row), requestKey: row.requestKey, decision: row.decision,
            deviations: row.deviation ? filledDeviationEntries(row) : [], label: row.productName, tag: row.tagNumber, code: row.decision?.orderCode || row.productCode, quantity: Number(row.quantity), specs: row.techSpecs,
            hasQuantity: Number(row.quantity) > 0, hasSpecs: !!row.techSpecs?.trim(),
            hasPrice: proformaType === "TECHNICAL" || Number(row.unitPriceRIYAL) > 0,
            hasDelivery: !!row.deliveryRange?.trim(), hasPayment: proformaType === "TECHNICAL" || !!row.paymentTerm?.trim() || row.supplyMethod === "INVENTORY", verifiedUnitCost: advisorRowCost(row) }))}
          onRecordDifference={(key, difference) => {
            const row = items.find(item => advisorRowKey(item) === key);
            if (!row) return;
            const entries = row.deviation ? filledDeviationEntries(row) : [];
            if (entries.length >= MAX_DEVIATIONS_PER_LINE) { alert("ظرفیت مغایرت‌های این ردیف تکمیل است."); return; }
            if (window.confirm("این تفاوت به فهرست مغایرت‌های سند اضافه شود؟")) {
              applyAdvisorEdit(row, { deviation: true, deviations: [...entries, difference] });
            }
          }}
          onApplySpecs={(key, suggestion) => {
            const row = items.find(item => advisorRowKey(item) === key);
            if (!row) return;
            const result = advisorTechnicalPatch(row, suggestion);
            if ("error" in result) { alert(result.error); return; }
            if (!window.confirm("اطلاعات پیشنهادی در همین ردیف اعمال شود؟")) return;
            applyAdvisorEdit(row, result.patch);
          }}
          onApplyPrice={(key, margin) => {
            const row = items.find(item => advisorRowKey(item) === key);
            if (!row) return;
            const price = advisorPriceBeforeTax(advisorRowCost(row), margin, currency === "ریال", discountPercent);
            if (price === null || !window.confirm(`قیمت واحد ${formatMoney(price)} ${currency} پیش از مالیات در ردیف اعمال شود؟`)) return;
            applyAdvisorEdit(row, { unitPriceRIYAL: price });
          }}
          onUndo={advisorEdits.some(edit => items.includes(edit.after)) ? () => undoAdvisorEdit() : undefined}
          currency={currency}
        />
      )}

      {/* Quick Customer Add Modal */}
      {showQuickCustomerModal && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl max-w-md w-full shadow-xl overflow-hidden border border-slate-100 flex flex-col">
            <div className="flex justify-between items-center p-5 border-b border-slate-150">
              <h3 className="font-bold text-slate-800 text-sm flex items-center gap-2">
                <Plus size={18} className="text-sky-500" />
                تعریف سریع مشتری جدید
              </h3>
              <button
                type="button"
                onClick={() => setShowQuickCustomerModal(false)}
                className="text-slate-400 hover:text-slate-600 transition"
              >
                <X size={18} />
              </button>
            </div>
            <div className="p-5 space-y-4 text-right">
              {/* Customer Type Choice */}
              <div className="grid grid-cols-2 gap-2 bg-slate-100 p-1 rounded-xl">
                <button
                  type="button"
                  onClick={() => setQuickCustType("حقوقی")}
                  className={`py-1.5 text-xs font-bold rounded-lg transition ${
                    quickCustType === "حقوقی"
                      ? "bg-white text-slate-800 shadow-sm"
                      : "text-slate-500 hover:text-slate-800"
                  }`}
                >
                  حقوقی (شرکت/سازمان)
                </button>
                <button
                  type="button"
                  onClick={() => setQuickCustType("حقیقی")}
                  className={`py-1.5 text-xs font-bold rounded-lg transition ${
                    quickCustType === "حقیقی"
                      ? "bg-white text-slate-800 shadow-sm"
                      : "text-slate-500 hover:text-slate-800"
                  }`}
                >
                  حقیقی (شخصی)
                </button>
              </div>
              {quickCustType === "حقوقی" ? (
                <>
                  <div className="space-y-1">
                    <label className="text-[11px] font-bold text-slate-500">
                      نام شرکت / سازمان *
                    </label>
                    <input
                      type="text"
                      value={quickCustName}
                      onChange={(e) => setQuickCustName(e.target.value)}
                      placeholder="مثال: فولاد خوزستان"
                      className="w-full border border-slate-200 rounded-lg px-3 py-2 text-xs text-right focus:outline-none focus:ring-1 focus:ring-sky-500"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] font-bold text-slate-500">
                      رابط / شخص کلیدی
                    </label>
                    <input
                      type="text"
                      value={quickCustKeyPerson}
                      onChange={(e) => setQuickCustKeyPerson(e.target.value)}
                      placeholder="مثال: مهندس احمدی"
                      className="w-full border border-slate-200 rounded-lg px-3 py-2 text-xs text-right focus:outline-none focus:ring-1 focus:ring-sky-500"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] font-bold text-slate-500">
                      صنعت
                    </label>
                    <select
                      value={quickCustIndustry}
                      onChange={(e) => setQuickCustIndustry(e.target.value)}
                      className="w-full border border-slate-200 rounded-lg px-3 py-2 text-xs text-right bg-white focus:outline-none focus:ring-1 focus:ring-sky-500"
                    >
                      {(
                        settings.dropdownItems?.industries || [
                          "نفت و گاز",
                          "فولاد و معادن",
                          "پتروشیمی",
                          "نیروگاهی",
                          "سیمان",
                          "آب و فاضلاب",
                          "غذایی و دارویی",
                          "سایر",
                        ]
                      ).map((ind, idx) => (
                        <option key={idx} value={ind}>
                          {ind}
                        </option>
                      ))}
                    </select>
                  </div>
                </>
              ) : (
                <>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="space-y-1">
                      <label className="text-[11px] font-bold text-slate-500">
                        نام *
                      </label>
                      <input
                        type="text"
                        value={quickCustFirstName}
                        onChange={(e) => setQuickCustFirstName(e.target.value)}
                        placeholder="مثال: محمد"
                        className="w-full border border-slate-200 rounded-lg px-3 py-2 text-xs text-right focus:outline-none focus:ring-1 focus:ring-sky-500"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[11px] font-bold text-slate-500">
                        نام خانوادگی *
                      </label>
                      <input
                        type="text"
                        value={quickCustLastName}
                        onChange={(e) => setQuickCustLastName(e.target.value)}
                        placeholder="مثال: اکبری"
                        className="w-full border border-slate-200 rounded-lg px-3 py-2 text-xs text-right focus:outline-none focus:ring-1 focus:ring-sky-500"
                      />
                    </div>
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] font-bold text-slate-500">
                      سمت
                    </label>
                    <select
                      value={quickCustPosition}
                      onChange={(e) => setQuickCustPosition(e.target.value)}
                      className="w-full border border-slate-200 rounded-lg px-3 py-2 text-xs text-right bg-white focus:outline-none focus:ring-1 focus:ring-sky-500"
                    >
                      <option value="">انتخاب کنید...</option>
                      {(
                        settings.dropdownItems?.positions || [
                          "مدیرعامل",
                          "مدیر بازرگانی",
                          "کارشناس خرید",
                          "مدیر فنی",
                          "کارشناس ابزار دقیق",
                          "سایر",
                        ]
                      ).map((pos, idx) => (
                        <option key={idx} value={pos}>
                          {pos}
                        </option>
                      ))}
                    </select>
                  </div>
                </>
              )}
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <label className="text-[11px] font-bold text-slate-500">
                    شماره تلفن
                  </label>
                  <input
                    type="text"
                    value={quickCustPhone}
                    onChange={(e) => setQuickCustPhone(e.target.value)}
                    placeholder="۰۲۱-۸۸XXXXXX"
                    className="w-full border border-slate-200 rounded-lg px-3 py-2 text-xs text-left font-mono focus:outline-none focus:ring-1 focus:ring-sky-500"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-bold text-slate-500">
                    پست الکترونیک
                  </label>
                  <input
                    type="text"
                    value={quickCustEmail}
                    onChange={(e) => setQuickCustEmail(e.target.value)}
                    placeholder="info@company.com"
                    className="w-full border border-slate-200 rounded-lg px-3 py-2 text-xs text-left font-mono focus:outline-none focus:ring-1 focus:ring-sky-500"
                  />
                </div>
              </div>
            </div>
            <div className="bg-slate-50 p-4 border-t border-slate-150 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowQuickCustomerModal(false)}
                className="px-4 py-2 border border-slate-200 text-slate-600 rounded-xl text-xs hover:bg-slate-100 transition font-bold"
              >
                انصراف
              </button>
              <button
                type="button"
                onClick={() => {
                  if (quickCustType === "حقوقی" && !quickCustName.trim()) {
                    alert("لطفاً نام شرکت را وارد کنید.");
                    return;
                  }
                  if (
                    quickCustType === "حقیقی" &&
                    (!quickCustFirstName.trim() || !quickCustLastName.trim())
                  ) {
                    alert("لطفاً نام و نام خانوادگی را وارد کنید.");
                    return;
                  }
                  const quickContactError = getContactInfoError({ phone: quickCustPhone, email: quickCustEmail });
                  if (quickContactError) {
                    alert(quickContactError);
                    return;
                  }
                  const custData: any = {
                    type: quickCustType,
                    status: "فعال",
                    phone: quickCustPhone,
                    mobile: "",
                    email: quickCustEmail,
                    province: "",
                    address: "",
                    notes: "تعریف شده به صورت سریع از پیش‌فاکتور",
                    tags: "",
                    linkedCustomerIds: [],
                  };
                  if (quickCustType === "حقوقی") {
                    custData.companyName = quickCustName;
                    custData.industry = quickCustIndustry;
                    custData.keyPerson = quickCustKeyPerson;
                    custData.contactName = quickCustKeyPerson;
                    custData.contactLastName = "";
                  } else {
                    custData.firstName = quickCustFirstName;
                    custData.lastName = quickCustLastName;
                    custData.gender = "نامشخص";
                    custData.position = quickCustPosition;
                    custData.companyName =
                      `${quickCustFirstName} ${quickCustLastName}`.trim();
                    custData.contactName = quickCustFirstName;
                    custData.contactLastName = quickCustLastName;
                  }
                  // Warn before creating a record that looks like an existing
                  // customer. Asked of the server: the picker holds a page, not
                  // the customer base.
                  void (async () => {
                    let dupes;
                    try {
                      dupes = await findServerDuplicates({ ...custData, customerType: quickCustType });
                    } catch {
                      alert('بررسی مشتری تکراری انجام نشد. لطفاً دوباره تلاش کنید.');
                      return;
                    }
                    if (dupes.length > 0) {
                      setDupPayload(custData);
                      setDupMatches(dupes);
                      return;
                    }
                    commitQuickCustomer(custData);
                  })();
                }}
                className="px-5 py-2 bg-sky-600 hover:bg-sky-700 text-white rounded-xl text-xs font-bold transition"
              >
                ثبت و انتخاب مشتری
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Quick Project Add Modal */}
      {showQuickProjectModal && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl max-w-md w-full shadow-xl overflow-hidden border border-slate-100 flex flex-col">
            <div className="flex justify-between items-center p-5 border-b border-slate-150">
              <h3 className="font-bold text-slate-800 text-sm flex items-center gap-2">
                <Plus size={18} className="text-sky-500" />
                تعریف سریع پروژه جدید
              </h3>
              <button
                type="button"
                onClick={() => setShowQuickProjectModal(false)}
                className="text-slate-400 hover:text-slate-600 transition"
              >
                <X size={18} />
              </button>
            </div>
            <div className="p-5 space-y-4 text-right">
              <div className="space-y-1">
                <label className="text-[11px] font-bold text-slate-500">
                  نام پروژه *
                </label>
                <input
                  type="text"
                  value={quickProjName}
                  onChange={(e) => setQuickProjName(e.target.value)}
                  placeholder="مثال: اتوماسیون پست برق پتروشیمی لورم"
                  className="w-full border border-slate-200 rounded-lg px-3 py-2 text-xs text-right focus:outline-none focus:ring-1 focus:ring-sky-500"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] font-bold text-slate-500">
                  نام مشتری / کارفرما *
                </label>
                <select
                  value={quickProjCustomerId}
                  onChange={(e) => setQuickProjCustomerId(e.target.value)}
                  className="w-full border border-slate-200 rounded-lg px-3 py-2 text-xs text-right bg-white focus:outline-none focus:ring-1 focus:ring-sky-500"
                >
                  <option value="">-- انتخاب مشتری --</option>
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.companyName}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <label className="text-[11px] font-bold text-slate-500">
                    مرحله فرصت
                  </label>
                  <select
                    value={quickProjStage}
                    onChange={(e) => setQuickProjStage(e.target.value)}
                    className="w-full border border-slate-200 rounded-lg px-3 py-2 text-xs text-right bg-white focus:outline-none focus:ring-1 focus:ring-sky-500"
                  >
                    {(
                      settings.dropdownItems?.projectStatuses || PROJECT_STATUSES
                    ).map((stg, idx) => (
                      <option key={idx} value={stg}>
                        {stg}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-bold text-slate-500">
                    مسئول فروش
                  </label>
                  <select
                    value={quickProjSalesExpert}
                    onChange={(e) => setQuickProjSalesExpert(e.target.value)}
                    className="w-full border border-slate-200 rounded-lg px-3 py-2 text-xs text-right bg-white focus:outline-none focus:ring-1 focus:ring-sky-500"
                  >
                    {(
                      settings.dropdownItems?.salesExperts || [
                        "محمد توکل مقدم",
                        "آنتونی فیرو",
                        "مهندس حسینی",
                      ]
                    ).map((exp, idx) => (
                      <option key={idx} value={exp}>
                        {exp}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>
            <div className="bg-slate-50 p-4 border-t border-slate-150 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowQuickProjectModal(false)}
                className="px-4 py-2 border border-slate-200 text-slate-600 rounded-xl text-xs hover:bg-slate-100 transition font-bold"
              >
                انصراف
              </button>
              <button
                type="button"
                onClick={async () => {
                  if (!quickProjName.trim()) {
                    alert("لطفاً نام پروژه را وارد کنید.");
                    return;
                  }
                  if (!quickProjCustomerId) {
                    alert("لطفاً مشتری را انتخاب کنید.");
                    return;
                  }
                  const selectedCust = customers.find(
                    (c) => c.id === quickProjCustomerId,
                  );
                  const customerName = selectedCust
                    ? selectedCust.companyName
                    : "مشتری نامشخص";
                  const projData: any = {
                    name: quickProjName,
                    customerId: quickProjCustomerId,
                    customerName,
                    status: "جدید",
                    stage: quickProjStage,
                    projectManager: quickProjSalesExpert,
                    endUser: "",
                    salesExpert: quickProjSalesExpert,
                    marketingChannel: "",
                    totalValue: 0,
                    lossReason: "",
                    notes: "تعریف سریع از پیش‌فاکتور",
                    expectedCloseDate: "",
                    itemsNeeded: [],
                    customValues: {},
                  };
                  if (addProject) {
                    const created = await addProject(projData);
                    if (created && created.id) {
                      projectPicker.include(created as any);
                      setProjectId(created.id);
                      setCustomerId(quickProjCustomerId);
                      setShowQuickProjectModal(false);
                    }
                  }
                }}
                className="px-5 py-2 bg-sky-600 hover:bg-sky-700 text-white rounded-xl text-xs font-bold transition"
              >
                ثبت و انتخاب پروژه
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Bulk Status Update (Change all to Lost) Modal */}
      {showBulkModal && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl max-w-md w-full shadow-xl overflow-hidden border border-slate-100 flex flex-col">
            <div className="flex justify-between items-center p-5 border-b border-slate-150">
              <h3 className="font-bold text-slate-800 text-sm flex items-center gap-2">
                <XCircle size={18} className="text-red-500" />
                ثبت باخت گروهی تمام نسخه‌های پیش‌فاکتور
              </h3>
              <button
                type="button"
                onClick={() => setShowBulkModal(false)}
                className="text-slate-400 hover:text-slate-600 transition"
              >
                <X size={18} />
              </button>
            </div>
            <form
              onSubmit={handleSaveBulkStatus}
              className="p-5 space-y-4 text-right"
            >
              <p className="text-xs text-slate-600 leading-relaxed">
                شما در حال تغییر وضعیت تمام پیش‌فاکتورهای پروژه{" "}
                <span className="font-extrabold text-slate-900">
                  «{bulkProjectName}»
                </span>{" "}
                به وضعیت{" "}
                <span className="font-extrabold text-red-600">«باخته»</span>{" "}
                هستید. لطفاً علت باخت را جهت تحلیل‌های مدیریتی مشخص نمایید:
              </p>
              <div className="space-y-1">
                <label className="text-[11px] font-bold text-slate-500">
                  علت باخت پیش‌فاکتورها *
                </label>
                <select
                  value={bulkLossReason}
                  onChange={(e) => setBulkLossReason(e.target.value)}
                  className="w-full border border-slate-200 rounded-lg px-3 py-2 text-xs text-right bg-white focus:outline-none focus:ring-1 focus:ring-sky-500 font-medium"
                  required
                >
                  <option value="">-- انتخاب علت باخت --</option>
                  {(
                    settings.lossReasons || [
                      "قیمت بالا نسبت به رقبا",
                      "عدم تایید فنی برند/کالا از سوی کارفرما",
                      "زمان تحویل طولانی کالا",
                      "شرایط پرداخت نامناسب و سخت‌گیرانه",
                      "عدم پیگیری یا لغو کلی پروژه توسط کارفرما",
                      "تغییر مشخصات درخواستی و عدم پوشش ما",
                      "سایر موارد",
                    ]
                  ).map((reason, idx) => (
                    <option key={idx} value={reason}>
                      {reason}
                    </option>
                  ))}
                </select>
              </div>
              <div className="bg-slate-50 p-4 -mx-5 -mb-5 border-t border-slate-150 flex justify-end gap-2 mt-4">
                <button
                  type="button"
                  onClick={() => setShowBulkModal(false)}
                  className="px-4 py-2 border border-slate-200 text-slate-600 rounded-xl text-xs hover:bg-slate-100 transition font-bold"
                >
                  انصراف
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 bg-red-600 hover:bg-red-700 text-white rounded-xl text-xs font-bold transition flex items-center gap-1.5 shadow-lg shadow-red-500/15"
                >
                  <XCircle size={14} />
                  ثبت قطعی باخت تمام نسخه‌ها
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {quickAddType && (
        <QuickAddModal
          isOpen={!!quickAddType}
          onClose={() => {
            setQuickAddType(null);
            setIsQuickAddingContact(false);
            setIsQuickAddingSentRecipient(false);
          }}
          type={quickAddType}
          settings={settings}
          customers={customers}
          addCustomer={addCustomer}
          addProject={addProject}
          addProduct={addProduct}
          products={products}
          initialCustType={(isQuickAddingContact || isQuickAddingSentRecipient) ? "حقیقی" : undefined}
          initialLinkedCustomerIds={
            (isQuickAddingContact || isQuickAddingSentRecipient)
              ? [customerId || proformas.find(p => p.id === statusTargetId)?.customerId || ""]
              : undefined
          }
          onSuccess={(newEntity) => {
            if (newEntity && newEntity.id) {
              // The pickers were filled before this record existed, so pin it —
              // otherwise the field is set to an id the select has no option
              // for, and renders its placeholder as though nothing was created.
              if (quickAddType === "customer") {
                customerPicker.include(newEntity);
                contactPicker.include(newEntity);
              }
              else if (quickAddType === "project") projectPicker.include(newEntity);
              else if (quickAddType === "product") productPicker.include(newEntity);
              if (quickAddType === "customer") {
                if (isQuickAddingSentRecipient) {
                  const fullName = newEntity.companyName || `${newEntity.firstName || ""} ${newEntity.lastName || ""}`.trim();
                  setSelectedSentRecipients(prev => {
                    if (prev.includes(fullName)) return prev;
                    return [...prev, fullName];
                  });
                  const currentProformaCustomerId = customerId || proformas.find(p => p.id === statusTargetId)?.customerId;
                  if (currentProformaCustomerId) {
                    void linkCustomerTo(
                      modalCustomers.find(c => c.id === currentProformaCustomerId),
                      newEntity.id,
                    );
                  }
                } else if (isQuickAddingContact) {
                  setContactCustomerId(newEntity.id);
                  latestPrefixSubject.current = newEntity.id;
                  setContactPrefix(namePrefixFor(newEntity.gender));
                  void linkCustomerTo(
                    customers.find((c) => c.id === customerId),
                    newEntity.id,
                  );
                } else {
                  setCustomerId(newEntity.id);
                  // A person bought for themselves is addressed by their own
                  // honorific, as when picked from the list.
                  latestPrefixSubject.current = newEntity.id;
                  setContactPrefix(newEntity.customerType === "حقیقی" ? namePrefixFor(newEntity.gender) : "");
                }
              } else if (quickAddType === "project") {
                setProjectId(newEntity.id);
                if (newEntity.customerId) {
                  setCustomerId(newEntity.customerId);
                }
              } else if (
                quickAddType === "product" &&
                quickAddProductIndex !== null
              ) {
                handleItemProductChange(quickAddProductIndex, newEntity.id);
                setQuickAddProductIndex(null);
              }
            }
          }}
        />
      )}

      {/* Duplicate customer warning */}
      <DuplicateCustomerModal
        isOpen={dupMatches.length > 0}
        candidateName={dupPayload?.companyName || ""}
        matches={dupMatches}
        allCustomers={customers}
        onUseExisting={(existing) => {
          setDupMatches([]);
          setDupPayload(null);
          setCustomerId(existing.id);
          setShowQuickCustomerModal(false);
        }}
        onCreateAnyway={() => {
          if (dupPayload) commitQuickCustomer(dupPayload);
        }}
        onCancel={() => {
          setDupMatches([]);
          setDupPayload(null);
        }}
      />
    </div>
  );
}
