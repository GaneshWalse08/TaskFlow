import type { CsvPayload, PdfPayload, TransformPayload } from '@taskflow/validation';
import { runInThread } from '../engine/thread-runner.ts';
import type { JobHandler } from '../engine/types.ts';

export const csvHandler: JobHandler<CsvPayload> = {
  async execute({ csv, fileId, delimiter, summarize }, ctx) {
    const text = csv ?? Buffer.from((await ctx.loadFile(fileId!)).data).toString('utf8');
    const result = await runInThread('summarizeCsv', { text, delimiter, summarize }, ctx.signal);
    await ctx.log(`Processed ${result.rowCount} rows`);
    return { output: result };
  },
};

export const pdfHandler: JobHandler<PdfPayload> = {
  async execute(payload, ctx) {
    const { pages, data } = await runInThread('renderPdf', payload, ctx.signal);
    await ctx.log(`Generated ${pages} pages`);
    return { output: { pages, sizeBytes: data.length }, file: { fileName: 'report.pdf', contentType: 'application/pdf', data } };
  },
};

export const transformHandler: JobHandler<TransformPayload> = {
  async execute(payload, ctx) {
    const records = await runInThread('transformRecords', payload, ctx.signal);
    await ctx.log(`Transformed ${payload.records.length} records into ${records.length}`);
    return {
      output: { inputRecords: payload.records.length, outputRecords: records.length },
      file: { fileName: 'result.json', contentType: 'application/json', data: Buffer.from(JSON.stringify(records)) },
    };
  },
};
