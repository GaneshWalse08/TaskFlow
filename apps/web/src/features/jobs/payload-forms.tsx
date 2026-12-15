import type { JobType } from '@taskflow/shared';
import { JOB_TYPE_REGISTRY } from '@taskflow/validation';
import { Plus, Trash2 } from 'lucide-react';
import { useState, type ComponentType } from 'react';
import { Choice, Field, Toggle } from '@/components/fields';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { errorMessage, request } from '@/lib/api';
import { formatBytes } from '@/lib/labels';
import { problemsIn, type Errors } from '@/lib/validation';

/** What the user has typed so far. Number fields stay text until the payload is built. */
export type Draft = Record<string, unknown>;

interface FieldsProps<D> {
  draft: D;
  set: (changes: Partial<D>) => void;
  errors: Errors;
}

interface PayloadForm<D> {
  initial: D;
  /** Reports input that cannot be turned into a payload at all, such as broken JSON. */
  toPayload: (draft: D, problem: (path: string, message: string) => void) => object;
  fromPayload: (payload: never) => D;
  Fields: ComponentType<FieldsProps<D>>;
}

const define = <D extends object>(form: PayloadForm<D>) => form as unknown as PayloadForm<Draft>;

/** Empty becomes undefined, so it reads as "required" or falls back to the default. */
const toNumber = (text: string) => (text.trim() === '' ? undefined : Number(text));
const toText = (value: number | undefined) => (value === undefined ? '' : String(value));
const toList = (text: string) => text.split(',').map((item) => item.trim()).filter(Boolean);

interface UploadProps {
  accept: string;
  fileId: string;
  fileName: string;
  error?: string;
  onUpload: (file: { fileId: string; fileName: string }) => void;
}

function Upload({ accept, fileId, fileName, error, onUpload }: UploadProps) {
  const [state, setState] = useState<{ busy?: boolean; problem?: string }>({});
  async function upload(file: File) {
    setState({ busy: true });
    try {
      // Windows often reports CSV files as Excel or as nothing.
      const body = /\.csv$/i.test(file.name) ? new Blob([file], { type: 'text/csv' }) : file;
      const { data } = await request<{ id: string }>('/files', { method: 'POST', query: { name: file.name }, body });
      onUpload({ fileId: data.id, fileName: `${file.name} (${formatBytes(file.size)})` });
      setState({});
    } catch (err) {
      setState({ problem: errorMessage(err) });
    }
  }
  const status = state.busy ? 'Uploading…' : fileId ? `Using ${fileName || 'the uploaded file'}` : 'Up to 5 MB.';
  return (
    <Field label="File" error={state.problem ?? (fileId ? undefined : error)} hint={<span role="status">{status}</span>}>
      {(control) => (
        <Input
          {...control}
          type="file"
          accept={accept}
          disabled={state.busy}
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void upload(file);
          }}
        />
      )}
    </Field>
  );
}

const email = define<{ to: string; subject: string; body: string }>({
  initial: { to: '', subject: '', body: '' },
  toPayload: (draft) => draft,
  fromPayload: (payload) => payload,
  Fields: ({ draft, set, errors }) => (
    <>
      <p className="rounded-md bg-info/10 px-3 py-2 text-info-text">Simulated only. The message is recorded, and nothing is sent.</p>
      <Field label="To" error={errors['payload.to']}>
        {(control) => <Input {...control} type="email" value={draft.to} onChange={(e) => set({ to: e.target.value })} placeholder="ada@example.com" />}
      </Field>
      <Field label="Subject" error={errors['payload.subject']}>
        {(control) => <Input {...control} value={draft.subject} onChange={(e) => set({ subject: e.target.value })} />}
      </Field>
      <Field label="Message" error={errors['payload.body']}>
        {(control) => <Textarea {...control} rows={5} value={draft.body} onChange={(e) => set({ body: e.target.value })} />}
      </Field>
    </>
  ),
});

