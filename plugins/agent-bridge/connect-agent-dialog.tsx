'use client';

import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  Clock3,
  Copy,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import { Button, localDate, Modal, useAction, useWorkspace } from '@athlete-panel/ui';
import { upcomingRaces } from './connection-periods';
import { planningStyles } from './planning-styles';
import { SetupIllustration } from './setup-illustration';
import './connect-agent-dialog.css';

const steps = ['Copy', 'Paste', 'Approve'] as const;
type Step = (typeof steps)[number] | 'Terminal';
type Navigate = (step: Step) => void;

const instructions = {
  Copy: {
    title: 'Copy the setup message',
    description: 'It tells your agent how to request access to Athlete Panel.',
  },
  Paste: {
    title: 'Send it to your agent',
    description:
      'Paste the message into your AI chat. Your agent will confirm existing access or give you a link and a code.',
  },
  Approve: {
    title: 'Approve access',
    description:
      'For a new connection, open the link and check that the code matches. Review the permissions, dates and expiry. To keep the same access, use Renew in Connected agents.',
  },
  Terminal: {
    title: 'Use a terminal',
    description: 'Use Node.js 22.13 or later. Only run software from a server you trust.',
  },
};

function Progress({ step }: { step: Exclude<Step, 'Terminal'> }) {
  return (
    <ol className="agent-setup-steps" aria-label="Setup progress">
      {steps.map((label, index) => (
        <li key={label} aria-current={label === step ? 'step' : undefined}>
          <span aria-hidden="true">
            {index < steps.indexOf(step) ? <Check size={15} /> : index + 1}
          </span>
          {label}
        </li>
      ))}
    </ol>
  );
}

function Back({ onClick, disabled }: { onClick: () => void; disabled?: boolean }) {
  return (
    <Button variant="outline" aria-label="Previous step" disabled={disabled} onClick={onClick}>
      <ArrowLeft aria-hidden="true" />
    </Button>
  );
}

function ManualCopy({ prompt }: { prompt: string }) {
  return (
    <div role="alert" className="agent-copy-error">
      Select the message below and copy it manually.
      <p className="agent-setup-prompt">{prompt}</p>
    </div>
  );
}

function CopyStep({ prompt, origin, go }: { prompt: string; origin: string; go: Navigate }) {
  const [preview, setPreview] = useState(false);
  const { busy, error, run } = useAction();
  function copy() {
    void run(
      () => navigator.clipboard.writeText(prompt),
      () => go('Paste'),
    );
  }
  return (
    <>
      {error && <ManualCopy prompt={prompt} />}
      <div className="agent-setup-step-actions">
        {error ? (
          <Button onClick={() => go('Paste')}>
            I’ve copied it <ArrowRight aria-hidden="true" />
          </Button>
        ) : (
          <Button disabled={busy} onClick={copy}>
            <Copy aria-hidden="true" /> Copy &amp; continue
          </Button>
        )}
      </div>
      <div className="agent-setup-links">
        {error ? (
          <Button variant="link" disabled={busy} onClick={copy}>
            Try copying again
          </Button>
        ) : (
          <Button variant="link" aria-expanded={preview} onClick={() => setPreview(!preview)}>
            Preview message <ChevronDown aria-hidden="true" />
          </Button>
        )}
        <Button variant="link" disabled={busy} onClick={() => go('Terminal')}>
          <Terminal aria-hidden="true" /> Use a terminal
        </Button>
      </div>
      {(preview || error) && (
        <div className="agent-preview">
          {!error && <p className="agent-setup-prompt">{prompt}</p>}
          Your agent needs Node.js 22.13 or later and access to <strong>{origin}</strong>. Only run
          the CLI from a server you trust.
        </div>
      )}
    </>
  );
}

function useRepeatCopy(text: string) {
  const [copied, setCopied] = useState(false);
  const { busy, error, run } = useAction();
  function copy() {
    setCopied(false);
    void run(
      () => navigator.clipboard.writeText(text),
      () => setCopied(true),
    );
  }
  return { busy, error, copied, copy };
}

function PasteStep({ prompt, go }: { prompt: string; go: Navigate }) {
  const { busy, error, copied, copy } = useRepeatCopy(prompt);
  return (
    <>
      {error && <ManualCopy prompt={prompt} />}
      <div className="agent-setup-step-actions">
        <Back onClick={() => go('Copy')} disabled={busy} />
        <Button disabled={busy} onClick={() => go('Approve')}>
          I’ve sent it <ArrowRight aria-hidden="true" />
        </Button>
      </div>
      <div className="agent-setup-links">
        <Button variant="link" onClick={copy} disabled={busy}>
          {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
          {copied ? 'Copied again' : 'Copy again'}
        </Button>
      </div>
    </>
  );
}

function ApprovalStep({ go, onClose }: { go: Navigate; onClose: () => void }) {
  return (
    <>
      <div className="agent-setup-step-actions">
        <Back onClick={() => go('Paste')} />
        <Button onClick={onClose}>Close instructions</Button>
      </div>
      <p className="agent-setup-review">
        <ShieldCheck size={18} aria-hidden="true" />
        You review each proposal before it changes your calendar.
      </p>
      <details>
        <summary>What can I ask my agent?</summary>
        <p>
          For a season, ask it to “{planningStyles[0]}” or to “{planningStyles[1]}”.
        </p>
      </details>
    </>
  );
}

function useCliChecksum(expectedVersion: string | undefined) {
  const [checksum, setChecksum] = useState<string | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      const response = await fetch('/agent-setup/cli.json', {
        cache: 'no-store',
        credentials: 'omit',
        redirect: 'error',
        signal: controller.signal,
      });
      if (!response.ok) return '';
      const { version, sha256 } = await response.json();
      if (!expectedVersion || expectedVersion !== version) return '';
      return typeof sha256 === 'string' && /^[a-f0-9]{64}$/.test(sha256) ? sha256 : '';
    }
    void load()
      .catch(() => '')
      .then((value) => {
        if (!controller.signal.aborted) setChecksum(value);
      });
    return () => controller.abort();
  }, [expectedVersion]);
  return checksum;
}

