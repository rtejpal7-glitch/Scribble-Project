import { useCallback, useEffect, useState } from 'react';
import { ConfirmProvider } from './components/common/ConfirmDialog';
import { WorkspaceTabs, type WorkspaceId } from './components/navigation/WorkspaceTabs';
import { HandwritingWorkspace } from './components/handwriting/HandwritingWorkspace';
import { VoiceWorkspace } from './components/voice/VoiceWorkspace';
import { requestPersistentStorage } from './storage/IndexedDBStorage';
import { ThemeToggle } from './components/navigation/ThemeToggle';
import { MedicineDictionaryDialog } from './components/clinical/MedicineDictionaryDialog';
import { FavouritesDialog, StarIcon } from './components/clinical/FavouritesDialog';
import { PillIcon } from './components/clinical/MedicineSuggestions';

const TAB_KEY = 'inkflow:workspace';

/** Nib-and-drop mark + name. */
function Wordmark() {
  return (
    <div className="hidden shrink-0 items-center gap-2 md:flex" aria-label="InkFlow">
      <svg width="28" height="28" viewBox="0 0 32 32" aria-hidden="true">
        <defs>
          <linearGradient id="wordmark-g" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#6c58fa" />
            <stop offset="0.55" stopColor="#4f7cff" />
            <stop offset="1" stopColor="#1fc8e3" />
          </linearGradient>
        </defs>
        <rect width="32" height="32" rx="10" fill="url(#wordmark-g)" />
        <path d="M16 6.5c3.6 4.3 6.3 7.9 6.3 11.4a6.3 6.3 0 0 1-12.6 0c0-3.5 2.7-7.1 6.3-11.4Z" fill="white" />
        <circle cx="13.6" cy="18.2" r="1.7" fill="#6c58fa" opacity="0.55" />
      </svg>
      <span className="text-[18px] font-bold tracking-[-0.02em] text-slate-900">InkFlow</span>
    </div>
  );
}

function initialTab(): WorkspaceId {
  try {
    const t = localStorage.getItem(TAB_KEY);
    if (t === 'voice' || t === 'handwriting') return t;
  } catch {
    /* ignore */
  }
  return 'voice';
}

/**
 * Input workspace with two independent tools. Both stay mounted, so switching
 * tabs never loses unsaved content; the hidden one is simply not displayed.
 * Only one input runs at a time: leaving the Voice tab pauses a recording.
 */
export default function App() {
  const [tab, setTab] = useState<WorkspaceId>(initialTab);
  const [focus, setFocus] = useState(false);
  const [recording, setRecording] = useState(false);
  const [medicinesOpen, setMedicinesOpen] = useState(false);
  const [usualsOpen, setUsualsOpen] = useState(false);

  useEffect(() => {
    void requestPersistentStorage();
  }, []);
  useEffect(() => {
    try {
      localStorage.setItem(TAB_KEY, tab);
    } catch {
      /* ignore */
    }
  }, [tab]);

  const onRecordingChange = useCallback((r: boolean) => setRecording(r), []);

  return (
    <ConfirmProvider>
      <div className="app-shell flex h-full flex-col bg-canvas">
        {!focus && (
          <header className="flex shrink-0 items-center gap-3 border-b border-slate-200 bg-chrome px-3 pt-[env(safe-area-inset-top)] sm:px-4">
            <Wordmark />
            <div className="flex flex-1 justify-center md:justify-start md:pl-6">
              <WorkspaceTabs
                active={tab}
                onChange={setTab}
                badges={{
                  voice: recording ? <span className="h-2 w-2 animate-pulse rounded-full bg-red-500" aria-label="recording" /> : undefined,
                }}
              />
            </div>
            <div className="flex items-center gap-0.5">
              <button
                type="button"
                onClick={() => setUsualsOpen(true)}
                title="My usual prescriptions"
                aria-label="My usuals"
                data-testid="open-usuals"
                className="inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-[13px] font-semibold text-slate-600 hover:bg-slate-100 hover:text-slate-900"
              >
                <span className="text-amber-500">
                  <StarIcon size={16} filled />
                </span>
                <span className="hidden lg:inline">My usuals</span>
              </button>
              <button
                type="button"
                onClick={() => setMedicinesOpen(true)}
                title="Medicine dictionary"
                aria-label="Medicine dictionary"
                className="inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-[13px] font-semibold text-slate-600 hover:bg-slate-100 hover:text-slate-900"
              >
                <PillIcon size={17} />
                <span className="hidden lg:inline">Medicines</span>
              </button>
              <ThemeToggle />
            </div>
          </header>
        )}
        <main className="relative min-h-0 flex-1">
          <section id="panel-voice" role="tabpanel" aria-labelledby="tab-voice" hidden={tab !== 'voice'} className="h-full">
            <VoiceWorkspace active={tab === 'voice'} onRecordingChange={onRecordingChange} />
          </section>
          <section id="panel-handwriting" role="tabpanel" aria-labelledby="tab-handwriting" hidden={tab !== 'handwriting'} className="h-full">
            <HandwritingWorkspace onFocusModeChange={setFocus} />
          </section>
        </main>
      </div>
      <MedicineDictionaryDialog open={medicinesOpen} onClose={() => setMedicinesOpen(false)} />
      <FavouritesDialog open={usualsOpen} onClose={() => setUsualsOpen(false)} />
    </ConfirmProvider>
  );
}