const pdf = define<{ title: string; sections: { heading: string; body: string }[] }>({
  initial: { title: '', sections: [{ heading: '', body: '' }] },
  toPayload: (draft) => draft,
  fromPayload: (payload) => payload,
  Fields: ({ draft, set, errors }) => {
    const change = (index: number, changes: object) =>
      set({ sections: draft.sections.map((section, i) => (i === index ? { ...section, ...changes } : section)) });
    return (
      <>
        <Field label="Report title" error={errors['payload.title']} hint="Latin characters only.">
          {(control) => <Input {...control} value={draft.title} onChange={(e) => set({ title: e.target.value })} />}
        </Field>
        {draft.sections.map((section, i) => (
          <fieldset key={i} className="space-y-4 rounded-md border p-4">
            <legend className="px-1 text-xs text-muted-foreground">Section {i + 1}</legend>
            <Field label="Heading" error={errors[`payload.sections.${i}.heading`]}>
              {(control) => <Input {...control} value={section.heading} onChange={(e) => change(i, { heading: e.target.value })} />}
            </Field>
            <Field label="Text" error={errors[`payload.sections.${i}.body`]}>
              {(control) => <Textarea {...control} rows={3} value={section.body} onChange={(e) => change(i, { body: e.target.value })} />}
            </Field>
            {draft.sections.length > 1 && (
              <Button type="button" variant="ghost" size="sm" onClick={() => set({ sections: draft.sections.filter((_, index) => index !== i) })}>
                <Trash2 /> Remove section
              </Button>
            )}
          </fieldset>
        ))}
        <Button
          type="button" variant="outline" size="sm" disabled={draft.sections.length >= 50}
          onClick={() => set({ sections: [...draft.sections, { heading: '', body: '' }] })}
        >
          <Plus /> Add section
        </Button>
      </>
    );
  },
});

interface ImageDraft {
  fileId: string;
  fileName: string;
  width: string;
  height: string;
  fit: 'cover' | 'contain' | 'inside';
  format: 'png' | 'jpeg' | 'webp';
}
const image = define<ImageDraft>({
  initial: { fileId: '', fileName: '', width: '800', height: '', fit: 'inside', format: 'webp' },
  toPayload: ({ fileId, width, height, fit, format }) => ({ fileId, width: toNumber(width), height: toNumber(height), fit, format }),
  fromPayload: (payload: { fileId: string; width: number; height?: number; fit: ImageDraft['fit']; format: ImageDraft['format'] }) => ({
    ...payload, fileName: '', width: toText(payload.width), height: toText(payload.height),
  }),
  Fields: ({ draft, set, errors }) => (
    <>
      <Upload accept="image/png,image/jpeg,image/webp" fileId={draft.fileId} fileName={draft.fileName} error={errors['payload.fileId']} onUpload={set} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Width (pixels)" error={errors['payload.width']}>
          {(control) => <Input {...control} inputMode="numeric" value={draft.width} onChange={(e) => set({ width: e.target.value })} />}
        </Field>
        <Field label="Height (optional)" error={errors['payload.height']} hint="Leave empty to keep the proportions.">
          {(control) => <Input {...control} inputMode="numeric" value={draft.height} onChange={(e) => set({ height: e.target.value })} />}
        </Field>
        <Field label="Fit">
          {({ id }) => (
            <Choice
              id={id} value={draft.fit} onChange={(fit) => set({ fit })}
              options={[['inside', 'Fit inside the size'], ['cover', 'Fill and crop'], ['contain', 'Fit and add borders']]}
            />
          )}
        </Field>
        <Field label="Output format">
          {({ id }) => <Choice id={id} value={draft.format} onChange={(format) => set({ format })} options={[['webp', 'WebP'], ['png', 'PNG'], ['jpeg', 'JPEG']]} />}
        </Field>
      </div>
    </>
  ),
});

