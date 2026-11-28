import { useCallback, useEffect, useState } from 'react';
import { ConfirmProvider } from './components/common/ConfirmDialog';
import { WorkspaceTabs, type WorkspaceId } from './components/navigation/WorkspaceTabs';
import { HandwritingWorkspace } from './components/handwriting/HandwritingWorkspace';
import { VoiceWorkspace } from './components/voice/VoiceWorkspace';
import { requestPersistentStorage } from './storage/IndexedDBStorage';
import { ThemeToggle } from './components/navigation/ThemeToggle';
import { MedicineDictionaryDialog } from './components/clinical/MedicineDictionaryDialog';
import { PillIcon } from './components/clinical/MedicineSuggestions';

const TAB_KEY = 'inkflow:workspace';

/** Nib-and-drop mark + name. */
function Wordmark() {
  return (
    <div className="hidden shrink-0 items-center gap-2 md:flex" aria-label="InkFlow">
      <svg width="26" height="26" viewBox="0 0 32 32" aria-hidden="true">
        <rect width="32" height="32" rx="8" className="fill-blue-600" />
        <path d="M16 6.5c3.6 4.3 6.3 7.9 6.3 11.4a6.3 6.3 0 0 1-12.6 0c0-3.5 2.7-7.1 6.3-11.4Z" className="fill-white" />
        <path d="M16 14.2v7.6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" className="text-blue-600" />
      </svg>
      <span className="font-serif text-[17px] font-semibold tracking-[-0.01em] text-slate-900">InkFlow</span>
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
                onClick={() => setMedicinesOpen(true)}
                title="Medicine dictionary"
                aria-label="Medicine dictionary"
                className="inline-flex h-9 items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-semibold text-slate-600 hover:bg-slate-100 hover:text-slate-900"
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
    </ConfirmProvider>
  );
}
