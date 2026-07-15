"use client";

import Image from "next/image";
import { ChangeEvent, FormEvent, MouseEvent as ReactMouseEvent, useLayoutEffect, useMemo, useRef, useState } from "react";

type FileKey = "requisition" | "clinicalDocument" | "policy";
type SelectedFiles = Record<FileKey, File | null>;
type WorkflowStep = "upload" | "review" | "verify" | "export";
type TextSelection = { start: number; end: number; text: string };
type SourceMatch = { document: string; path: string; quote: string; explanation: string };
type MenuPosition = { left: number; top: number; placement: "above" | "below" };
type RevisionPreview = { original: string; replacement: string };
type ChangedRange = { start: number; end: number };
type DocumentValidation = { checking: boolean; missing: string[]; error?: string };
type VerificationCorrection = { id: string; runId: string; start: number; end: number; originalText: string; reason: string; category: string };
type ReviewPromptRecord = { id: string; prompt: string; selectedText: string; proposedText: string; requestedAt: string; applied: boolean; appliedAt?: string; undoneAt?: string };
type VerificationRunRecord = {
  id: string;
  verifiedAt: string;
  errorsCaught: number;
  correctionsApplied: number;
  categories: Record<string, number>;
  accepted: number;
  rejected: number;
};
type AppealCaseMetadata = {
  sessionId: string;
  startedAt: string;
  generationPrompt: string;
  generatedAt?: string;
  testType: string;
  cptCodes: string[];
  documents: Array<{ type: FileKey; name: string; sizeBytes: number; lastModified: string }>;
  reviewPrompts: ReviewPromptRecord[];
  verificationRuns: VerificationRunRecord[];
};
type AnalysisDetails = {
  documentsRead: string[];
  toolCalls: Array<{ name: string; input: Record<string, unknown> }>;
  criteria: Array<{ criterion: string; status: string; rationale: string; supportType: string; evidence: Array<{ document: string; path: string; quote: string }>; openQuestion: string }>;
  openQuestions: string[];
};

const steps: Array<{ id: WorkflowStep; number: number; label: string }> = [
  { id: "upload", number: 1, label: "Upload Documents" },
  { id: "review", number: 2, label: "Review Appeal" },
  { id: "verify", number: 3, label: "Verify Appeal" },
  { id: "export", number: 4, label: "Export Appeal" },
];

const uploadFields: Array<{ key: FileKey; step: string; title: string; description: string; accept: string }> = [
  { key: "requisition", step: "01", title: "Requisition", description: "Authorization details, requested service, and denial rationale", accept: ".json,application/json" },
  { key: "clinicalDocument", step: "02", title: "Clinical document", description: "Clinical history, prior workup, findings, and treatment plan", accept: ".json,application/json" },
  { key: "policy", step: "03", title: "Medical policy", description: "Coverage criteria and documentation requirements", accept: ".md,text/markdown,text/plain" },
];

const jsonRequirements: Record<Exclude<FileKey, "policy">, Array<{ path: string; label: string }>> = {
  requisition: [
    { path: "resourceType", label: "Resource type" }, { path: "requisitionId", label: "Requisition ID" },
    { path: "orderDate", label: "Order date" }, { path: "patient.name", label: "Patient name" },
    { path: "patient.mrn", label: "Patient MRN" }, { path: "patient.dateOfBirth", label: "Patient date of birth" },
    { path: "insurance.payer", label: "Insurance payer" }, { path: "insurance.memberId", label: "Member ID" },
    { path: "orderingProvider.name", label: "Ordering provider" }, { path: "orderingProvider.specialty", label: "Provider specialty" },
    { path: "test.name", label: "Requested test/service" }, { path: "test.cptCodes", label: "CPT codes" },
    { path: "indication.clinicalStatement", label: "Clinical indication" }, { path: "indication.icd10Codes", label: "ICD-10 codes" },
    { path: "priorDetermination.determination", label: "Prior determination" }, { path: "priorDetermination.referenceNumber", label: "Authorization reference" },
    { path: "priorDetermination.denialRationale", label: "Denial rationale" }, { path: "priorDetermination.citedPolicyNumber", label: "Cited policy number" },
    { path: "priorDetermination.appealRights.submitTo", label: "Appeal submission details" },
  ],
  clinicalDocument: [
    { path: "resourceType", label: "Resource type" }, { path: "attachmentId", label: "Attachment ID" },
    { path: "documentType", label: "Document type" }, { path: "documentDate", label: "Document date" },
    { path: "linkedRequisitionId", label: "Linked requisition ID" }, { path: "author.name", label: "Clinical author" },
    { path: "author.credentials", label: "Author credentials" }, { path: "author.specialty", label: "Author specialty" },
    { path: "patient.name", label: "Patient name" }, { path: "patient.mrn", label: "Patient MRN" },
    { path: "sections.reasonForReferral", label: "Reason for referral" }, { path: "sections.historyOfPresentIllness", label: "History of present illness" },
    { path: "sections.priorDiagnosticWorkup", label: "Prior diagnostic workup" }, { path: "sections.physicalExam", label: "Physical examination" },
    { path: "sections.assessment", label: "Clinical assessment" }, { path: "sections.medicalManagementImpact", label: "Medical management impact" },
    { path: "sections.plan", label: "Clinical plan" }, { path: "sections.geneticCounseling", label: "Genetic counseling documentation" },
  ],
};

const policyRequirements = [
  { text: "# ", label: "Policy title heading" }, { text: "**Policy Number:**", label: "Policy number" },
  { text: "**Policy Title:**", label: "Policy title" }, { text: "**Effective Date:**", label: "Effective date" },
  { text: "## Application", label: "Application section" }, { text: "## Coverage Rationale", label: "Coverage rationale" },
  { text: "## Medical Records Documentation Used for Reviews", label: "Documentation requirements" },
  { text: "## Definitions", label: "Definitions section" }, { text: "## Applicable Codes", label: "Applicable codes" },
];

function hasValueAtPath(document: unknown, path: string) {
  const value = path.split(".").reduce<unknown>((current, key) => {
    if (current && typeof current === "object" && key in current) return (current as Record<string, unknown>)[key];
    return undefined;
  }, document);
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === "string") return value.trim().length > 0;
  return value !== undefined && value !== null;
}

