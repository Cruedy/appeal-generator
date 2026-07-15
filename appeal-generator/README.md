# TELCOR Appeal Assistant

A Next.js application that compares a requisition and clinical document with an insurer policy, drafts an evidence-based appeal, supports human review, verifies the completed letter, and exports PDF or text.

## Setup

Create `.env.local`:

```env
OPENAI_API_KEY=your_openai_api_key
# Optional:
# OPENAI_MODEL=gpt-5.4-mini
```

Install dependencies and start the app:

```powershell
pnpm.cmd install
pnpm.cmd dev
```

Open [http://localhost:3000](http://localhost:3000).

## How the code works

The application follows a four-step workflow:

1. **Upload and generate:** The user supplies a requisition (`.json`), clinical document (`.json`), insurer policy (`.md`), and drafting instructions. `app/page.tsx` performs initial client-side checks and sends the files to `POST /api/generate`.
2. **Review and revise:** The generated letter is shown in an editable review screen alongside the policy-criteria analysis. Selected text can be sent to `POST /api/revise` for an AI-assisted rewrite or to `POST /api/source` to locate supporting passages in the uploaded records.
3. **Verify:** `POST /api/verify` compares the edited letter with the source documents and a required appeal-letter structure. The UI presents proposed corrections for human approval before the appeal can be completed.
4. **Export:** The approved appeal can be downloaded as plain text in the browser or sent to `POST /api/export/pdf` to create a formatted PDF.

The main implementation is split across these files:

- `app/page.tsx` contains the client UI, workflow state, local file validation, letter editor, correction review, and download controls.
- `app/api/generate/route.ts` validates and parses uploads, builds the model prompt, invokes the evidence tools, fills known letter details, and returns both the draft and its analysis trace.
- `lib/appeal-tools.ts` defines the tools the model uses to read source fields, identify the denial reason, and map clinical evidence to policy criteria.
- `app/api/revise/route.ts` rewrites only the user-selected passage while preserving the rest of the letter as context.
- `app/api/source/route.ts` returns structured source matches for a selected statement.
- `app/api/verify/route.ts` audits facts and required structure, returning evidence-backed corrections rather than silently changing the letter.
- `app/api/export/pdf/route.ts` lays out the final appeal and returns it as a PDF download.

All model-backed routes use `OPENAI_MODEL` when configured and otherwise default to `gpt-5.4-mini`. Uploaded content is treated as untrusted reference data, and the generation and verification prompts instruct the model not to invent missing facts. The final output is still intended for clinician review.

## AI SDK tools

Appeal generation uses four model-callable tools defined in `lib/appeal-tools.ts`:

- `readRequisition` reads the complete requisition or a requested JSON property path.
- `readClinicalDocument` reads the complete clinical record or a requested JSON property path.
- `identifyDenialReason` returns the determination, denial rationale, cited policy, reference number, and appeal rights.
- `mapEvidenceToCriteria` ranks exact requisition and clinical evidence for a policy criterion and returns source paths.

The tools use AI SDK `tool()` definitions with descriptions, Zod `inputSchema` objects, and asynchronous `execute` functions. They are passed to `generateText`, with `stepCountIs(8)` enabling multi-step tool calls before the final appeal is drafted.

## Validation

```powershell
pnpm.cmd lint
pnpm.cmd build
```

## Known Issues

Verification step hallucinates a little, especially with structure
UI Issues with positioning
