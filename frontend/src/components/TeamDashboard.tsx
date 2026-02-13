import { useState } from 'react';
import type { CreateTeamRequest } from '../types';

interface TeamDashboardProps {
  onSpawn: (request: CreateTeamRequest) => void;
  isLoading: boolean;
}

/** Boot-screen launch interface with command center aesthetic */
export function TeamDashboard({ onSpawn, isLoading }: TeamDashboardProps) {
  const [description, setDescription] = useState('');
  const [isFocused, setIsFocused] = useState(false);

  const handleLaunch = () => {
    onSpawn({ project_description: description.trim() });
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && e.ctrlKey && description.trim() && !isLoading) {
      handleLaunch();
    }
  };

  return (
    <div
      className="flex flex-col items-center justify-center min-h-screen p-8 wr-grid-bg relative overflow-hidden"
      style={{ background: 'var(--wr-void)' }}
    >
      {/* Ambient corner markers */}
      <div className="absolute top-6 left-6 w-10 h-10" style={{ borderTop: '1px solid var(--wr-grid-bright)', borderLeft: '1px solid var(--wr-grid-bright)' }} />
      <div className="absolute top-6 right-6 w-10 h-10" style={{ borderTop: '1px solid var(--wr-grid-bright)', borderRight: '1px solid var(--wr-grid-bright)' }} />
      <div className="absolute bottom-6 left-6 w-10 h-10" style={{ borderBottom: '1px solid var(--wr-grid-bright)', borderLeft: '1px solid var(--wr-grid-bright)' }} />
      <div className="absolute bottom-6 right-6 w-10 h-10" style={{ borderBottom: '1px solid var(--wr-grid-bright)', borderRight: '1px solid var(--wr-grid-bright)' }} />

      {/* Header with staggered boot animation */}
      <div
        className="flex flex-col items-center mb-10"
        style={{ animation: 'boot-sequence 0.8s ease-out both' }}
      >
        {/* Crosshair logo */}
        <div
          className="w-12 h-12 flex items-center justify-center mb-6 relative"
          style={{ border: '1px solid var(--wr-grid-bright)' }}
        >
          <div
            className="w-3 h-3 rounded-full"
            style={{
              background: 'var(--wr-phosphor)',
              boxShadow: '0 0 12px var(--wr-phosphor), 0 0 24px var(--wr-phosphor-muted)',
              animation: 'pulse-glow 3s ease-in-out infinite',
            }}
          />
          {/* Cross lines */}
          <span className="absolute w-full h-px top-1/2" style={{ background: 'var(--wr-grid-bright)' }} />
          <span className="absolute h-full w-px left-1/2" style={{ background: 'var(--wr-grid-bright)' }} />
        </div>

        <h1
          className="wr-display text-3xl font-extrabold uppercase tracking-[0.3em] mb-1"
          style={{ color: 'var(--wr-text-bright)' }}
        >
          AGENTTEAM
        </h1>
        <div
          className="wr-mono text-xs uppercase tracking-[0.25em] wr-glow-green"
        >
          PROJECT WAR ROOM
        </div>
      </div>

      {/* Mission briefing panel */}
      <div
        className="w-full max-w-xl"
        style={{
          animation: 'boot-sequence 0.8s ease-out 0.15s both',
        }}
      >
        {/* Description box */}
        <div
          className="relative"
          style={{
            border: `1px solid ${isFocused ? 'var(--wr-cyan-dim)' : 'var(--wr-grid)'}`,
            background: 'var(--wr-base)',
            transition: 'border-color 0.3s ease',
            boxShadow: isFocused ? '0 0 20px var(--wr-cyan-muted), inset 0 0 30px var(--wr-cyan-muted)' : 'none',
          }}
        >
          {/* Field label */}
          <div
            className="wr-mono text-[0.6rem] uppercase tracking-[0.2em] px-4 py-2"
            style={{
              color: isFocused ? 'var(--wr-cyan)' : 'var(--wr-text-ghost)',
              borderBottom: '1px solid var(--wr-grid)',
              transition: 'color 0.3s ease',
            }}
          >
            MISSION BRIEFING
          </div>
          <textarea
            id="project-desc"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            onFocus={() => setIsFocused(true)}
            onBlur={() => setIsFocused(false)}
            onKeyDown={handleKeyDown}
            placeholder="Describe the objective for your agent team..."
            rows={6}
            className="w-full bg-transparent border-none outline-none resize-none wr-mono text-sm p-4 placeholder:opacity-20"
            style={{
              color: 'var(--wr-text-bright)',
              caretColor: 'var(--wr-cyan)',
              lineHeight: '1.8',
            }}
          />
        </div>

        {/* Help text */}
        <div
          className="wr-mono text-[0.6rem] mt-2 px-1"
          style={{ color: 'var(--wr-text-ghost)' }}
        >
          Describe what you want the agent team to accomplish. The lead agent will assemble
          a team, assign tasks, and coordinate the work.
        </div>

        {/* Launch button */}
        <button
          onClick={handleLaunch}
          disabled={isLoading || !description.trim()}
          className="w-full mt-5 py-3.5 wr-mono text-sm uppercase tracking-[0.2em] transition-all duration-300"
          style={{
            background: description.trim() && !isLoading
              ? 'var(--wr-phosphor-muted)'
              : 'var(--wr-surface)',
            border: `1px solid ${description.trim() && !isLoading ? 'var(--wr-phosphor-dim)' : 'var(--wr-grid)'}`,
            color: description.trim() && !isLoading
              ? 'var(--wr-phosphor)'
              : 'var(--wr-text-ghost)',
            cursor: description.trim() && !isLoading ? 'pointer' : 'not-allowed',
            textShadow: description.trim() && !isLoading ? '0 0 12px var(--wr-phosphor-muted)' : 'none',
            boxShadow: description.trim() && !isLoading ? '0 0 20px var(--wr-phosphor-muted)' : 'none',
          }}
        >
          {isLoading ? (
            <span style={{ animation: 'flicker 0.8s ease-in-out infinite' }}>
              INITIALIZING WAR ROOM...
            </span>
          ) : (
            'DEPLOY TEAM'
          )}
        </button>

        {/* Keyboard shortcut hint */}
        {description.trim() && !isLoading && (
          <div
            className="wr-mono text-[0.55rem] text-center mt-2"
            style={{ color: 'var(--wr-text-ghost)' }}
          >
            CTRL+ENTER TO DEPLOY
          </div>
        )}
      </div>

      {/* Bottom decorative sys info */}
      <div
        className="absolute bottom-6 wr-mono text-[0.55rem] flex items-center gap-6"
        style={{
          color: 'var(--wr-text-ghost)',
          animation: 'boot-sequence 0.8s ease-out 0.3s both',
        }}
      >
        <span>SYS//CLAUDE-AGENT-SDK</span>
        <span style={{ color: 'var(--wr-grid-bright)' }}>|</span>
        <span>PROTO//WEBSOCKET+REST</span>
        <span style={{ color: 'var(--wr-grid-bright)' }}>|</span>
        <span>AUTH//LOCAL</span>
      </div>
    </div>
  );
}
