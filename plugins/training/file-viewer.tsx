'use client';
import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { DetailRow } from './record-detail';
import { FileText, Play, Square, ZoomIn, ZoomOut } from 'lucide-react';
import type { Attachment, LibraryFile } from '@athlete-panel/contracts';
import { Button, Modal } from '@athlete-panel/ui';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import './files.css';

export async function downloadWorkoutFile(
  file: Pick<LibraryFile, 'id' | 'type' | 'size'>,
  preview: boolean,
  signal?: AbortSignal,
  plugin: 'training' | 'agent-bridge' = 'training',
) {
  const response = await fetch(
    '/api/plugins/' +
      plugin +
      '/downloads/' +
      (preview ? 'thumbnail' : 'file') +
      '?id=' +
      encodeURIComponent(file.id),
    { signal, cache: 'no-store' },
  );
  if (!response.ok) throw Error('File unavailable.');
  const blob = await response.blob();
  if (
    blob.type !== (preview ? 'image/webp' : file.type) ||
    !blob.size ||
    (!preview && blob.size !== file.size)
  )
    throw Error('Incomplete file.');
  return blob;
}
export const FileReaderContext = createContext<typeof downloadWorkoutFile>(downloadWorkoutFile);

function useFile({ id, type, size }: LibraryFile, preview: boolean) {
  const read = useContext(FileReaderContext);
  const [result, setResult] = useState<{ key: string; blob?: Blob; url?: string }>();
  const key = id + String(preview);
  useEffect(() => {
    const controller = new AbortController();
    let url: string | undefined;
    void read({ id, type, size }, preview, controller.signal)
      .then((blob) => {
        if (controller.signal.aborted) return;
        if (type !== 'application/pdf') url = URL.createObjectURL(blob);
        setResult({ key, url, blob });
      })
      .catch(() => {
        if (!controller.signal.aborted) setResult({ key });
      });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [read, key, id, type, size, preview]);
  return result?.key === key ? result : undefined;
}

function Thumbnail({ file }: { file: LibraryFile }) {
  const result = useFile(file, true);
  if (!result?.url) return <small>{result ? 'Unavailable' : '…'}</small>;
  return <img src={result.url} alt="" />;
}

function PdfPages({ blob, zoom }: { blob: Blob; zoom: number }) {
  const [document, setDocument] = useState<PDFDocumentProxy>();
  const [number, setNumber] = useState(1);
  const [failed, setFailed] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let disposed = false;
    let release: (() => void) | undefined;
    async function open() {
      const [pdf, data] = await Promise.all([
        import('pdfjs-dist/legacy/build/pdf.mjs'),
        blob.arrayBuffer(),
      ]);
      if (disposed) return;
      pdf.GlobalWorkerOptions.workerSrc = '/workout-pdf-worker.mjs';
      const task = pdf.getDocument({
        data: new Uint8Array(data),
        useWasm: false,
        useSystemFonts: true,
        isEvalSupported: false,
        maxImageSize: 50000000,
      });
      release = () => void task.destroy();
      const doc = await task.promise;
      if (!disposed) setDocument(doc);
    }
    void open().catch(() => {
      if (!disposed) setFailed(true);
    });
    return () => {
      disposed = true;
      release?.();
    };
  }, [blob]);
  useEffect(() => {
    if (!document) return;
    let disposed = false;
    let task: RenderTask | undefined;
    void document
      .getPage(number)
      .then(async (page) => {
        const target = canvas.current;
        if (!target || disposed) return;
        const { width, height } = page.getViewport({ scale: 1 });
        const scale = Math.min(
          (1600 * zoom) / width,
          4096 / height,
          4096 / width,
          Math.sqrt(10000000 / (width * height)),
        );
        const viewport = page.getViewport({ scale });
        target.width = Math.ceil(viewport.width);
        target.height = Math.ceil(viewport.height);
        task = page.render({ canvas: target, viewport });
        await task.promise;
      })
      .catch(() => {
        if (!disposed) setFailed(true);
      });
    return () => {
      disposed = true;
      task?.cancel();
    };
  }, [document, number, zoom]);
  if (failed) return <p role="alert">This PDF could not be displayed.</p>;
  if (!document) return <p role="status">Opening PDF…</p>;
  return (
    <>
      <div className="file-controls">
        <Button
          variant="outline"
          type="button"
          disabled={number === 1}
          onClick={() => setNumber(number - 1)}
        >
          Previous
        </Button>
        <span aria-live="polite">
          Page {number} of {document.numPages}
        </span>
        <Button
          variant="outline"
          type="button"
          disabled={number === document.numPages}
          onClick={() => setNumber(number + 1)}
        >
          Next
        </Button>
      </div>
      <div className="file-stage" key={number}>
        <canvas
          ref={canvas}
          aria-label={'PDF page ' + number}
          style={{ width: zoom * 100 + '%' }}
        />
      </div>
    </>
  );
}
function FileViewer({ file, close }: { file: LibraryFile; close: () => void }) {
  const [playing, setPlaying] = useState(false);
  const [zoom, setZoom] = useState(1);
  const gif = file.type === 'image/gif';
  const result = useFile(file, gif && !playing);
  return (
    <Modal open onClose={close} title={file.name} wide closeLabel="Close preview">
      <div className="file-controls">
        {gif && (
          <Button type="button" onClick={() => setPlaying(!playing)}>
            {playing ? (
              <>
                <Square />
                Stop GIF
              </>
            ) : (
              <>
                <Play />
                Play GIF
              </>
            )}
          </Button>
        )}
        <Button
          type="button"
          variant="outline"
          aria-label="Zoom out"
          disabled={zoom <= 0.5}
          onClick={() => setZoom(zoom - 0.5)}
        >
          <ZoomOut />
        </Button>
        <span>{zoom * 100}%</span>
        <Button
          type="button"
          variant="outline"
          aria-label="Zoom in"
          disabled={zoom >= 4}
          onClick={() => setZoom(zoom + 0.5)}
        >
          <ZoomIn />
        </Button>
      </div>
      {!result ? (
        <p role="status">Loading…</p>
      ) : !result.blob ? (
        <p role="alert">File unavailable. Reopen Calendar online to refresh.</p>
      ) : result.url ? (
        <div className="file-stage">
          <img src={result.url} alt={file.name} style={{ width: zoom * 100 + '%' }} />
        </div>
      ) : (
        <PdfPages zoom={zoom} blob={result.blob} />
      )}
    </Modal>
  );
}
export function FileTile({
  file,
  label,
  compact,
}: {
  file: LibraryFile;
  label?: string;
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      {compact ? (
        <DetailRow
          icon={file.type === 'application/pdf' ? FileText : <Thumbnail file={file} />}
          label={file.name}
          name={'Preview ' + file.name}
          detail={label + ' · ' + (file.type === 'application/pdf' ? 'PDF' : file.type)}
          onClick={() => setOpen(true)}
        />
      ) : (
        <button
          className="file-tile"
          type="button"
          aria-label={'Preview ' + file.name}
          title={file.name}
          onClick={() => setOpen(true)}
        >
          <span className="file-thumb">
            {file.type === 'application/pdf' ? (
              <>
                <FileText size={22} />
                PDF
              </>
            ) : (
              <Thumbnail file={file} />
            )}
            {file.type === 'image/gif' && <small>GIF</small>}
          </span>
          <span>{file.name}</span>
          {label && <small>{label}</small>}
        </button>
      )}
      {open && <FileViewer file={file} close={() => setOpen(false)} />}
    </>
  );
}
export function AttachedFiles({ links, compact }: { links: Attachment[]; compact?: boolean }) {
  if (!links.length) return null;
  return (
    <div className={compact ? 'record-files' : 'file-strip'}>
      {links.map(({ file, usage }) => (
        <FileTile
          compact={compact}
          key={usage + file.id}
          file={file}
          label={usage === 'log' ? 'Workout log' : 'Preparation'}
        />
      ))}
    </div>
  );
}
