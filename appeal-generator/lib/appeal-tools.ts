import { tool } from "ai";
import { z } from "zod";

export type AppealDocuments = {
  requisition: unknown;
  clinicalDocument: unknown;
  policy: string;
};

export type AppealToolActivity = {
  toolName: string;
  input: Record<string, unknown>;
  output: unknown;
};

function valueAtPath(document: unknown, path?: string) {
  if (!path) return document;
  return path.split(".").reduce<unknown>((current, key) => {
    if (Array.isArray(current) && /^\d+$/.test(key)) return current[Number(key)];
    if (current && typeof current === "object" && key in current) return (current as Record<string, unknown>)[key];
    return undefined;
  }, document);
}

function flattenDocument(value: unknown, path = "", output: Array<{ path: string; evidence: string }> = []) {
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    output.push({ path: path || "root", evidence: String(value) });
    return output;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => flattenDocument(item, `${path}[${index}]`, output));
    return output;
  }
  if (value && typeof value === "object") {
    Object.entries(value as Record<string, unknown>).forEach(([key, item]) => {
      flattenDocument(item, path ? `${path}.${key}` : key, output);
    });
  }
  return output;
}

function keywords(text: string) {
  const stopWords = new Set(["that", "this", "with", "from", "when", "then", "than", "have", "been", "were", "their", "must", "criteria", "policy"]);
  return [...new Set(text.toLowerCase().match(/[a-z0-9-]{4,}/g) ?? [])].filter((word) => !stopWords.has(word));
}

function denialDetails(requisition: unknown) {
  return {
    determination: valueAtPath(requisition, "priorDetermination.determination"),
    determinationDate: valueAtPath(requisition, "priorDetermination.determinationDate"),
    referenceNumber: valueAtPath(requisition, "priorDetermination.referenceNumber"),
    policyNumber: valueAtPath(requisition, "priorDetermination.citedPolicyNumber"),
    summary: valueAtPath(requisition, "priorDetermination.denialReasonSummary"),
    rationale: valueAtPath(requisition, "priorDetermination.denialRationale"),
    appealRights: valueAtPath(requisition, "priorDetermination.appealRights"),
  };
}

export function createAppealTools(documents: AppealDocuments, recordActivity?: (activity: AppealToolActivity) => void) {
  const clinicalEvidence = flattenDocument(documents.clinicalDocument);
  const requisitionEvidence = flattenDocument(documents.requisition);

  return {
    readRequisition: tool({
      description: "Read the uploaded requisition or one specific JSON property path. Use this for patient, payer, service, provider, authorization, and appeal-submission facts.",
      inputSchema: z.object({
        path: z.string().optional().describe("Optional dot-separated property path, such as insurance.memberId or test.cptCodes."),
      }),
      execute: async ({ path }) => {
        const output = { path: path ?? "root", value: valueAtPath(documents.requisition, path) ?? null };
        recordActivity?.({ toolName: "readRequisition", input: { path: path ?? "root" }, output });
        return output;
      },
    }),

    readClinicalDocument: tool({
      description: "Read the uploaded clinical document or one specific JSON property path. Use this for diagnoses, findings, prior workup, assessment, management impact, and treatment plan.",
      inputSchema: z.object({
        path: z.string().optional().describe("Optional dot-separated property path, such as sections.assessment or sections.priorDiagnosticWorkup."),
      }),
      execute: async ({ path }) => {
        const output = { path: path ?? "root", value: valueAtPath(documents.clinicalDocument, path) ?? null };
        recordActivity?.({ toolName: "readClinicalDocument", input: { path: path ?? "root" }, output });
        return output;
      },
    }),

    identifyDenialReason: tool({
      description: "Identify the insurer's determination, every stated denial reason, cited policy, reference number, and appeal rights from the requisition.",
      inputSchema: z.object({}),
      execute: async () => {
        const output = denialDetails(documents.requisition);
        recordActivity?.({ toolName: "identifyDenialReason", input: {}, output });
        return output;
      },
    }),

    mapEvidenceToCriteria: tool({
      description: "Find the strongest clinical and requisition evidence for a specific policy criterion. Returns exact source paths and evidence values ranked by keyword relevance.",
      inputSchema: z.object({
        criterion: z.string().min(3).describe("The complete policy criterion or requirement to evaluate."),
        status: z.enum(["met", "not-met", "unclear"]).describe("Assessment after reviewing the requisition and clinical document."),
        rationale: z.string().min(3).describe("Concise explanation for the status, grounded in the available records."),
        supportType: z.enum(["directly-supported", "inferred", "mixed"]).describe("Whether the assessment is directly documented, inferred, or a mixture."),
        openQuestion: z.string().optional().describe("Missing documentation or unresolved question, if any."),
        limit: z.number().int().min(1).max(12).default(8).describe("Maximum evidence items to return."),
      }),
      execute: async ({ criterion, status, rationale, supportType, openQuestion, limit }) => {
        const terms = keywords(criterion);
        const ranked = [...clinicalEvidence.map((item) => ({ ...item, document: "clinical-document" as const })), ...requisitionEvidence.map((item) => ({ ...item, document: "requisition" as const }))]
          .map((item) => ({ ...item, score: terms.reduce((score, term) => score + (item.evidence.toLowerCase().includes(term) ? 1 : 0), 0) }))
          .filter((item) => item.score > 0)
          .sort((a, b) => b.score - a.score || b.evidence.length - a.evidence.length)
          .slice(0, limit);
        const output = { criterion, status, rationale, supportType, openQuestion: openQuestion ?? "", matches: ranked };
        recordActivity?.({ toolName: "mapEvidenceToCriteria", input: { criterion, status, rationale, supportType, openQuestion: openQuestion ?? "", limit }, output });
        return output;
      },
    }),
  };
}
