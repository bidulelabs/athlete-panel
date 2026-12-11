import { useState } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { Modal, UiProvider, useConfirm } from '@athlete-panel/ui';

export type DraftDialogWindow = Window & {
  closeCalls: number;
  removeDraftDialog: () => void;
  askUnrelatedQuestion: () => void;
};
const draftWindow = window as unknown as DraftDialogWindow;

function Harness() {
  const [open, setOpen] = useState(true);
  const confirm = useConfirm();
  draftWindow.removeDraftDialog = () => flushSync(() => setOpen(false));
  draftWindow.askUnrelatedQuestion = () => void confirm('Unrelated question?', 'Yes');
  return open ? (
    <Modal
      open
      onClose={() => {
        draftWindow.closeCalls++;
      }}
      title="Draft"
      hasUnsavedChanges={() => true}
    >
      <p>Draft text</p>
    </Modal>
  ) : null;
}

draftWindow.closeCalls = 0;
createRoot(document.getElementById('root')!).render(
  <UiProvider>
    <Harness />
  </UiProvider>,
);
