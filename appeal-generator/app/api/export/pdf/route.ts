const PAGE_WIDTH = 612;
const PAGE_HEIGHT = 792;
const MARGIN = 60;
const FONT_SIZE = 10;
const LINE_HEIGHT = 15;
const LINES_PER_PAGE = 43;

function asciiText(value: string) {
  return value
    .normalize("NFKD")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/\u2026/g, "...")
    .replace(/[^\x20-\x7E\n]/g, "");
}

function wrapText(text: string, width = 88) {
  const lines: string[] = [];

  for (const paragraph of asciiText(text).split("\n")) {
    if (!paragraph.trim()) {
      lines.push("");
      continue;
    }

    const words = paragraph.trim().split(/\s+/);
    let line = "";
    for (const word of words) {
      const candidate = line ? `${line} ${word}` : word;
      if (candidate.length > width && line) {
        lines.push(line);
        line = word;
      } else {
        line = candidate;
      }
    }
    if (line) lines.push(line);
  }

  return lines;
}

function escapePdfText(value: string) {
  return value.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

function createPdf(text: string) {
  const lines = wrapText(text);
  const pageLines: string[][] = [];
  for (let index = 0; index < lines.length; index += LINES_PER_PAGE) {
    pageLines.push(lines.slice(index, index + LINES_PER_PAGE));
  }
  if (pageLines.length === 0) pageLines.push([""]);

  const objects: string[] = [];
  const pageIds = pageLines.map((_, index) => 4 + index * 2);
  objects[0] = "<< /Type /Catalog /Pages 2 0 R >>";
  objects[1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageIds.length} >>`;
  objects[2] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>";

  pageLines.forEach((page, index) => {
    const pageId = 4 + index * 2;
    const contentId = pageId + 1;
    const commands = [
      "BT",
      `/F1 ${FONT_SIZE} Tf`,
      `${LINE_HEIGHT} TL`,
      `${MARGIN} ${PAGE_HEIGHT - 65} Td`,
      ...page.flatMap((line) => [`(${escapePdfText(line)}) Tj`, "T*"]),
      "ET",
    ].join("\n");

    objects[pageId - 1] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentId} 0 R >>`;
    objects[contentId - 1] = `<< /Length ${commands.length} >>\nstream\n${commands}\nendstream`;
  });

  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  objects.forEach((object, index) => {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });

  const xrefOffset = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += "0000000000 65535 f \n";
  offsets.slice(1).forEach((offset) => {
    pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
  });
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;

  return new TextEncoder().encode(pdf);
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { appeal?: unknown };
    if (typeof body.appeal !== "string" || !body.appeal.trim()) {
      return Response.json({ error: "An appeal is required." }, { status: 400 });
    }
    if (body.appeal.length > 100_000) {
      return Response.json({ error: "The appeal is too large to export." }, { status: 413 });
    }

    return new Response(createPdf(body.appeal), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": 'attachment; filename="insurance-appeal-letter.pdf"',
      },
    });
  } catch {
    return Response.json({ error: "Unable to create the PDF." }, { status: 400 });
  }
}
