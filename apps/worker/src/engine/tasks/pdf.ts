import PDFDocument from 'pdfkit';

interface Report {
  title: string;
  sections: { heading: string; body: string }[];
}

export async function renderPdf({ title, sections }: Report): Promise<{ pages: number; data: Uint8Array }> {
  const doc = new PDFDocument({ size: 'A4', margin: 56, info: { Title: title } });
  let pages = 1;
  doc.on('pageAdded', () => pages++);
  const chunks: Buffer[] = [];
  const finished = new Promise<void>((resolve, reject) => {
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', resolve);
    doc.on('error', reject);
  });

  doc.font('Helvetica-Bold').fontSize(22).text(title);
  for (const { heading, body } of sections) {
    doc.moveDown().font('Helvetica-Bold').fontSize(14).text(heading);
    doc.moveDown(0.3).font('Helvetica').fontSize(11).text(body, { lineGap: 2 });
  }
  doc.end();
  await finished;
  return { pages, data: new Uint8Array(Buffer.concat(chunks)) };
}
