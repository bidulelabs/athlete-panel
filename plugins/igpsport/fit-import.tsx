'use client';

import { igpsportFileImportSchema, raceFileLimit } from '@athlete-panel/contracts';
import { Field, Input, dateLabel, responseErrorCode } from '@athlete-panel/ui';
import { useId, useState } from 'react';

type Outcome = { name: string; message: string; failed: boolean };

/** Imports one original FIT. Kept separate from sync so it works with no account at all. */
async function uploadFit(file: File): Promise<string> {
  const form = new FormData();
  form.set('file', file);
  form.set('metadata', '{}');
  const response = await fetch('/api/plugins/igpsport/uploads/fit', {
    method: 'POST',
    body: form,
    signal: AbortSignal.timeout(60_000),
  }).catch(() => {
    throw new Error('The server did not answer. Check the iGPSPORT page before importing again.');
  });
  const body: unknown = await response.json().catch(() => null);
  const refusal =
    body !== null && typeof body === 'object' && 'error' in body
      ? (body.error as { message?: string }).message
      : undefined;
  if (!response.ok || body === null) {
    const code = responseErrorCode(body);
    throw new Error(refusal ?? `This file was refused${code ? ` (${String(code)})` : ''}.`);
  }
  const parsed = igpsportFileImportSchema.safeParse(body);
  if (!parsed.success) throw new Error('The import result could not be read. Reload the page.');
  const { outcome, title, localDate, routeStored } = parsed.data;
  const verb =
    outcome === 'imported' ? 'Imported' : outcome === 'updated' ? 'Updated' : 'Already imported';
  return `${verb} · ${title} · ${dateLabel(localDate)}${routeStored ? ' · route saved' : ''}`;
}

export function FitFileImport({
  onImported,
  onBusy,
}: {
  onImported: () => Promise<void> | void;
  onBusy?: (busy: boolean) => void;
}) {
  const [outcomes, setOutcomes] = useState<Outcome[]>([]);
  const [busy, setBusy] = useState(false);
  const id = useId();
  return (
    <section className="igpsport-section" aria-labelledby={`${id}-heading`}>
      <h2 id={`${id}-heading`}>Import FIT files from the computer</h2>
      <p>
        Power the bike computer off, connect it over USB and choose the rides from its
        <code> iGPSPORT/Activities </code> folder. This route needs no account and keeps working if
        the account endpoints change. A ride already imported by sync is matched by its recording
        identity instead of being duplicated.
      </p>
      <Field
        label="Original FIT files"
        hint="Up to 10 MiB each. Re-importing a ride you already have changes nothing."
        className="igpsport-files"
      >
        <Input
          type="file"
          accept=".fit,application/octet-stream"
          multiple
          disabled={busy}
          onChange={async (event) => {
            const files = [...(event.target.files ?? [])];
            event.target.value = '';
            if (!files.length) return;
            setBusy(true);
            onBusy?.(true);
            setOutcomes([]);
            const results: Outcome[] = [];
            for (const file of files) {
              if (file.size === 0 || file.size > raceFileLimit) {
                results.push({
                  name: file.name,
                  message: 'Choose a non-empty file up to 10 MiB.',
                  failed: true,
                });
                setOutcomes([...results]);
                continue;
              }
              try {
                results.push({ name: file.name, message: await uploadFit(file), failed: false });
              } catch (failure) {
                results.push({
                  name: file.name,
                  message: failure instanceof Error ? failure.message : 'This file was refused.',
                  failed: true,
                });
              }
              setOutcomes([...results]);
            }
            setBusy(false);
            onBusy?.(false);
            await onImported();
          }}
        />
      </Field>
      {busy && <p role="status">Importing rides…</p>}
      {outcomes.length > 0 && (
        <ul className="igpsport-outcomes">
          {outcomes.map((outcome, index) => (
            <li key={`${outcome.name}-${index}`} className={outcome.failed ? 'failed' : undefined}>
              <strong>{outcome.name}</strong>
              <span>{outcome.message}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