function TerminalSetup({
  origin,
  version,
  guide,
  go,
}: {
  origin: string;
  version: string | undefined;
  guide: string;
  go: Navigate;
}) {
  const checksum = useCliChecksum(version);
  const command = checksum
    ? `echo '${checksum}  athlete-panel.mjs' | shasum -a 256 -c - && node athlete-panel.mjs --url ${origin} connect`
    : '';
  const { busy, error, copied, copy } = useRepeatCopy(command);
  return (
    <div className="agent-setup-terminal">
      <p>
        <a href="/agent-setup/athlete-panel.mjs" download="athlete-panel.mjs">
          Download the CLI{version && ' v' + version}
        </a>{' '}
        from {origin}. In the download folder, run this command to check the SHA-256 and connect
        only if it matches.
      </p>
      {checksum ? (
        <code className="token-reveal">{command}</code>
      ) : checksum === null ? (
        <p role="status">Loading checksum…</p>
      ) : (
        <p role="alert" className="agent-copy-error">
          Couldn’t load the checksum for this version. Reload the page and try again.
        </p>
      )}
      {error && (
        <p role="alert" className="agent-copy-error">
          Select the command above and copy it manually.
        </p>
      )}
      <p>
        If already connected, check the permissions. Otherwise open the link and check that the code
        matches your terminal. If you don’t have <code>shasum</code>, see the{' '}
        <a href={guide} target="_blank" rel="noreferrer">
          setup guide
        </a>
        .
      </p>
      <div className="agent-setup-step-actions">
        <Back onClick={() => go('Copy')} disabled={busy} />
        <Button disabled={busy || !command} onClick={copy}>
          {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
          {copied ? 'Command copied' : 'Copy command'}
        </Button>
      </div>
    </div>
  );
}

function RaceReminder({ raceId }: { raceId: string }) {
  const { data, envelope } = useWorkspace();
  if (!envelope.plugins.some((plugin) => plugin.id === 'race-analysis' && plugin.enabled))
    return null;
  const today = localDate(new Date(), data.profile?.timezone ?? 'Europe/Paris');
  const race = upcomingRaces(data.events, today).find((event) => event.id === raceId);
  return race ? (
    <p>
      To prepare <strong>{race.title}</strong>, choose it under Races to prepare.
    </p>
  ) : null;
}

export function ConnectAgentDialog({
  raceId,
  onClose,
}: {
  raceId: string | null;
  onClose: () => void;
}) {
  const { envelope, publicDemo } = useWorkspace();
  const [step, setStep] = useState<Step>('Copy');
  const heading = useRef<HTMLHeadingElement>(null);
  const origin = typeof window === 'undefined' ? 'http://127.0.0.1:3000' : window.location.origin;
  const version = envelope.applicationVersion?.version;
  const release = version ? ' v' + version : '';
  const guide = origin + '/agent-setup/start.md';
  const prompt = `Connect to Athlete Panel${release} using the setup instructions at ${guide}`;

  useEffect(() => {
    heading.current?.focus();
  }, [step]);

  return (
    <Modal
      open
      onClose={onClose}
      title="Connect your agent"
      className="agent-setup"
      initialFocusRef={heading}
    >
      <div className="dialog-body">
        {step !== 'Terminal' && <Progress step={step} />}
        <div className="agent-setup-step" key={step}>
          {step !== 'Terminal' && <SetupIllustration step={step} />}
          <h3 ref={heading} tabIndex={-1}>
            {instructions[step].title}
          </h3>
          <p>{instructions[step].description}</p>
          {raceId && <RaceReminder raceId={raceId} />}
        </div>
        {step === 'Copy' && <CopyStep prompt={prompt} origin={origin} go={setStep} />}
        {step === 'Paste' && <PasteStep prompt={prompt} go={setStep} />}
        {step === 'Approve' && <ApprovalStep go={setStep} onClose={onClose} />}
        {step === 'Terminal' && (
          <TerminalSetup origin={origin} version={version} guide={guide} go={setStep} />
        )}
      </div>
      {publicDemo && (
        <div className="agent-setup-demo">
          <Clock3 size={17} aria-hidden="true" />
          <p>
            <strong>Shared demo</strong> · Access lasts up to 1 hour.
            <br />
            Use made-up data only.
            {(step === 'Approve' || step === 'Terminal') &&
              ' Signing out or resetting the demo ends access early.'}
          </p>
        </div>
      )}
    </Modal>
  );
}
