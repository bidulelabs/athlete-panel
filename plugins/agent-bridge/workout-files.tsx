'use client';
import { useState } from 'react';
import type { LibraryFile, ProposalReview } from '@athlete-panel/contracts';
import { Button, Checkbox, dateLabel } from '@athlete-panel/ui';
import {
  FileLibrary,
  FileTile,
  FileReaderContext,
  downloadWorkoutFile,
} from '../training/public/client';

export function FileAccess({
  files,
  onChange,
}: {
  files: LibraryFile[] | undefined;
  onChange: (files?: LibraryFile[]) => void;
}) {
  const [picker, setPicker] = useState(false);
  return (
    <>
      <label className="checkbox-row">
        <Checkbox
          checked={!!files}
          onCheckedChange={(checked) => onChange(checked === true ? [] : undefined)}
        />
        Allow PDF and image proposals
      </label>
      {files && (
        <>
          <p>
            The agent can send new files for review. It sees the names, formats, sizes and IDs of
            files you choose here. It cannot download them or browse your library.
          </p>
          <div className="file-strip">
            {files.map((file) => (
              <div key={file.id} className="file-item">
                <FileTile file={file} />
                <Button
                  type="button"
                  variant="ghost"
                  aria-label={'Remove ' + file.name}
                  onClick={() => onChange(files.filter((f) => f.id !== file.id))}
                >
                  Remove
                </Button>
              </div>
            ))}
          </div>
          <Button
            type="button"
            variant="outline"
            disabled={files.length >= 24}
            onClick={() => setPicker(true)}
          >
            Choose library files
          </Button>
          {picker && (
            <FileLibrary
              close={() => setPicker(false)}
              select={(file) => {
                onChange([...files.filter((f) => f.id !== file.id), file]);
                setPicker(false);
              }}
            />
          )}
        </>
      )}
    </>
  );
}

const readUpload: typeof downloadWorkoutFile = (file, preview, signal) =>
  downloadWorkoutFile(file, preview, signal, 'agent-bridge');

export function ProposedFiles({
  attachments,
  confirmed,
  onConfirm,
}: {
  attachments: NonNullable<ProposalReview['attachments']>;
  confirmed: boolean;
  onConfirm: (confirmed: boolean) => void;
}) {
  const uploads = new Set(attachments.filter((a) => a.source === 'upload').map((a) => a.file.id))
    .size;
  return (
    <section className="proposal-files" aria-label="Proposed workout files">
      <h3>Workout files · {attachments.length}</h3>
      <p>
        {uploads
          ? `Applying saves ${uploads} new ${uploads === 1 ? 'file' : 'files'} in your library. Rejecting discards the uploads.`
          : 'These files will be linked from your library.'}
      </p>
      {attachments.map(
        ({
          workoutId,
          workoutTitle,
          workoutDate,
          exerciseId,
          exerciseName,
          exerciseNumber,
          usage,
          file,
          source,
        }) => (
          <div
            className="proposal-file-row"
            key={[workoutId, exerciseId, usage, file.id].join('/')}
          >
            <FileReaderContext.Provider
              value={source === 'upload' ? readUpload : downloadWorkoutFile}
            >
              <FileTile file={file} label={Math.ceil(file.size / 1024) + ' KiB'} />
            </FileReaderContext.Provider>
            <div>
              <strong>{workoutTitle}</strong>
              {workoutDate && <div>{dateLabel(workoutDate)}</div>}
              <p>
                {usage === 'log' ? 'Workout log' : 'Preparation'}
                {exerciseName ? ' · ' + exerciseName + ' (#' + exerciseNumber + ')' : ''}
              </p>
              <small>{source === 'upload' ? 'From agent' : 'From your library'}</small>
            </div>
          </div>
        ),
      )}
      <label className="checkbox-row">
        <Checkbox checked={confirmed} onCheckedChange={(v) => onConfirm(v === true)} />I approve
        these files and where they will be attached.
      </label>
    </section>
  );
}
