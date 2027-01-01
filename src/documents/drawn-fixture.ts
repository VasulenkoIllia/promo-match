// What a PDF says, for the tests: every text put on paper, in the order it was drawn
import PDFDocument from "pdfkit";
import { vi } from "vitest";

export async function drawnBy(render: () => Promise<Buffer>): Promise<{ pdf: Buffer; texts: string[] }> {
  const text = vi.spyOn(PDFDocument.prototype, "text");
  try {
    const pdf = await render();
    return { pdf, texts: text.mock.calls.map(([line]) => String(line)) };
  } finally {
    text.mockRestore();
  }
}