async function validateDocument(key: FileKey, file: File): Promise<DocumentValidation> {
  try {
    const text = await file.text();
    if (key === "policy") {
      if (!file.name.toLowerCase().endsWith(".md")) return { checking: false, missing: [], error: "Must be a Markdown (.md) file." };
      return { checking: false, missing: policyRequirements.filter((requirement) => !text.includes(requirement.text)).map((requirement) => requirement.label) };
    }
    if (!file.name.toLowerCase().endsWith(".json")) return { checking: false, missing: [], error: "Must be a JSON file." };
    const parsed = JSON.parse(text) as unknown;
    return { checking: false, missing: jsonRequirements[key].filter((requirement) => !hasValueAtPath(parsed, requirement.path)).map((requirement) => requirement.label) };
  } catch {
    return { checking: false, missing: [], error: key === "policy" ? "Unable to read this file." : "This file contains invalid JSON." };
  }
}

function FileIcon({ type }: { type: "json" | "md" }) {
  return (
    <div className={`file-icon ${type === "md" ? "file-icon-policy" : ""}`} aria-hidden="true">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7">
        <path d="M7 2.75h6.3L18.5 8v13.25H7z" /><path d="M13 2.75V8h5.5" />
        {type === "json" ? <path d="M10.5 12.25c-.8 0-1 .45-1 1.1v.4c0 .65-.2 1.1-1 1.1.8 0 1 .45 1 1.1v.4c0 .65.2 1.1 1 1.1M15 12.25c.8 0 1 .45 1 1.1v.4c0 .65.2 1.1 1 1.1-.8 0-1 .45-1 1.1v.4c0 .65-.2 1.1-1 1.1" /> : <path d="M9.5 17v-4.5l2 2 2-2V17M15 12.5h2v4.5" />}
      </svg>
    </div>
  );
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

function newSessionMetadata(): AppealCaseMetadata {
  return {
    sessionId: typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `appeal-${Date.now()}`,
    startedAt: new Date().toISOString(),
    generationPrompt: "",
    testType: "Not documented",
    cptCodes: [],
    documents: [],
    reviewPrompts: [],
    verificationRuns: [],
  };
}

function countWords(text: string) {
  return text.trim() ? text.trim().split(/\s+/).length : 0;
}

function readAppealEditor(editor: HTMLElement | null, fallback: string) {
  if (!editor) return fallback;
  if (!editor.querySelector("[data-editor-decoration]")) {
    return editor.innerText;
  }
  const editorCopy = editor.cloneNode(true) as HTMLElement;
  editorCopy.querySelectorAll("[data-editor-decoration]").forEach((element) => element.remove());
  editorCopy.style.position = "fixed";
  editorCopy.style.left = "-10000px";
  editorCopy.style.top = "0";
  editorCopy.style.opacity = "0";
  editorCopy.style.pointerEvents = "none";
  editorCopy.style.whiteSpace = "pre-wrap";
  document.body.appendChild(editorCopy);
  const text = editorCopy.innerText;
  editorCopy.remove();
  return text;
}

function expandToSentence(text: string, start: number, end: number): TextSelection {
  if (start === end) return { start, end, text: "" };

  if (typeof Intl.Segmenter === "function") {
    const segments = Array.from(new Intl.Segmenter("en", { granularity: "sentence" }).segment(text));
    const first = segments.find((segment) => start >= segment.index && start < segment.index + segment.segment.length);
    const last = [...segments].reverse().find((segment) => end > segment.index && end <= segment.index + segment.segment.length);
    if (first && last) {
      const sentenceStart = first.index;
      const sentenceEnd = last.index + last.segment.length;
      return { start: sentenceStart, end: sentenceEnd, text: text.slice(sentenceStart, sentenceEnd) };
    }
  }

  const before = text.slice(0, start);
  const after = text.slice(end);
  const previousBoundary = Math.max(before.lastIndexOf("."), before.lastIndexOf("!"), before.lastIndexOf("?"), before.lastIndexOf("\n"));
  const nextMatch = after.match(/[.!?](?:\s|$)|\n/);
  const sentenceStart = previousBoundary < 0 ? 0 : previousBoundary + 1;
  const sentenceEnd = nextMatch?.index === undefined ? text.length : end + nextMatch.index + (nextMatch[0].startsWith("\n") ? 0 : 1);
  return { start: sentenceStart, end: sentenceEnd, text: text.slice(sentenceStart, sentenceEnd) };
}

export default function Home() {
  const editorRef = useRef<HTMLDivElement>(null);
  const attachmentInputRef = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<SelectedFiles>({ requisition: null, clinicalDocument: null, policy: null });
  const [documentValidation, setDocumentValidation] = useState<Record<FileKey, DocumentValidation>>({
    requisition: { checking: false, missing: [] },
    clinicalDocument: { checking: false, missing: [] },
    policy: { checking: false, missing: [] },
  });
  const [currentStep, setCurrentStep] = useState<WorkflowStep>("upload");
  const [appeal, setAppeal] = useState("");
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const [exportType, setExportType] = useState<"pdf" | "txt">("pdf");
  const [email, setEmail] = useState("");
  const [selection, setSelection] = useState<TextSelection | null>(null);
  const [modalSelection, setModalSelection] = useState<TextSelection | null>(null);
  const [selectionMenu, setSelectionMenu] = useState<MenuPosition | null>(null);
  const [selectionMenuKind, setSelectionMenuKind] = useState<"selection" | "revision">("selection");
  const [activeModal, setActiveModal] = useState<"prompt" | "source" | null>(null);
  const [revisionPrompt, setRevisionPrompt] = useState("");
  const [sourceMatches, setSourceMatches] = useState<SourceMatch[]>([]);
  const [workingAction, setWorkingAction] = useState(false);
  const [revisionPreview, setRevisionPreview] = useState<RevisionPreview | null>(null);
  const [changedRange, setChangedRange] = useState<ChangedRange | null>(null);
  const [undoVersion, setUndoVersion] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [verificationRan, setVerificationRan] = useState(false);
  const [verificationCorrections, setVerificationCorrections] = useState<VerificationCorrection[]>([]);
  const [chatPrompt, setChatPrompt] = useState("");
  const [chatError, setChatError] = useState("");
  const [showDocumentCheck, setShowDocumentCheck] = useState(false);
  const [caseMetadata, setCaseMetadata] = useState<AppealCaseMetadata>(() => newSessionMetadata());
  const [activeReviewPromptId, setActiveReviewPromptId] = useState<string | null>(null);
  const [analysisDetails, setAnalysisDetails] = useState<AnalysisDetails | null>(null);

  const ready = useMemo(
    () => Object.values(files).every(Boolean) && Object.values(documentValidation).every((result) => !result.checking && !result.error && result.missing.length === 0),
    [files, documentValidation],
  );
  const currentIndex = steps.findIndex((step) => step.id === currentStep);

  useLayoutEffect(() => {
    if (currentStep !== "review") return;
    const editor = editorRef.current;
    if (!editor || document.activeElement === editor) return;

    if (changedRange) {
      const before = document.createTextNode(appeal.slice(0, changedRange.start));
      const mark = document.createElement("span");
      mark.className = "revised-passage";
      mark.textContent = appeal.slice(changedRange.start, changedRange.end);
      const after = document.createTextNode(appeal.slice(changedRange.end));
      editor.replaceChildren(before, mark, after);
      return;
    }

    if (editor.innerText !== appeal) editor.textContent = appeal;
  }, [appeal, changedRange, currentStep]);

  function moveTo(step: WorkflowStep) {
    setCurrentStep(step);
    setError("");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function setAndValidateFile(key: FileKey, file: File | null) {
    setFiles((current) => ({ ...current, [key]: file }));
    setError("");
    if (!file) {
      setDocumentValidation((current) => ({ ...current, [key]: { checking: false, missing: [] } }));
      return;
    }
    setDocumentValidation((current) => ({ ...current, [key]: { checking: true, missing: [] } }));
    const result = await validateDocument(key, file);
    setDocumentValidation((current) => ({ ...current, [key]: result }));
  }

  async function selectFile(key: FileKey, event: ChangeEvent<HTMLInputElement>) {
    await setAndValidateFile(key, event.target.files?.[0] ?? null);
  }

  async function attachChatFiles(event: ChangeEvent<HTMLInputElement>) {
    setChatError("");
    for (const file of Array.from(event.target.files ?? [])) {
      const name = file.name.toLowerCase();
      let key: FileKey | null = name.endsWith(".md") ? "policy" : name.includes("clinical") ? "clinicalDocument" : name.includes("requisition") ? "requisition" : null;
      if (!key && name.endsWith(".json")) {
        try {
          const parsed = JSON.parse(await file.text()) as Record<string, unknown>;
          key = parsed.resourceType === "ClinicalDocument" || "sections" in parsed ? "clinicalDocument" : "requisitionId" in parsed ? "requisition" : null;
        } catch {
          key = files.requisition ? "clinicalDocument" : "requisition";
        }
      }
      if (key) await setAndValidateFile(key, file);
      else setChatError(`${file.name} could not be matched to a requisition, clinical document, or policy.`);
    }
    event.target.value = "";
  }

  function submitChat(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!chatPrompt.trim()) return setChatError("Enter a message asking the assistant to generate the appeal.");
    setChatError("");
    setShowDocumentCheck(true);
  }

  async function generateAppeal() {
    if (!ready) return setError("Upload all three required documents and resolve validation issues before generating an appeal.");
    setLoading(true);
    setError("");
    setAppeal("");
    setAnalysisDetails(null);
    const formData = new FormData();
    Object.entries(files).forEach(([key, file]) => { if (file) formData.append(key, file); });
    formData.append("userRequest", chatPrompt.trim());

    let testType = "Not documented";
    let cptCodes: string[] = [];
    if (files.requisition) {
      try {
        const requisition = JSON.parse(await files.requisition.text()) as { test?: { name?: unknown; cptCodes?: Array<{ code?: unknown }> } };
        if (typeof requisition.test?.name === "string" && requisition.test.name.trim()) testType = requisition.test.name.trim();
        cptCodes = [...new Set((requisition.test?.cptCodes ?? []).map((item) => typeof item.code === "string" ? item.code.trim() : "").filter(Boolean))];
      } catch {
        // File validation reports malformed JSON separately.
      }
    }
    const sessionMetadata: AppealCaseMetadata = {
      ...newSessionMetadata(),
      generationPrompt: chatPrompt.trim(),
      testType,
      cptCodes,
      documents: (Object.entries(files) as Array<[FileKey, File | null]>).flatMap(([type, file]) => file ? [{ type, name: file.name, sizeBytes: file.size, lastModified: new Date(file.lastModified).toISOString() }] : []),
    };
    setCaseMetadata(sessionMetadata);

    try {
      const response = await fetch("/api/generate", { method: "POST", body: formData });
      const data = (await response.json()) as { appeal?: string; analysis?: AnalysisDetails; error?: string };
      if (!response.ok || !data.appeal) throw new Error(data.error ?? "The appeal could not be generated.");
      setAppeal(data.appeal);
      setAnalysisDetails(data.analysis ?? null);
      setCaseMetadata((current) => ({ ...current, generatedAt: new Date().toISOString() }));
      setShowDocumentCheck(false);
      moveTo("review");
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "The appeal could not be generated.");
    } finally {
      setLoading(false);
    }
  }

  async function copyAppeal() {
    await navigator.clipboard.writeText(readAppealEditor(editorRef.current, appeal));
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  }

  async function exportAppeal() {
    setExporting(true);
    setError("");
    try {
      if (exportType === "txt") {
        downloadBlob(new Blob([appeal], { type: "text/plain;charset=utf-8" }), "insurance-appeal-letter.txt");
      } else {
        const response = await fetch("/api/export/pdf", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ appeal }),
        });
        if (!response.ok) throw new Error("The PDF could not be created.");
        downloadBlob(await response.blob(), "insurance-appeal-letter.pdf");
      }
      const exportedAt = new Date().toISOString();
      const metadata = {
        schemaVersion: "1.0",
        ...caseMetadata,
        completedAt: exportedAt,
        export: { format: exportType, exportedAt },
        finalAppeal: { characterCount: appeal.length, wordCount: countWords(appeal) },
        analysisDetails,
        summary: {
          reviewPromptCount: caseMetadata.reviewPrompts.length,
          appliedReviewChangeCount: caseMetadata.reviewPrompts.filter((item) => item.applied && !item.undoneAt).length,
          verificationRunCount: caseMetadata.verificationRuns.length,
          errorsCaught: caseMetadata.verificationRuns.reduce((total, run) => total + run.errorsCaught, 0),
        },
      };
      downloadBlob(new Blob([JSON.stringify(metadata, null, 2)], { type: "application/json;charset=utf-8" }), "appeal-metadata.json");
    } catch (exportError) {
      setError(exportError instanceof Error ? exportError.message : "The file could not be downloaded.");
    } finally {
      setExporting(false);
    }
  }

  function captureSelection(): TextSelection | null {
    const editor = editorRef.current;
    const browserSelection = window.getSelection();
    if (!editor || !browserSelection || browserSelection.rangeCount === 0 || browserSelection.isCollapsed) {
      setSelection(null);
      setSelectionMenu(null);
      return null;
    }

    const range = browserSelection.getRangeAt(0);
    if (!editor.contains(range.commonAncestorContainer)) return null;
    const before = range.cloneRange();
    before.selectNodeContents(editor);
    before.setEnd(range.startContainer, range.startOffset);
    const start = before.toString().length;
    const end = start + range.toString().length;
    const currentAppeal = readAppealEditor(editor, appeal);
    const expanded = expandToSentence(currentAppeal, start, end);
    const nextSelection = expanded.text.trim() ? expanded : null;
    setSelection(nextSelection);
    setSelectionMenu(null);
    return nextSelection;
  }

  function openSelectionContextMenu(event: ReactMouseEvent<HTMLDivElement>) {
    const clickedRevision = (event.target as HTMLElement).closest(".revised-passage");
    let menuSelection = clickedRevision ? selection : captureSelection() ?? selection;
    if (clickedRevision && changedRange) {
      menuSelection = {
        start: changedRange.start,
        end: changedRange.end,
        text: appeal.slice(changedRange.start, changedRange.end),
      };
      setSelection(menuSelection);
      setSelectionMenuKind("revision");
    } else {
      setSelectionMenuKind("selection");
    }
    if (!menuSelection) return;
    event.preventDefault();
    const menuWidth = 218;
    const menuHeight = clickedRevision ? 125 : 86;
    const verticalOffset = 14;
    const fitsBelow = event.clientY + verticalOffset + menuHeight <= window.innerHeight - 12;
    setSelectionMenu({
      left: Math.max(12, Math.min(event.clientX - menuWidth / 2, window.innerWidth - menuWidth - 12)),
      top: fitsBelow ? event.clientY + verticalOffset : Math.max(12, event.clientY - menuHeight - verticalOffset),
      placement: fitsBelow ? "below" : "above",
    });
  }

  async function showPromptChange(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const targetSelection = modalSelection ?? selection;
    if (!targetSelection || !revisionPrompt.trim()) return;
    setWorkingAction(true);
    setError("");
    try {
      const currentAppeal = readAppealEditor(editorRef.current, appeal);
      const response = await fetch("/api/revise", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ selectedText: targetSelection.text, instruction: revisionPrompt, appeal: currentAppeal }),
      });
      const data = (await response.json()) as { replacement?: string; error?: string };
      if (!response.ok || !data.replacement) throw new Error(data.error ?? "The text could not be revised.");
      const proposedText = data.replacement;
      setRevisionPreview({ original: targetSelection.text, replacement: proposedText });
      const promptId = crypto.randomUUID();
      setActiveReviewPromptId(promptId);
      setCaseMetadata((current) => ({
        ...current,
        reviewPrompts: [...current.reviewPrompts, {
          id: promptId,
          prompt: revisionPrompt.trim(),
          selectedText: targetSelection.text,
          proposedText,
          requestedAt: new Date().toISOString(),
          applied: false,
        }],
      }));
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : "The text could not be revised.");
    } finally {
      setWorkingAction(false);
    }
  }

  function applyReviewedChange() {
    const targetSelection = modalSelection ?? selection;
    if (!targetSelection || !revisionPreview) return;
    const previousVersion = readAppealEditor(editorRef.current, appeal);
    const nextVersion = previousVersion.slice(0, targetSelection.start) + revisionPreview.replacement + previousVersion.slice(targetSelection.end);
    setUndoVersion(previousVersion);
    setAppeal(nextVersion);
    setChangedRange({ start: targetSelection.start, end: targetSelection.start + revisionPreview.replacement.length });
    setVerificationRan(false);
    setVerificationCorrections([]);
    setSelection(null);
    setModalSelection(null);
    setSelectionMenu(null);
    setRevisionPrompt("");
    setRevisionPreview(null);
    setActiveModal(null);
    if (activeReviewPromptId) {
      setCaseMetadata((current) => ({ ...current, reviewPrompts: current.reviewPrompts.map((item) => item.id === activeReviewPromptId ? { ...item, applied: true, appliedAt: new Date().toISOString() } : item) }));
      setActiveReviewPromptId(null);
    }
  }

  function undoPromptChange() {
    if (!undoVersion) return;
    if (editorRef.current) editorRef.current.textContent = undoVersion;
    setAppeal(undoVersion);
    setUndoVersion(null);
    setChangedRange(null);
    setSelection(null);
    setSelectionMenu(null);
    setSelectionMenuKind("selection");
    setCaseMetadata((current) => {
      const lastApplied = [...current.reviewPrompts].reverse().find((item) => item.applied && !item.undoneAt);
      return lastApplied ? { ...current, reviewPrompts: current.reviewPrompts.map((item) => item.id === lastApplied.id ? { ...item, undoneAt: new Date().toISOString() } : item) } : current;
    });
  }

  async function findSources() {
    const targetSelection = modalSelection ?? selection;
    if (!targetSelection || !files.requisition || !files.clinicalDocument) return;
    setModalSelection(targetSelection);
    setActiveModal("source");
    setSourceMatches([]);
    setWorkingAction(true);
    setError("");
    const formData = new FormData();
    formData.append("selectedText", targetSelection.text);
    formData.append("requisition", files.requisition);
    formData.append("clinicalDocument", files.clinicalDocument);
    try {
      const response = await fetch("/api/source", { method: "POST", body: formData });
      const data = (await response.json()) as { sources?: SourceMatch[]; error?: string };
      if (!response.ok || !data.sources) throw new Error(data.error ?? "Sources could not be located.");
      setSourceMatches(data.sources);
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : "Sources could not be located.");
      setActiveModal(null);
    } finally {
      setWorkingAction(false);
    }
  }

  async function completeAppeal(appealOverride?: string, forceVerification = false) {
    const currentAppeal = appealOverride ?? readAppealEditor(editorRef.current, appeal);
    const editorChanged = currentAppeal !== appeal;
    if (!forceVerification && verificationRan && !editorChanged) {
      if (verificationCorrections.length === 0) moveTo("export");
      return;
    }
    if (!files.requisition || !files.clinicalDocument || !files.policy) return;
    setVerifying(true);
    setError("");
    const formData = new FormData();
    setAppeal(currentAppeal);
    if (editorChanged) {
      setVerificationRan(false);
      setVerificationCorrections([]);
    }
    formData.append("appeal", currentAppeal);
    formData.append("requisition", files.requisition);
    formData.append("clinicalDocument", files.clinicalDocument);
    formData.append("policy", files.policy);
    try {
      const response = await fetch("/api/verify", { method: "POST", body: formData });
      const data = (await response.json()) as { changes?: Array<{ originalText: string; replacementText: string; reason: string; category: string }>; error?: string };
      if (!response.ok || !data.changes) throw new Error(data.error ?? "The appeal could not be verified.");
      const verificationChanges = data.changes;

      let correctedAppeal = currentAppeal;
      let searchFrom = 0;
      const corrections: VerificationCorrection[] = [];
      const runId = crypto.randomUUID();
      verificationChanges.forEach((change, index) => {
        let start = correctedAppeal.indexOf(change.originalText, searchFrom);
        if (start < 0) start = correctedAppeal.indexOf(change.originalText);
        if (start < 0) return;
        correctedAppeal = correctedAppeal.slice(0, start) + change.replacementText + correctedAppeal.slice(start + change.originalText.length);
        const end = start + change.replacementText.length;
        corrections.push({ id: `verification-${Date.now()}-${index}`, runId, start, end, originalText: change.originalText, reason: change.reason, category: change.category });
        searchFrom = end;
      });
      const categories = verificationChanges.reduce<Record<string, number>>((counts, change) => ({ ...counts, [change.category]: (counts[change.category] ?? 0) + 1 }), {});
      setCaseMetadata((current) => ({
        ...current,
        verificationRuns: [...current.verificationRuns, {
          id: runId,
          verifiedAt: new Date().toISOString(),
          errorsCaught: verificationChanges.length,
          correctionsApplied: corrections.length,
          categories,
          accepted: 0,
          rejected: 0,
        }],
      }));
      setAppeal(correctedAppeal);
      setChangedRange(null);
      setUndoVersion(null);
      setVerificationCorrections(corrections);
      setVerificationRan(true);
      if (corrections.length === 0) moveTo("export");
    } catch (verificationError) {
      setError(verificationError instanceof Error ? verificationError.message : "The appeal could not be verified.");
    } finally {
      setVerifying(false);
    }
  }

  async function continueToVerification() {
    const currentAppeal = readAppealEditor(editorRef.current, appeal);
    setAppeal(currentAppeal);
    setVerificationRan(false);
    setVerificationCorrections([]);
    setChangedRange(null);
    setUndoVersion(null);
    moveTo("verify");
    await completeAppeal(currentAppeal, true);
  }

  function resolveVerificationCorrection(id: string, accept: boolean) {
    const correction = verificationCorrections.find((item) => item.id === id);
    if (!correction) return;
    setCaseMetadata((current) => ({
      ...current,
      verificationRuns: current.verificationRuns.map((run) => run.id === correction.runId ? { ...run, accepted: run.accepted + (accept ? 1 : 0), rejected: run.rejected + (accept ? 0 : 1) } : run),
    }));
    if (accept) {
      setVerificationCorrections((current) => current.filter((item) => item.id !== id));
      return;
    }
    const replacementLength = correction.end - correction.start;
    const delta = correction.originalText.length - replacementLength;
    setAppeal((current) => current.slice(0, correction.start) + correction.originalText + current.slice(correction.end));
    setVerificationCorrections((current) => current.filter((item) => item.id !== id).map((item) => item.start > correction.start ? { ...item, start: item.start + delta, end: item.end + delta } : item));
  }

  function renderAppealContent() {
    if (verificationCorrections.length) {
      const ordered = [...verificationCorrections].sort((a, b) => a.start - b.start);
      const parts = [];
      let cursor = 0;
      ordered.forEach((correction, index) => {
        parts.push(appeal.slice(cursor, correction.start));
        parts.push(
          <span className="verification-passage" key={correction.id} title={correction.reason}>
            {appeal.slice(correction.start, correction.end)}
            <sup className="correction-footnote" contentEditable={false} data-editor-decoration="true" aria-label={`Verification finding ${index + 1}`}>{index + 1}</sup>
            <span className="correction-controls" contentEditable={false}>
              <button className="accept-correction" type="button" aria-label="Accept correction" title="Accept correction" onMouseDown={(event) => event.preventDefault()} onClick={() => resolveVerificationCorrection(correction.id, true)} />
              <button className="reject-correction" type="button" aria-label="Reject correction" title="Restore original version" onMouseDown={(event) => event.preventDefault()} onClick={() => resolveVerificationCorrection(correction.id, false)} />
            </span>
          </span>,
        );
        cursor = correction.end;
      });
      parts.push(appeal.slice(cursor));
      return parts;
    }
    if (changedRange) return <>{appeal.slice(0, changedRange.start)}<span className="revised-passage">{appeal.slice(changedRange.start, changedRange.end)}</span>{appeal.slice(changedRange.end)}</>;
    return appeal;
  }

  return (
    <main className="app-shell">
      <header className="site-header">
        <button className="brand brand-button" onClick={() => moveTo("upload")} aria-label="TELCOR Appeal Assistant home">
          <Image className="telcor-logo" src="/telcor-logo.svg" alt="TELCOR" width={185} height={32} priority />
          <span className="product-name">Appeal Assistant</span>
        </button>
        <nav className="process-steps" aria-label="Appeal creation progress">
        {steps.map((step, index) => (
          <div className="process-item" key={step.id}>
            <button
              className={`process-step ${index === currentIndex ? "process-active" : ""} ${index < currentIndex ? "process-complete" : ""}`}
              onClick={() => index < currentIndex && moveTo(step.id)}
              disabled={index > currentIndex}
              aria-current={index === currentIndex ? "step" : undefined}
            >
              <span className="process-number">{index < currentIndex ? "✓" : step.number}</span>
              <span><small>Step {step.number}</small>{step.label}</span>
            </button>
            {index < steps.length - 1 ? <span className={`process-line ${index < currentIndex ? "process-line-active" : ""}`} aria-hidden="true" /> : null}
          </div>
        ))}
      </nav>
        <div className="secure-label"><span className="secure-dot" /> Secure document workspace</div>
      </header>      

      {currentStep === "upload" ? (
        <section className="chat-workspace" aria-label="Appeal assistant chat">
          <div className="chat-heading"><span className="section-kicker">Appeal intake</span><h1>What can I help you appeal?</h1><p>Attach the case documents and tell the assistant what you need.</p></div>
          <div className="chat-thread"><div className="assistant-avatar">T</div><div className="assistant-message"><strong>TELCOR Appeal Assistant</strong><p>Upload a requisition, clinical document, and medical policy. Then ask me to generate the appeal and include any emphasis or instructions that matter.</p></div></div>
          <form className="chat-composer" onSubmit={submitChat}>
            {Object.values(files).some(Boolean) ? <div className="attachment-list">{Object.entries(files).map(([key, file]) => file ? <span className="attachment-chip" key={key}>{file.name}<button type="button" onClick={() => setAndValidateFile(key as FileKey, null)} aria-label={`Remove ${file.name}`}>×</button></span> : null)}</div> : null}
            <textarea value={chatPrompt} onChange={(event) => setChatPrompt(event.target.value)} placeholder="Generate an appeal using the attached documents. Emphasize medical necessity and respond to each denial reason…" />
            <div className="composer-actions"><input ref={attachmentInputRef} className="sr-only" type="file" multiple accept=".json,.md,application/json,text/markdown" onChange={attachChatFiles} /><button className="attach-button" type="button" onClick={() => attachmentInputRef.current?.click()}><span>＋</span> Attach documents</button><span className="composer-count">{Object.values(files).filter(Boolean).length} of 3 documents</span><button className="chat-send" type="submit" aria-label="Submit appeal request">→</button></div>
          </form>
          {chatError ? <div className="error-message" role="alert">{chatError}</div> : null}
        </section>
      ) : null}

      {showDocumentCheck ? (
        <div className="modal-backdrop document-check-backdrop"><section className="document-check-modal" role="dialog" aria-modal="true" aria-labelledby="document-check-title">
          <button className="modal-close" type="button" onClick={() => !loading && setShowDocumentCheck(false)} aria-label="Close">×</button>
          <div className="workspace-heading"><div><span className="section-kicker">Document verification</span><h2 id="document-check-title">Verify case documents</h2><p>Replace incorrect files or upload anything missing before generation.</p></div><span className={`status-pill ${ready ? "status-ready" : ""}`}>{ready ? "All documents verified" : `${Object.values(files).filter(Boolean).length} of 3 uploaded`}</span></div>
          <div className="upload-grid">{uploadFields.map((field) => { const file = files[field.key]; const validation = documentValidation[field.key]; const hasIssues = Boolean(file && (validation.error || validation.missing.length)); return <label className={`upload-card ${file && !hasIssues && !validation.checking ? "upload-complete" : ""} ${hasIssues ? "upload-invalid" : ""}`} key={field.key}><input type="file" accept={field.accept} onChange={(event) => selectFile(field.key, event)} /><span className="step-number">{field.step}</span><FileIcon type={field.key === "policy" ? "md" : "json"} /><span className="upload-title">{field.title}</span><span className="upload-description">{field.description}</span>{!file ? <div className="document-issues"><strong>Missing document</strong><p>Upload the required {field.title.toLowerCase()}.</p></div> : null}{validation.checking ? <div className="document-checking"><span className="spinner dark-spinner" /> Checking requirements…</div> : null}{validation.error ? <div className="document-issues"><strong>Incorrect file</strong><p>{validation.error}</p></div> : null}{validation.missing.length ? <div className="document-issues"><strong>Missing information</strong><ul>{validation.missing.map((item) => <li key={item}>{item}</li>)}</ul></div> : null}<span className="file-choice">{file ? <><span className={`checkmark ${hasIssues ? "issue-mark" : ""}`}>{hasIssues ? "!" : "✓"}</span><span className="file-name">{file.name}</span></> : <><span className="plus">+</span> Upload {field.key === "policy" ? ".md" : ".json"}</>}</span></label>; })}</div>
          <div className="action-row"><div className="privacy-note">Files are checked locally before being sent.</div><button className="generate-button" type="button" onClick={generateAppeal} disabled={!ready || loading}>{loading ? <span className="spinner" /> : null}{loading ? "Generating appeal…" : "Generate appeal"}</button></div>
          {error ? <div className="error-message" role="alert">{error}</div> : null}
        </section></div>
      ) : null}

      {currentStep === "review" ? (
        <section className="stage-page review-page" aria-label="Review appeal">
          <div className="stage-heading">
            <div><span className="section-kicker">Step 2 of 4</span><h1>Review the appeal</h1><p>Edit the draft and confirm its clinical facts, identifiers, and policy references.</p></div>
            <div className="result-actions"><button type="button" onClick={copyAppeal}>{copied ? "Copied" : "Copy text"}</button></div>
          </div>
          <div className="review-workspace">
          <article className="letter-paper editable-letter">
            <div className="letter-toolbar">
              <div className="letter-monogram">T</div>
              <span className="editing-badge"><span /> Editing enabled</span>
            </div>
            <div
              ref={editorRef}
              id="appeal-editor"
              className="appeal-editor"
              contentEditable
              suppressContentEditableWarning
              role="textbox"
              aria-label="Edit appeal letter"
              aria-multiline="true"
              onMouseUp={(event) => { if (event.button === 0) captureSelection(); }}
              onKeyUp={captureSelection}
              onContextMenu={openSelectionContextMenu}
              onBlur={(event) => {
                const editedAppeal = readAppealEditor(event.currentTarget, appeal);
                setAppeal(editedAppeal);
                if (editedAppeal !== appeal) {
                  setChangedRange(null);
                  setUndoVersion(null);
                }
                setVerificationRan(false);
                setVerificationCorrections([]);
                setSelection(null);
                setSelectionMenu(null);
              }}
              spellCheck="true"
            ></div>
            {selection && selectionMenu ? (
              <div
                className={`selection-tools selection-tools-context selection-tools-${selectionMenu.placement}`}
                role="menu"
                aria-label="Selected text actions"
                style={{ left: selectionMenu.left, top: selectionMenu.top }}
                onMouseDown={(event) => event.preventDefault()}
              >
                {selectionMenuKind === "revision" ? <button type="button" onClick={undoPromptChange}>Undo</button> : null}
                <button type="button" onMouseDown={(event) => { event.preventDefault(); if (selection) { setModalSelection(selection); void findSources(); } }}>Show source</button>
                <button type="button" onMouseDown={(event) => { event.preventDefault(); if (selection) { setModalSelection(selection); setActiveModal("prompt"); setSelectionMenu(null); } }}>Prompt change</button>
              </div>
            ) : null}
          </article>
          <aside className="review-analysis" aria-labelledby="review-analysis-title">
            <div className="review-analysis-heading"><span className="section-kicker">Policy evaluation</span><h2 id="review-analysis-title">Analysis details</h2><p>Compare the draft against the criteria and evidence evaluated during generation.</p></div>
            {!analysisDetails?.criteria.length ? <p className="analysis-empty">No criterion analysis was recorded. Generate a new appeal to capture analysis details.</p> : <div className="review-criteria-list">
              {analysisDetails.criteria.map((criterion, index) => <article className="review-criterion" key={`${criterion.criterion}-${index}`}>
                <div className="criterion-heading"><span className={`criterion-status status-${criterion.status}`}>{criterion.status}</span><span className="support-type">{criterion.supportType}</span></div>
                <h3>{criterion.criterion}</h3><p>{criterion.rationale}</p>
                <details><summary>{criterion.evidence.length} source citation{criterion.evidence.length === 1 ? "" : "s"}</summary>
                  {criterion.evidence.length ? <div className="criterion-evidence">{criterion.evidence.map((evidence, evidenceIndex) => <div key={`${evidence.path}-${evidenceIndex}`}><span>{evidence.document}</span><code>{evidence.path}</code><blockquote>“{evidence.quote}”</blockquote></div>)}</div> : <p className="no-evidence">No direct citation was returned.</p>}
                </details>
                <p className="criterion-question"><strong>Open question:</strong> {criterion.openQuestion || "None."}</p>
              </article>)}
            </div>}
          </aside>
          </div>
          {error ? <div className="error-message" role="alert">{error}</div> : null}
          <p className="review-warning">AI-generated draft. A qualified clinician should verify every fact and policy reference before submission.</p>
          <div className="review-footer">
            <button className="secondary-button" type="button" onClick={() => moveTo("upload")}>← Back to documents</button>
            <button className="approve-button" type="button" onClick={continueToVerification}>Continue to verification →</button>
          </div>
        </section>
      ) : null}

      {currentStep === "verify" ? (
        <section className="stage-page" aria-label="Verify appeal">
          <div className="stage-heading"><div><span className="section-kicker">Step 3 of 4</span><h1>Verify the appeal</h1><p>Check the completed draft against the uploaded documents and required appeal structure.</p></div></div>
          {verificationCorrections.length ? <aside className="verification-review-notice" role="status"><div className="verification-notice-heading"><span>{verificationCorrections.length}</span><div><strong>Verification findings</strong><p>Each number corresponds to an outlined passage below. Use the check or X to review every correction.</p></div></div><ol className="verification-findings">{[...verificationCorrections].sort((a, b) => a.start - b.start).map((correction) => <li key={correction.id}><span>{correction.category}</span>{correction.reason}</li>)}</ol></aside> : !verificationRan ? <div className="verify-ready"><strong>Ready for verification</strong><p>Complete Appeal will check document accuracy and required letter structure before export.</p></div> : null}
          <article className="letter-paper verification-letter"><div className="letter-toolbar"><div className="letter-monogram">T</div><span className="editing-badge">Verification copy</span></div><div ref={editorRef} className="appeal-editor verification-editor">{renderAppealContent()}</div></article>
          {error ? <div className="error-message" role="alert">{error}</div> : null}
          <div className="review-footer"><button className="secondary-button" type="button" onClick={() => moveTo("review")}>← Back to review</button><button className="approve-button" type="button" onClick={() => completeAppeal()} disabled={verifying || (verificationRan && verificationCorrections.length > 0)}><span>✓</span> Complete appeal</button></div>
        </section>
      ) : null}

      {currentStep === "export" ? (
        <section className="stage-page export-page" aria-label="Export appeal">
          <div className="stage-heading export-heading"><div><span className="section-kicker">Step 4 of 4</span><h1>Your appeal is ready</h1><p>Download the approved letter or prepare it to share with a recipient.</p></div><span className="approved-badge">✓ Approved</span></div>
          <div className="export-grid">
            <div className="export-panel">
              <span className="section-kicker">Download</span><h2>Choose a file format</h2>
              <div className="format-options">
                <label className={`format-card ${exportType === "pdf" ? "format-selected" : ""}`}><input type="radio" name="format" checked={exportType === "pdf"} onChange={() => setExportType("pdf")} /><span className="format-icon">PDF</span><span><strong>PDF document</strong><small>Best for submitting or printing</small></span><span className="radio-mark" /></label>
                <label className={`format-card ${exportType === "txt" ? "format-selected" : ""}`}><input type="radio" name="format" checked={exportType === "txt"} onChange={() => setExportType("txt")} /><span className="format-icon txt-icon">TXT</span><span><strong>Plain text</strong><small>Best for copying into a portal</small></span><span className="radio-mark" /></label>
              </div>
              <button className="generate-button download-button" type="button" onClick={exportAppeal} disabled={exporting}>{exporting ? <span className="spinner" /> : null}{exporting ? "Preparing file…" : `Download .${exportType}`}</button>
            </div>
            <div className="export-panel share-panel">
              <div className="coming-soon">Coming soon</div><span className="section-kicker">Share securely</span><h2>Email a copy</h2><p>Send the approved appeal directly to an authorized recipient.</p>
              <label className="email-label">Recipient email<input type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="appeals@insurance.com" /></label>
              <button className="secondary-button share-button" type="button" disabled>Share appeal</button><small className="feature-note">Email delivery is not enabled yet.</small>
            </div>
          </div>
          <section className="analysis-panel" aria-labelledby="analysis-details-title">
            <div className="analysis-heading"><div><span className="section-kicker">Generation trace</span><h2 id="analysis-details-title">Analysis details</h2></div><span className="status-pill status-ready">{analysisDetails?.criteria.length ?? 0} criteria evaluated</span></div>
            {!analysisDetails ? <p className="analysis-empty">No generation analysis was recorded for this appeal.</p> : <>
              <div className="analysis-summary-grid">
                <article><h3>Documents read</h3><ul>{analysisDetails.documentsRead.map((document) => <li key={document}>{document}</li>)}</ul></article>
                <article><h3>Tools called</h3><ol>{analysisDetails.toolCalls.map((call, index) => <li key={`${call.name}-${index}`}><code>{call.name}</code></li>)}</ol></article>
                <article><h3>Open questions</h3>{analysisDetails.openQuestions.length ? <ul>{analysisDetails.openQuestions.map((question) => <li key={question}>{question}</li>)}</ul> : <p>None recorded.</p>}</article>
              </div>
              <div className="criteria-list">{analysisDetails.criteria.map((criterion, index) => <article className="criterion-card" key={`${criterion.criterion}-${index}`}>
                <div className="criterion-heading"><span className={`criterion-status status-${criterion.status}`}>{criterion.status}</span><span className="support-type">{criterion.supportType}</span></div>
                <h3>{criterion.criterion}</h3><p>{criterion.rationale}</p>
                {criterion.evidence.length ? <details><summary>{criterion.evidence.length} source citation{criterion.evidence.length === 1 ? "" : "s"}</summary><div className="criterion-evidence">{criterion.evidence.map((evidence, evidenceIndex) => <div key={`${evidence.path}-${evidenceIndex}`}><span>{evidence.document}</span><code>{evidence.path}</code><blockquote>“{evidence.quote}”</blockquote></div>)}</div></details> : <p className="no-evidence">No direct source citation was returned.</p>}
                {criterion.openQuestion ? <p className="criterion-question"><strong>Open question:</strong> {criterion.openQuestion}</p> : null}
              </article>)}</div>
            </>}
          </section>
          {error ? <div className="error-message" role="alert">{error}</div> : null}
          <div className="review-footer export-footer"><button className="secondary-button" type="button" onClick={() => moveTo("verify")}>← Back to verification</button><button className="text-button" type="button" onClick={() => moveTo("upload")}>Start a new appeal</button></div>
        </section>
      ) : null}

      {activeModal === "prompt" && modalSelection ? (
        <div className="modal-backdrop" role="presentation" onMouseDown={() => { if (!workingAction) { setActiveModal(null); setRevisionPreview(null); setModalSelection(null); } }}>
          <section className="action-modal" role="dialog" aria-modal="true" aria-labelledby="prompt-modal-title" onMouseDown={(event) => event.stopPropagation()}>
            <button className="modal-close" type="button" onClick={() => { setActiveModal(null); setRevisionPreview(null); setModalSelection(null); }} aria-label="Close">×</button>
            {revisionPreview ? (
              <>
                <span className="section-kicker">Review proposed edit</span>
                <h2 id="prompt-modal-title">Old version vs. new version</h2>
                <div className="comparison-grid">
                  <article className="comparison-card old-version"><span>Old version</span><p>{revisionPreview.original}</p></article>
                  <article className="comparison-card new-version"><span>New version</span><p>{revisionPreview.replacement}</p></article>
                </div>
                <div className="modal-actions"><button className="secondary-button" type="button" onClick={() => setRevisionPreview(null)}>← Revise prompt</button><button className="generate-button" type="button" onClick={applyReviewedChange}>Apply change</button></div>
              </>
            ) : (
              <>
                <span className="section-kicker">Prompt change</span>
                <h2 id="prompt-modal-title">How should this change?</h2>
                <div className="selected-preview"><small>Full sentence to replace</small>{modalSelection.text}</div>
                <form onSubmit={showPromptChange}>
                  <label className="prompt-label" htmlFor="revision-prompt">Revision instruction</label>
                  <textarea id="revision-prompt" value={revisionPrompt} onChange={(event) => setRevisionPrompt(event.target.value)} placeholder="For example: Make this more concise and emphasize the documented treatment impact." autoFocus />
                  <div className="modal-actions"><button className="secondary-button" type="button" onClick={() => setActiveModal(null)}>Cancel</button><button className="generate-button" type="submit" disabled={!revisionPrompt.trim() || workingAction}>{workingAction ? <span className="spinner" /> : null}{workingAction ? "Preparing…" : "Show change"}</button></div>
                </form>
              </>
            )}
          </section>
        </div>
      ) : null}

      {activeModal === "source" && modalSelection ? (
        <div className="modal-backdrop" role="presentation" onMouseDown={() => { if (!workingAction) { setActiveModal(null); setModalSelection(null); } }}>
          <section className="action-modal source-modal" role="dialog" aria-modal="true" aria-labelledby="source-modal-title" onMouseDown={(event) => event.stopPropagation()}>
            <button className="modal-close" type="button" onClick={() => { setActiveModal(null); setModalSelection(null); }} aria-label="Close">×</button>
            <span className="section-kicker">Evidence trace</span><h2 id="source-modal-title">Find source</h2>
            <div className="selected-preview"><small>Appeal text</small>{modalSelection.text}</div>
            {workingAction ? <div className="source-loading"><span className="spinner dark-spinner" /> Searching uploaded records…</div> : sourceMatches.length ? (
              <div className="source-list">{sourceMatches.map((source, index) => <article className="source-card" key={`${source.document}-${source.path}-${index}`}><div><span>{source.document}</span><code>{source.path}</code></div><blockquote>“{source.quote}”</blockquote><p>{source.explanation}</p></article>)}</div>
            ) : <div className="no-sources">No supporting source was found in the uploaded requisition or clinical document.</div>}
          </section>
        </div>
      ) : null}

      {verifying ? (
        <div className="modal-backdrop verification-backdrop" role="alertdialog" aria-modal="true" aria-labelledby="verification-title">
          <section className="verification-modal">
            <div className="verification-spinner"><span /><span /><span /></div>
            <h2 id="verification-title">Verifying information</h2>
            <p>Checking clinical facts, policy criteria, required sections, and appeal structure.</p>
            <div className="verification-checks" aria-hidden="true">
              <span>Document accuracy</span><span>Policy support</span><span>Appeal structure</span>
            </div>
          </section>
        </div>
      ) : null}

      <footer><span>TELCOR Appeal Assistant</span><span>Built for careful, human-reviewed advocacy.</span></footer>
    </main>
  );
}