interface CsvDraft {
  source: 'text' | 'file';
  csv: string;
  fileId: string;
  fileName: string;
  delimiter: ',' | ';' | '\t' | '|';
  summarize: string;
}
const csv = define<CsvDraft>({
  initial: { source: 'text', csv: '', fileId: '', fileName: '', delimiter: ',', summarize: '' },
  toPayload: ({ source, csv, fileId, delimiter, summarize }) => ({
    ...(source === 'text' ? { csv } : { fileId }), delimiter, summarize: toList(summarize),
  }),
  fromPayload: (payload: { csv?: string; fileId?: string; delimiter: CsvDraft['delimiter']; summarize: string[] }) => ({
    source: payload.fileId ? 'file' : 'text', csv: payload.csv ?? '', fileId: payload.fileId ?? '', fileName: '',
    delimiter: payload.delimiter, summarize: payload.summarize.join(', '),
  }),
  Fields: ({ draft, set, errors }) => (
    <>
      <Field label="Data">
        {({ id }) => <Choice id={id} value={draft.source} onChange={(source) => set({ source })} options={[['text', 'Paste text'], ['file', 'Upload a file']]} />}
      </Field>
      {draft.source === 'text' ? (
        <Field label="CSV text" error={errors['payload.csv']} hint="The first line must contain column names.">
          {(control) => (
            <Textarea {...control} rows={6} className="font-mono text-xs" value={draft.csv} onChange={(e) => set({ csv: e.target.value })} placeholder={'region,total\nnorth,10\nsouth,20'} />
          )}
        </Field>
      ) : (
        <Upload accept=".csv,text/csv" fileId={draft.fileId} fileName={draft.fileName} error={errors['payload.fileId']} onUpload={set} />
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Separator">
          {({ id }) => <Choice id={id} value={draft.delimiter} onChange={(delimiter) => set({ delimiter })} options={[[',', 'Comma'], [';', 'Semicolon'], ['\t', 'Tab'], ['|', 'Pipe']]} />}
        </Field>
        <Field label="Columns to summarise (optional)" error={errors['payload.summarize']} hint="Number columns, separated by commas.">
          {(control) => <Input {...control} value={draft.summarize} onChange={(e) => set({ summarize: e.target.value })} placeholder="total" />}
        </Field>
      </div>
    </>
  ),
});

type FilterOperator = 'eq' | 'ne' | 'gt' | 'gte' | 'lt' | 'lte' | 'contains';
/** One shape for every operation, so switching the kind keeps what was typed. */
interface OperationDraft {
  op: 'pick' | 'rename' | 'filter' | 'sort';
  fields: string;
  field: string;
  from: string;
  to: string;
  operator: FilterOperator;
  value: string;
  direction: 'asc' | 'desc';
}
const NEW_OPERATION: OperationDraft = { op: 'filter', fields: '', field: '', from: '', to: '', operator: 'eq', value: '', direction: 'asc' };
const OPERATORS: readonly (readonly [FilterOperator, string])[] = [
  ['eq', 'equals'], ['ne', 'does not equal'], ['gt', 'is more than'], ['gte', 'is at least'],
  ['lt', 'is less than'], ['lte', 'is at most'], ['contains', 'contains'],
];

/** 10, true and null become values of that type. Anything else is text; quotes force text. */
function parseValue(text: string): unknown {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === 'object' && value !== null ? text : value;
  } catch {
    return text;
  }
}
const showValue = (value: unknown) => (typeof value === 'string' && parseValue(value) === value ? value : JSON.stringify(value));

const transform = define<{ records: string; operations: OperationDraft[] }>({
  initial: {
    records: JSON.stringify([{ name: 'Ada', score: 92 }, { name: 'Linus', score: 71 }], null, 2),
    operations: [{ ...NEW_OPERATION, field: 'score', operator: 'gte', value: '80' }],
  },
  toPayload: ({ records, operations }, problem) => {
    let parsed: unknown = [];
    try {
      parsed = JSON.parse(records);
    } catch {
      problem('payload.records', 'This is not valid JSON');
    }
    return {
      records: parsed,
      operations: operations.map(({ op, fields, field, from, to, operator, value, direction }) => {
        if (op === 'pick') return { op, fields: toList(fields) };
        if (op === 'rename') return { op, from, to };
        return op === 'sort' ? { op, field, direction } : { op, field, operator, value: parseValue(value) };
      }),
    };
  },
  fromPayload: (payload: { records: unknown; operations: (Omit<Partial<OperationDraft>, 'fields' | 'value'> & { fields?: string[]; value?: unknown })[] }) => ({
    records: JSON.stringify(payload.records, null, 2),
    operations: payload.operations.map(({ fields, value, ...operation }) => ({
      ...NEW_OPERATION, ...operation, fields: fields?.join(', ') ?? '', value: value === undefined ? '' : showValue(value),
    })),
  }),
  Fields: ({ draft, set, errors }) => {
    const change = (index: number, changes: Partial<OperationDraft>) =>
      set({ operations: draft.operations.map((operation, i) => (i === index ? { ...operation, ...changes } : operation)) });
    const recordsError = errors['payload.records'] ?? Object.entries(errors).find(([path]) => path.startsWith('payload.records.'))?.[1];
    return (
      <>
        <Field label="Records" error={recordsError} hint="A JSON list of flat objects.">
          {(control) => <Textarea {...control} rows={8} className="font-mono text-xs" value={draft.records} onChange={(e) => set({ records: e.target.value })} />}
        </Field>
        {draft.operations.map((operation, i) => {
          const error = (key: string) => errors[`payload.operations.${i}.${key}`];
          const text = (key: 'fields' | 'field' | 'from' | 'to' | 'value', label: string, hint?: string) => (
            <Field label={label} error={error(key)} hint={hint}>
              {(control) => <Input {...control} value={operation[key]} onChange={(e) => change(i, { [key]: e.target.value })} />}
            </Field>
          );
          return (
            <fieldset key={i} className="rounded-md border p-4">
              <legend className="px-1 text-xs text-muted-foreground">Operation {i + 1}</legend>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Action">
                  {({ id }) => (
                    <Choice
                      id={id} value={operation.op} onChange={(op) => change(i, { op })}
                      options={[['filter', 'Keep matching records'], ['sort', 'Sort'], ['pick', 'Keep only some fields'], ['rename', 'Rename a field']]}
                    />
                  )}
                </Field>
                {operation.op === 'pick' && text('fields', 'Fields', 'Separated by commas.')}
                {operation.op === 'rename' && (
                  <>
                    {text('from', 'Current name')}
                    {text('to', 'New name')}
                  </>
                )}
                {(operation.op === 'filter' || operation.op === 'sort') && text('field', 'Field')}
                {operation.op === 'filter' && (
                  <>
                    <Field label="Condition">
                      {({ id }) => <Choice id={id} value={operation.operator} onChange={(operator) => change(i, { operator })} options={OPERATORS} />}
                    </Field>
                    {text('value', 'Value', 'Numbers, true, false and null keep their type.')}
                  </>
                )}
                {operation.op === 'sort' && (
                  <Field label="Order">
                    {({ id }) => <Choice id={id} value={operation.direction} onChange={(direction) => change(i, { direction })} options={[['asc', 'Ascending'], ['desc', 'Descending']]} />}
                  </Field>
                )}
              </div>
              {draft.operations.length > 1 && (
                <Button type="button" variant="ghost" size="sm" className="mt-3" onClick={() => set({ operations: draft.operations.filter((_, index) => index !== i) })}>
                  <Trash2 /> Remove operation
                </Button>
              )}
            </fieldset>
          );
        })}
        <Button type="button" variant="outline" size="sm" disabled={draft.operations.length >= 20} onClick={() => set({ operations: [...draft.operations, NEW_OPERATION] })}>
          <Plus /> Add operation
        </Button>
      </>
    );
  },
});

const METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;
interface HttpDraft {
  url: string;
  method: (typeof METHODS)[number];
  headers: string;
  body: string;
  retryUnsafe: boolean;
}
const hasBody = (method: string) => method !== 'GET' && method !== 'HEAD';
const http = define<HttpDraft>({
  initial: { url: '', method: 'GET', headers: '', body: '', retryUnsafe: false },
  toPayload: ({ url, method, headers, body, retryUnsafe }, problem) => {
    const entries = headers.split('\n').filter((line) => line.trim()).map((line) => {
      const colon = line.indexOf(':');
      if (colon < 1) problem('payload.headers', `"${line.trim()}" is not in the form Name: value`);
      return [line.slice(0, colon).trim(), line.slice(colon + 1).trim()];
    });
    const unsafe = hasBody(method);
    return { url: url.trim(), method, headers: Object.fromEntries(entries), ...(unsafe && body ? { body } : {}), retryUnsafe: unsafe && retryUnsafe };
  },
  fromPayload: (payload: Omit<HttpDraft, 'headers' | 'body'> & { headers: Record<string, string>; body?: string }) => ({
    ...payload, body: payload.body ?? '', headers: Object.entries(payload.headers).map(([name, value]) => `${name}: ${value}`).join('\n'),
  }),
  Fields: ({ draft, set, errors }) => {
    const headersError = errors['payload.headers'] ?? Object.entries(errors).find(([path]) => path.startsWith('payload.headers.'))?.[1];
    return (
      <>
        <div className="grid gap-4 sm:grid-cols-[8rem_1fr]">
          <Field label="Method">
            {({ id }) => <Choice id={id} value={draft.method} onChange={(method) => set({ method })} options={METHODS.map((method) => [method, method] as const)} />}
          </Field>
          <Field label="URL" error={errors['payload.url']} hint="Public addresses only.">
            {(control) => <Input {...control} type="url" value={draft.url} onChange={(e) => set({ url: e.target.value })} placeholder="https://example.com/" />}
          </Field>
        </div>
        <Field label="Headers (optional)" error={headersError} hint="One per line, as Name: value. Credentials are not allowed, because job data is stored unencrypted.">
          {(control) => <Textarea {...control} rows={2} className="font-mono text-xs" value={draft.headers} onChange={(e) => set({ headers: e.target.value })} placeholder="Accept: application/json" />}
        </Field>
        {hasBody(draft.method) && (
          <>
            <Field label="Body (optional)" error={errors['payload.body']}>
              {(control) => <Textarea {...control} rows={4} className="font-mono text-xs" value={draft.body} onChange={(e) => set({ body: e.target.value })} />}
            </Field>
            <Toggle
              label="Safe to repeat" checked={draft.retryUnsafe} onChange={(retryUnsafe) => set({ retryUnsafe })}
              hint="Turn this on only if the receiver can handle the same request twice. Otherwise an uncertain result is not retried."
            />
          </>
        )}
      </>
    );
  },
});

const demo = define<{ durationMs: string; failAttempts: string; failPermanently: boolean }>({
  initial: { durationMs: '3000', failAttempts: '0', failPermanently: false },
  toPayload: ({ durationMs, failAttempts, failPermanently }) => ({ durationMs: toNumber(durationMs), failAttempts: toNumber(failAttempts), failPermanently }),
  fromPayload: (payload: { durationMs: number; failAttempts: number; failPermanently: boolean }) => ({
    ...payload, durationMs: toText(payload.durationMs), failAttempts: toText(payload.failAttempts),
  }),
  Fields: ({ draft, set, errors }) => (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Duration (milliseconds)" error={errors['payload.durationMs']}>
          {(control) => <Input {...control} inputMode="numeric" value={draft.durationMs} onChange={(e) => set({ durationMs: e.target.value })} />}
        </Field>
        <Field label="Attempts that fail first" error={errors['payload.failAttempts']} hint="Shows how retries work.">
          {(control) => <Input {...control} inputMode="numeric" value={draft.failAttempts} onChange={(e) => set({ failAttempts: e.target.value })} />}
        </Field>
      </div>
      <Toggle label="Fail permanently" hint="Fails once with an error that is never retried." checked={draft.failPermanently} onChange={(failPermanently) => set({ failPermanently })} />
    </>
  ),
});

const FORMS: Record<JobType, PayloadForm<Draft>> = {
  EMAIL_SIMULATION: email,
  PDF_REPORT: pdf,
  IMAGE_RESIZE: image,
  CSV_PROCESSING: csv,
  DATA_TRANSFORM: transform,
  HTTP_REQUEST: http,
  DEMO_TASK: demo,
};

export const initialDraft = (type: JobType): Draft => FORMS[type].initial;
export const draftFromPayload = (type: JobType, payload: object): Draft => FORMS[type].fromPayload(payload as never);

/** Builds the payload and checks it with the same schema the API uses. */
export function readPayload(type: JobType, draft: Draft): { payload: object; errors: Errors } {
  const own: Errors = {};
  const payload = FORMS[type].toPayload(draft, (path, message) => {
    own[path] ??= message;
  });
  return { payload, errors: { ...problemsIn(JOB_TYPE_REGISTRY[type].payloadSchema, payload, 'payload'), ...own } };
}

export function PayloadFields({ type, ...props }: FieldsProps<Draft> & { type: JobType }) {
  const { Fields } = FORMS[type];
  return <Fields {...props} />;
}
