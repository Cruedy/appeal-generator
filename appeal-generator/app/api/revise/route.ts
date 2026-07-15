import { openai } from "@ai-sdk/openai";
import { generateText } from "ai";

export const runtime = "nodejs";

export async function POST(request: Request) {
  if (!process.env.OPENAI_API_KEY) {
    return Response.json({ error: "OPENAI_API_KEY is not configured." }, { status: 500 });
  }

  try {
    const { selectedText, instruction, appeal } = (await request.json()) as Record<string, unknown>;
    if (typeof selectedText !== "string" || !selectedText.trim()) {
      return Response.json({ error: "Select text to revise." }, { status: 400 });
    }
    if (typeof instruction !== "string" || !instruction.trim()) {
      return Response.json({ error: "Enter a revision instruction." }, { status: 400 });
    }
    if (selectedText.length > 10_000 || instruction.length > 2_000) {
      return Response.json({ error: "The revision request is too large." }, { status: 413 });
    }

    const { text } = await generateText({
      model: openai(process.env.OPENAI_MODEL ?? "gpt-5.4-mini"),
      system: "You revise medical insurance appeal letters. Return only replacement text. Preserve factual accuracy, identifiers, and professional tone. Never add unsupported facts.",
      prompt: `Revise the selected sentence(s) according to the user's instruction.\n\nInstruction:\n${instruction}\n\nSelected text:\n${selectedText}\n\nFull letter for context:\n${typeof appeal === "string" ? appeal.slice(0, 30_000) : ""}`,
      maxOutputTokens: 1_000,
    });

    return Response.json({ replacement: text.trim() });
  } catch (error) {
    console.error("Revision failed:", error);
    return Response.json({ error: "The selected text could not be revised." }, { status: 500 });
  }
}
