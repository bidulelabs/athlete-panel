'use client';
import { useEffect, useRef, useState } from 'react';
import { Paperclip, FolderOpen, Upload } from 'lucide-react';
import {
  libraryFileSchema,
  responseError,
  workoutFileLimit,
  type Attachment,
  type LibraryFile,
  type FileEdit,
} from '@athlete-panel/contracts';
import {
  Button,
  Input,
  NativeSelect,
  Modal,
  useWorkspace,
  useConfirm,
  useAction,
  requestId,
  ErrorMessage,
} from '@athlete-panel/ui';
import { FileTile } from './file-viewer';

async function upload(file: File, idempotencyKey: string) {
  const body = new FormData();
  body.append('file', file);
  body.append('metadata', JSON.stringify({ idempotencyKey }));
  const response = await fetch('/api/plugins/training/uploads/file', {
    method: 'POST',
    body,
    signal: AbortSignal.timeout(90000),
  });
  const json: unknown = await response.json().catch(() => null);
  if (!response.ok) throw Error(responseError(json, 'Upload failed.'));
  return libraryFileSchema.parse(json);
}

function ChooseFiles({
  onFiles,
  disabled = false,
}: {
  onFiles: (files: File[]) => void;
  disabled?: boolean;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const [warning, warn] = useState('');
  return (
    <>
      <input
        ref={ref}
        type="file"
        disabled={disabled}
        multiple
        hidden
        aria-label="Select files"
        accept=".pdf,.png,.jpeg,.jpg,.webp,.gif"
        onChange={(event) => {
          const files = Array.from(event.currentTarget.files ?? []);
          event.currentTarget.value = '';
          const invalid = files.find(
            (f) =>
              !f.size || f.size > workoutFileLimit || !/[.](png|gif|webp|jpe?g|pdf)$/i.test(f.name),
          );
          warn(
            invalid
              ? invalid.name +
                  ' cannot be added. Choose a PDF, JPEG, PNG, WebP or GIF up to 20 MiB.'
              : '',
          );
          if (!invalid) onFiles(files);
        }}
      />
      <Button
        type="button"
        disabled={disabled}
        variant="outline"
        onClick={() => ref.current?.click()}
      >
        <Upload />
        Add files
      </Button>
      {warning && <p role="alert">{warning}</p>}
    </>
  );
}

type Format = 'all' | 'images' | 'pdf' | 'gif';
function useLibrary() {
  const { request } = useWorkspace();
  const confirm = useConfirm();
  const action = useAction();
  const [format, setFormat] = useState<Format>('all');
  const [search, setSearch] = useState('');
  const [archived, setArchived] = useState(false);
  const [offset, setOffset] = useState(0);
  const [version, refresh] = useState(0);
  const [result, setResult] = useState<{ items: LibraryFile[]; more: boolean }>();
  const [failed, setFailed] = useState(false);
  const [usage, setUsage] = useState<{ id: string; items: string[] }>();
  useEffect(() => {
    let current = true;
    const timer = setTimeout(() => {
      setFailed(false);
      setResult(undefined);
      void request('training', 'file-library', { format, search, archived, offset })
        .then((value) => {
          if (current) setResult(value);
        })
        .catch(() => {
          if (current) setFailed(true);
        });
    }, 150);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [format, search, archived, offset, request, version]);
  async function manage(file: LibraryFile, choice: 'archive' | 'restore' | 'delete' | 'uses') {
    if (choice === 'uses' || choice === 'delete') {
      const uses = await request('training', 'file-uses', { id: file.id });
      setUsage({
        id: file.id,
        items: uses.map((u) =>
          [u.title, u.exerciseName, u.usage === 'log' ? 'Workout log' : 'Preparation']
            .filter(Boolean)
            .join(' · '),
        ),
      });
      if (choice === 'uses') return;
      if (uses.length) throw Error('Detach this file from all workouts before deleting it.');
      if (
        !(await confirm(
          'Permanently delete ' +
            file.name +
            '? Past edits that need this file can no longer be undone.',
          'Delete permanently',
        ))
      )
        return;
    }
    await request('training', 'manage-file', {
      id: file.id,
      revision: file.revision,
      action: choice,
      confirm: choice === 'delete',
      idempotencyKey: requestId(),
    });
    setUsage(undefined);
    setOffset(0);
    refresh((v) => v + 1);
  }
  return {
    action,
    format,
    setFormat,
    search,
    setSearch,
    archived,
    setArchived,
    offset,
    setOffset,
    refresh,
    result,
    failed,
    usage,
    manage,
  };
}
type Library = ReturnType<typeof useLibrary>;
type ImportItem = { file: File; key: string };

function LibraryImport({ library }: { library: Library }) {
  const { action, setOffset, setSearch, setFormat, setArchived, refresh } = library;
  const [interrupted, setInterrupted] = useState<{
    remaining: ImportItem[];
    confirmed: string[];
    message: string;
  }>();

  function submit(items: ImportItem[], previous: string[] = []) {
    void action.run(async () => {
      setInterrupted(undefined);
      const confirmed = [...previous];
      for (const [index, { file, key }] of items.entries()) {
        try {
          await upload(file, key);
          confirmed.push(file.name);
        } catch (error) {
          // The server may already have committed the file whose response was lost.
          setInterrupted({
            remaining: items.slice(index),
            confirmed,
            message:
              file.name + ' — ' + (error instanceof Error ? error.message : 'Upload failed.'),
          });
          break;
        }
      }
      setOffset(0);
      setSearch('');
      setFormat('all');
      setArchived(false);
      refresh((v) => v + 1);
    });
  }

  if (interrupted) {
    const { remaining, confirmed, message } = interrupted;
    return (
      <div className="file-import-retry">
        <p role="alert">
          Confirmed {confirmed.length} of {confirmed.length + remaining.length} uploads. {message}
        </p>
        {confirmed.length > 0 && (
          <details>
            <summary>Uploaded files</summary>
            <p>{confirmed.join(', ')}</p>
          </details>
        )}
        <div className="file-controls">
          <Button type="button" disabled={action.busy} onClick={() => submit(remaining, confirmed)}>
            Retry import
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={action.busy}
            onClick={() => setInterrupted(undefined)}
          >
            Discard pending files
          </Button>
        </div>
      </div>
    );
  }
  return (
    <ChooseFiles
      disabled={action.busy}
      onFiles={(files) => submit(files.map((file) => ({ file, key: requestId() })))}
    />
  );
}

function LibraryFilters({ library, picker }: { library: Library; picker: boolean }) {
  const { format, setFormat, search, setSearch, archived, setArchived, setOffset } = library;
  return (
    <div className="file-controls">
      <Input
        type="search"
        value={search}
        placeholder="Search files"
        aria-label="Search files"
        maxLength={255}
        onChange={(event) => {
          setSearch(event.target.value);
          setOffset(0);
        }}
      />
      <NativeSelect
        aria-label="File type"
        value={format}
        onChange={(event) => {
          setFormat(event.target.value as Format);
          setOffset(0);
        }}
      >
        <option value="all">All formats</option>
        <option value="images">Images</option>
        <option value="pdf">PDF</option>
        <option value="gif">GIF</option>
      </NativeSelect>
      {!picker && (
        <>
          <Button
            type="button"
            variant="secondary"
            aria-pressed={archived}
            onClick={() => {
              setArchived(!archived);
              setOffset(0);
            }}
          >
            {archived ? 'Show active' : 'Show archive'}
          </Button>
          <LibraryImport library={library} />
        </>
      )}
    </div>
  );
}
function LibraryItems({
  library,
  select,
}: {
  library: Library;
  select?: (file: LibraryFile) => void;
}) {
  const { action, archived, result, usage, manage } = library;
  return (
    <div className="file-grid">
      {result?.items.map((file) => (
        <div key={file.id} className="file-item">
          <FileTile file={file} label={Math.ceil(file.size / 1024) + ' KiB'} />
          {select ? (
            <Button type="button" onClick={() => select(file)}>
              Attach
            </Button>
          ) : (
            <>
              <Button
                type="button"
                variant="ghost"
                disabled={action.busy}
                onClick={() => void action.run(() => manage(file, 'uses'))}
              >
                Where used
              </Button>
              {usage?.id === file.id && (
                <small>{usage.items.join(' / ') || 'No workout links'}</small>
              )}
              <Button
                type="button"
                variant="outline"
                disabled={action.busy}
                onClick={() =>
                  void action.run(() => manage(file, archived ? 'restore' : 'archive'))
                }
              >
                {archived ? 'Restore' : 'Archive'}
              </Button>
              {archived && (
                <Button
                  type="button"
                  variant="destructive"
                  disabled={action.busy}
                  onClick={() => void action.run(() => manage(file, 'delete'))}
                >
                  Delete permanently
                </Button>
              )}
            </>
          )}
        </div>
      ))}
    </div>
  );
}
export function FileLibrary({
  close,
  select,
}: {
  close: () => void;
  select?: (file: LibraryFile) => void;
}) {
  const library = useLibrary();
  const { action, result, failed, offset, setOffset, refresh } = library;
  return (
    <Modal
      open
      wide
      blockDismiss={action.busy}
      title="File library"
      description="PDF, JPEG, PNG, WebP or GIF · 20 MiB per file"
      onClose={close}
    >
      <LibraryFilters library={library} picker={!!select} />
      <ErrorMessage error={action.error} />
      {failed ? (
        <p role="alert">
          Library unavailable.{' '}
          <Button type="button" onClick={() => refresh((v) => v + 1)}>
            Retry
          </Button>
        </p>
      ) : !result ? (
        <p role="status">Loading…</p>
      ) : !result.items.length ? (
        <p>No files found.</p>
      ) : null}
      <LibraryItems library={library} select={select} />
      <div className="file-controls">
        {offset > 0 && (
          <Button type="button" variant="outline" onClick={() => setOffset(offset - 24)}>
            Previous files
          </Button>
        )}
        {result?.more && (
          <Button type="button" variant="outline" onClick={() => setOffset(offset + 24)}>
            Next files
          </Button>
        )}
      </div>
    </Modal>
  );
}

export function LibraryButton() {
  const { publicDemo } = useWorkspace();
  const [open, setOpen] = useState(false);
  if (publicDemo) return null;
  return (
    <>
      <Button type="button" variant="outline" onClick={() => setOpen(true)}>
        <FolderOpen />
        File library
      </Button>
      {open && <FileLibrary close={() => setOpen(false)} />}
    </>
  );
}

export function useWorkoutFiles(id: string, revision?: number) {
  const { request, publicDemo } = useWorkspace();
  const [saved, setSaved] = useState<{
    id: string;
    revision: number;
    links: Attachment[];
    failed?: boolean;
  }>();
  useEffect(() => {
    if (publicDemo || revision === undefined) return;
    let current = true;
    void request('training', 'workout-files', { workoutIds: [id], preparationOnly: false })
      .then((links) => {
        if (current) setSaved({ id, revision, links });
      })
      .catch(() => {
        if (current) setSaved({ id, revision, links: [], failed: true });
      });
    return () => {
      current = false;
    };
  }, [id, revision, publicDemo, request]);
  return !publicDemo && saved?.id === id && saved.revision === revision
    ? saved
    : { links: [], failed: false };
}

type Pending = {
  exerciseId: string | null;
  key: string;
  file?: LibraryFile;
  local?: File;
  remove?: boolean;
};
export function useFileDraft(
  workoutId: string,
  revision: number | undefined,
  usage: FileEdit['usage'],
) {
  const { publicDemo } = useWorkspace();
  const { links, failed } = useWorkoutFiles(workoutId, revision);
  const [pending, setPending] = useState<Pending[]>([]);
  const uploaded = useRef(new Map<string, LibraryFile>());
  const existing = links.filter((link) => link.usage === usage);
  async function edits(valid?: string[]): Promise<FileEdit[]> {
    const changes: FileEdit[] = [];
    for (const item of pending) {
      if (valid && item.exerciseId && !valid.includes(item.exerciseId)) continue;
      let file = item.file ?? uploaded.current.get(item.key);
      if (!file && item.local) {
        try {
          file = await upload(item.local, item.key);
          uploaded.current.set(item.key, file);
        } catch (error) {
          throw Error(
            item.local.name +
              ' — ' +
              (error instanceof Error ? error.message : 'Upload failed.') +
              ' Workout not saved. Retry or remove this file. Completed uploads remain in your library.',
            { cause: error },
          );
        }
      }
      if (file)
        changes.push({
          workoutId,
          fileId: file.id,
          exerciseId: item.exerciseId,
          usage,
          remove: !!item.remove,
        });
    }
    return changes;
  }
  return {
    disabled: publicDemo,
    preparation: links.filter((l) => l.usage === 'preparation'),
    existing,
    pending,
    setPending,
    edits,
    dirty: pending.length > 0,
    failed,
  };
}
type FileDraft = ReturnType<typeof useFileDraft>;
export function FileField({
  draft,
  exerciseId = null,
  title,
  removed = false,
}: {
  draft: FileDraft;
  exerciseId?: string | null;
  title: string;
  removed?: boolean;
}) {
  const [library, setLibrary] = useState(false);
  if (draft.disabled) return null;
  const { existing, pending, setPending } = draft;
  const saved = existing.filter((link) => link.exerciseId === exerciseId);
  const selected = pending.filter((item) => item.exerciseId === exerciseId);
  function choose(file: LibraryFile) {
    const filtered = pending.filter((p) => p.exerciseId !== exerciseId || p.file?.id !== file.id);
    if (!saved.some((s) => s.file.id === file.id))
      filtered.push({ exerciseId, file, key: requestId() });
    setPending(filtered);
    setLibrary(false);
  }
  return (
    <div className="file-field" role="group" aria-label={title}>
      <div className="file-controls">
        <strong>
          <Paperclip size={14} />
          {title}
        </strong>
        {!removed && (
          <>
            <ChooseFiles
              onFiles={(files) =>
                setPending([
                  ...pending,
                  ...files.map((local) => ({ exerciseId, local, key: requestId() })),
                ])
              }
            />
            <Button variant="ghost" type="button" onClick={() => setLibrary(true)}>
              <FolderOpen />
              Library
            </Button>
          </>
        )}
      </div>
      {draft.failed && !exerciseId && (
        <p role="alert">Attached files could not load. Existing links will be kept.</p>
      )}
      <div className="file-strip">
        {saved.map(({ file }) => {
          const removal = selected.find((item) => item.remove && item.file?.id === file.id);
          return (
            <div key={file.id} className="file-item">
              <FileTile file={file} />
              <Button
                type="button"
                variant="ghost"
                onClick={() =>
                  removal
                    ? setPending(pending.filter((p) => p !== removal))
                    : setPending([...pending, { exerciseId, file, key: requestId(), remove: true }])
                }
              >
                {removal ? 'Undo detach' : 'Detach'}
              </Button>
            </div>
          );
        })}
        {selected
          .filter((i) => !i.remove)
          .map((item) => (
            <div key={item.key} className="file-item">
              {item.file ? <FileTile file={item.file} /> : <span>{item.local?.name}</span>}
              <Button
                variant="ghost"
                type="button"
                onClick={() => setPending(pending.filter((p) => p !== item))}
              >
                Remove file
              </Button>
            </div>
          ))}
      </div>
      {library && <FileLibrary close={() => setLibrary(false)} select={choose} />}
    </div>
  );
}
