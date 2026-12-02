import React from 'react';
import { FolderGit2, Plus, RefreshCw, CheckCircle2, AlertTriangle } from 'lucide-react';
import { WizardState } from '../../../hooks/useWizardFlow';

interface ProjectStepProps {
  state: WizardState;
  updateState: (updates: Partial<WizardState>) => void;
  handlers: any;
  invoke: <T = unknown>(channel: string, ...args: unknown[]) => Promise<T>;
}

/**
 * Step 3 — choose the project to work on.
 *
 * Two modes:
 *  - 'existing': pick a repository discovered under the store root.
 *  - 'new':      create a fresh project directory inside the store root.
 *
 * The Next button stays disabled until a mode is chosen and, for an existing
 * repo, until the repo check reports it is a git repository.
 */
export const ProjectStep: React.FC<ProjectStepProps> = ({ state, updateState, handlers }) => {
  const isExisting = state.wizardMode === 'existing';
  const isNew = state.wizardMode === 'new';

  return (
    <div className="space-y-6 max-w-2xl mx-auto w-full py-12" data-testid="wizard-project-step">
      <div className="flex flex-col gap-1 mb-6 text-center">
        <h2 className="text-2xl font-black text-white uppercase tracking-tighter flex items-center justify-center gap-4">
          <FolderGit2 size={32} className="text-copernicus-phosphor" /> Select Project
        </h2>
        <p className="text-[11px] text-zinc-500 uppercase tracking-[0.4em] opacity-60">
          Open an existing repository or start something new
        </p>
      </div>

      <div className="bg-black/40 border border-copernicus-steel/20 rounded-2xl p-10 space-y-8 shadow-2xl relative overflow-hidden">
        <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-transparent via-copernicus-phosphor/20 to-transparent" />

        {/* Mode picker */}
        <div className="grid grid-cols-2 gap-4">
          <button
            type="button"
            onClick={() => updateState({ wizardMode: 'existing', newProjectName: '', repoStatus: null })}
            data-testid="wizard-mode-existing"
            aria-pressed={isExisting}
            className={`flex flex-col items-start gap-2 p-5 rounded-xl border text-left transition-all ${
              isExisting
                ? 'border-copernicus-phosphor bg-copernicus-phosphor/10'
                : 'border-copernicus-steel/30 bg-black/20 hover:border-copernicus-steel/60'
            }`}
          >
            <FolderGit2 size={20} className="text-copernicus-phosphor" />
            <span className="text-xs font-bold uppercase tracking-wide">Open Existing</span>
            <span className="text-[11px] text-zinc-500">Pick a repository already in your store</span>
          </button>

          <button
            type="button"
            onClick={() => updateState({ wizardMode: 'new', selectedProject: '', repoStatus: null })}
            data-testid="wizard-mode-new"
            aria-pressed={isNew}
            className={`flex flex-col items-start gap-2 p-5 rounded-xl border text-left transition-all ${
              isNew
                ? 'border-copernicus-phosphor bg-copernicus-phosphor/10'
                : 'border-copernicus-steel/30 bg-black/20 hover:border-copernicus-steel/60'
            }`}
          >
            <Plus size={20} className="text-copernicus-phosphor" />
            <span className="text-xs font-bold uppercase tracking-wide">Create New</span>
            <span className="text-[11px] text-zinc-500">Start a fresh project in your store</span>
          </button>
        </div>

        {/* Existing project picker */}
        {isExisting && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <label className="text-[11px] font-mono text-zinc-500 uppercase tracking-widest">Repositories Found</label>
              <button
                type="button"
                onClick={() => handlers.handleBrowseProject?.()}
                data-testid="wizard-browse-project"
                className="flex items-center gap-2 text-[11px] font-mono uppercase tracking-widest text-zinc-400 hover:text-white"
              >
                <RefreshCw size={12} /> Browse
              </button>
            </div>

            {state.availableProjects.length === 0 ? (
              <p className="text-[11px] text-zinc-500 italic" data-testid="wizard-no-projects">
                No repositories found in the store root yet. Use Browse to pick one manually.
              </p>
            ) : (
              <div className="grid grid-cols-2 gap-2 max-h-56 overflow-y-auto">
                {state.availableProjects.map((name) => (
                  <button
                    type="button"
                    key={name}
                    onClick={() => updateState({ selectedProject: name, repoStatus: 'checking' })}
                    data-testid={`wizard-project-${name}`}
                    className={`flex items-center gap-2 px-4 py-3 rounded-lg border text-left text-[11px] font-mono transition-all ${
                      state.selectedProject === name
                        ? 'border-copernicus-phosphor bg-copernicus-phosphor/10 text-white'
                        : 'border-copernicus-steel/30 bg-black/20 text-zinc-400 hover:border-copernicus-steel/60'
                    }`}
                  >
                    <FolderGit2 size={14} className="shrink-0" /> {name}
                  </button>
                ))}
              </div>
            )}

            {state.selectedProject && (
              <div className="flex items-center gap-3 p-4 rounded-xl border border-copernicus-steel/20 bg-black/20 text-[11px] font-mono text-zinc-400">
                {state.repoStatus === 'has-git' && (
                  <CheckCircle2 size={14} className="text-green-400 shrink-0" />
                )}
                {state.repoStatus === 'no-git' && (
                  <AlertTriangle size={14} className="text-amber-400 shrink-0" />
                )}
                {state.repoStatus === 'checking' && (
                  <RefreshCw size={14} className="text-zinc-500 shrink-0 animate-spin" />
                )}
                <span className="truncate">{state.selectedProject}</span>
                {state.repoStatus === 'no-git' && (
                  <button
                    type="button"
                    onClick={() => handlers.handleInitGitRepo?.()}
                    data-testid="wizard-init-git"
                    className="ml-auto text-[10px] font-bold uppercase tracking-widest text-amber-400 hover:text-amber-300 shrink-0"
                  >
                    Init Git
                  </button>
                )}
              </div>
            )}

            {state.repoInitError && (
              <p className="text-[11px] text-red-400">{state.repoInitError}</p>
            )}
          </div>
        )}

        {/* New project form */}
        {isNew && (
          <div className="space-y-4">
            <label className="text-[11px] font-mono text-zinc-500 uppercase tracking-widest block">
              Project Name
            </label>
            <input
              type="text"
              value={state.newProjectName}
              onChange={(e) => updateState({ newProjectName: e.target.value })}
              data-testid="wizard-new-project-name"
              placeholder="my-project"
              className="w-full bg-black/60 border border-copernicus-steel/40 rounded-xl p-4 text-xs text-zinc-300 font-mono"
            />
            <p className="text-[11px] text-zinc-500">
              Will be created at{' '}
              <span className="font-mono text-zinc-400">
                {state.workspacePath || '(store root)'}/{state.newProjectName || '<name>'}
              </span>
            </p>
          </div>
        )}
      </div>
    </div>
  );
};
