// What a PDF says, for the tests: every text put on paper in the order it was drawn, and the lines it came to, each with
// the page it is on and how far down it stands
import PDFDocument from "pdfkit";
import { vi } from "vitest";

export interface DrawnLine {
  text: string;
  page: number;
  y: number;
}

// pdfkit draws each line of a wrapped text with it; its types leave it out
type Doc = InstanceType<typeof PDFDocument>;
type LineDrawer = { _line: (this: Doc, text: string, ...rest: unknown[]) => unknown };

export async function drawnBy(render: () => Promise<Buffer>): Promise<{ pdf: Buffer; texts: string[]; lines: DrawnLine[] }> {
  const text = vi.spyOn(PDFDocument.prototype, "text");
  const drawer = PDFDocument.prototype as unknown as LineDrawer;
  const draw = drawer._line;
  const lines: DrawnLine[] = [];
  const line = vi.spyOn(drawer, "_line").mockImplementation(function (this: Doc, shown, ...rest) {
    lines.push({ text: shown.trim(), page: this.bufferedPageRange().count, y: this.y });
    return draw.call(this, shown, ...rest);
  });
  try {
    const pdf = await render();
    return { pdf, texts: text.mock.calls.map(([shown]) => String(shown)), lines };
  } finally {
    text.mockRestore();
    line.mockRestore();
  }
}
