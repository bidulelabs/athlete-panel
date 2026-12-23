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
  library,
  onLibrary,
  manage,
  onManage,
  onChange,
}: {
  files: LibraryFile[] | undefined;
  library: boolean;
  onLibrary?: ((enabled: boolean) => void) | undefined;
  manage: boolean;
  onManage?: ((selected: boolean) => void) | undefined;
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
          {onLibrary && (
            <label className="checkbox-row">
              <Checkbox checked={library} onCheckedChange={(value) => onLibrary(value === true)} />
              Read the full file library
            </label>
          )}
          {library ? (
            <p>
              The assistant can search and download all active PDFs and images, including files
              added before access expires. This includes files outside your workout dates. Archived
              files stay private. Turn this off to choose individual files.
            </p>
          ) : (
            <>
              <p>
                The assistant can propose new files and link files you choose here. It sees their
                details but cannot download them or browse your library.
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
            </>
          )}
          {onManage && (library || files.length > 0) && (
            <>
              <label className="checkbox-row">
                <Checkbox checked={manage} onCheckedChange={(v) => onManage(v === true)} />
                {library
                  ? 'Allow management proposals for all active files'
                  : 'Allow management of selected files'}
              </label>
              <p>
                Share where these files are attached within the approved dates
                {library ? ' and whether they are unused' : ''}. The assistant can propose replacing
                or detaching them. Permanently deleting an unused file needs your separate
                confirmation.
              </p>
            </>
          )}
          {!library && picker && (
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
          : 'Changes apply only to the attachments listed here.'}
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
          previous,
          remove,
        }) => (
          <div
            className="proposal-file-row"
            key={[workoutId, exerciseId, usage, file.id].join('/')}
          >
            <div>
              {previous && (
                <div>
                  <strong>Replace</strong>
                  <FileTile file={previous} />
                </div>
              )}
              <strong>{previous ? 'With' : remove ? 'Detach' : 'Attach'}</strong>
              <FileReaderContext.Provider
                value={source === 'upload' ? readUpload : downloadWorkoutFile}
              >
                <FileTile file={file} label={Math.ceil(file.size / 1024) + ' KiB'} />
              </FileReaderContext.Provider>
            </div>
            <div>
              <strong>{workoutTitle}</strong>
              {workoutDate && <div>{dateLabel(workoutDate)}</div>}
              <p>
                {usage === 'log' ? 'Workout log' : 'Preparation'}
                {exerciseId && exerciseNumber === null
                  ? ' · Removed exercise' +
                    (exerciseName ? ' · ' + exerciseName : ' · ' + exerciseId)
                  : exerciseName
                    ? ' · ' + exerciseName + ' (#' + exerciseNumber + ')'
                    : ''}
              </p>
              <small>
                {remove
                  ? 'Keep the original in your library unless you confirm deletion below.'
                  : source === 'upload'
                    ? 'From agent'
                    : 'From your library'}
              </small>
            </div>
          </div>
        ),
      )}
      <label className="checkbox-row">
        <Checkbox checked={confirmed} onCheckedChange={(v) => onConfirm(v === true)} />
        {attachments.some((a) => a.previous || a.remove)
          ? 'I approve these attachment changes.'
          : 'I approve these files and where they will be attached.'}
      </label>
    </section>
  );
}

export function ProposedFileDeletes({
  files,
  selected,
  onChange,
}: {
  files: NonNullable<ProposalReview['fileDeletes']>;
  selected: string[];
  onChange: (ids: string[]) => void;
}) {
  return (
    <section className="proposal-files" aria-label="Permanent file deletion">
      <h3>Delete unused originals</h3>
      <p>
        Only checked files will be permanently deleted. Deleting any file prevents undo for the
        entire proposal. You cannot recover deleted files. Leave a file unchecked to keep it. You
        can archive it later in the file library.
      </p>
      {files.map((file) => (
        <div key={file.id} className="proposal-file-row">
          <FileTile file={file} />
          <div>
            <p>{file.remainingUses} remaining uses after these edits</p>
            <label className="checkbox-row">
              <Checkbox
                checked={selected.includes(file.id)}
                onCheckedChange={(v) =>
                  onChange(
                    v === true ? [...selected, file.id] : selected.filter((id) => id !== file.id),
                  )
                }
              />
              Permanently delete {file.name}
            </label>
          </div>
        </div>
      ))}
    </section>
  );
}
