import React, { useEffect, useRef, useState } from 'react';

const ipcRenderer = window.ipcRenderer || {
  on: () => {},
  off: () => {},
  send: () => {},
};

interface SplashScreenProps {
  onComplete?: () => void;
}

const COLS = 88;
const ROWS = 26;

interface PlanetSpec {
  rx: number;
  ry: number;
  speed: number;
  phase: number;
  glyph: string;
  label: string;
  hasMoon?: boolean;
}

const PLANETS: PlanetSpec[] = [
  { rx: 10, ry: 3.6, speed: 2.3, phase: 0.4, glyph: 'o', label: 'MER' },
  { rx: 16, ry: 5.5, speed: 1.55, phase: 2.1, glyph: '0', label: 'VEN' },
  { rx: 23, ry: 7.6, speed: 1.05, phase: 4.0, glyph: '(@)', label: 'TER', hasMoon: true },
  { rx: 29, ry: 9.4, speed: 0.78, phase: 1.2, glyph: 'o', label: 'MAR' },
  { rx: 36, ry: 11.2, speed: 0.46, phase: 5.2, glyph: '(==)', label: 'JUP' },
  { rx: 41.5, ry: 12.2, speed: 0.31, phase: 3.1, glyph: '=(O)=', label: 'SAT' },
];

const STARS: Array<{ x: number; y: number; phase: number; ch: string }> = Array.from(
  { length: 42 },
  (_, i) => ({
    x: (i * 37 + 11) % COLS,
    y: (i * 19 + 5) % ROWS,
    phase: i * 0.9,
    ch: i % 3 === 0 ? '+' : i % 2 === 0 ? '.' : '*',
  })
);

function renderSolarFrame(t: number): string {
  const grid: string[][] = Array.from({ length: ROWS }, () => Array<string>(COLS).fill(' '));
  const cx = Math.floor(COLS / 2);
  const cy = Math.floor(ROWS / 2);

  const setCell = (x: number, y: number, ch: string, onlyIfBlank = false) => {
    const row = grid[y];
    if (!row || x < 0 || x >= COLS) return;
    if (onlyIfBlank && row[x] !== ' ') return;
    row[x] = ch;
  };

  // Subtle twinkling starfield
  for (const s of STARS) {
    const blink = Math.sin(t * 2.2 + s.phase);
    if (blink > -0.2) {
      setCell(s.x, s.y, blink > 0.75 ? s.ch : '.');
    }
  }

  // Concentric heliocentric elliptical orbit rings
  for (const p of PLANETS) {
    const steps = Math.round(p.rx * 5.2);
    for (let i = 0; i < steps; i++) {
      const a = (i / steps) * Math.PI * 2;
      const x = Math.round(cx + Math.cos(a) * p.rx);
      const y = Math.round(cy + Math.sin(a) * p.ry);
      if (i % 2 === 0) setCell(x, y, '·', true);
    }
  }

  // Central pulsing Sun (Heliocentric core)
  const pulse = Math.sin(t * 4.0) > 0;
  const sunLines = pulse
    ? ['  \\ | /  ', ' --(@)-- ', '  / | \\  ']
    : ['  . * .  ', ' -=(#)=- ', '  . * .  '];

  sunLines.forEach((line, rowOffset) => {
    const y = cy - 1 + rowOffset;
    const startX = cx - Math.floor(line.length / 2);
    for (let i = 0; i < line.length; i++) {
      const ch = line.charAt(i);
      if (ch !== ' ') setCell(startX + i, y, ch);
    }
  });

  // Orbiting planets (+ Earth's moon)
  for (const p of PLANETS) {
    const angle = p.phase + t * p.speed;
    const px = Math.round(cx + Math.cos(angle) * p.rx);
    const py = Math.round(cy + Math.sin(angle) * p.ry);
    const startX = px - Math.floor(p.glyph.length / 2);

    for (let i = 0; i < p.glyph.length; i++) {
      setCell(startX + i, py, p.glyph.charAt(i));
    }

    if (p.hasMoon) {
      const ma = t * 5.4;
      const mx = Math.round(px + Math.cos(ma) * 3.4);
      const my = Math.round(py + Math.sin(ma) * 1.4);
      setCell(mx, my, '*');
    }
  }

  return grid.map((row) => row.join('')).join('\n');
}

export const SplashScreen: React.FC<SplashScreenProps> = ({ onComplete }) => {
  const params = new URLSearchParams(window.location.search);
  const phosphorHex = params.get('phosphor') ?? '#4ADE80';
  const appVersion = params.get('version') ?? '0.1.0';

  const [poweredOn, setPoweredOn] = useState(false);
  const [statusText, setStatusText] = useState<string>('Initializing heliocentric harness...');
  const [frameText, setFrameText] = useState<string>(() => renderSolarFrame(0));
  const [bootStep, setBootStep] = useState<number>(0);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    document.documentElement.style.setProperty('--phosphor', phosphorHex);
  }, [phosphorHex]);

  useEffect(() => {
    const start = performance.now();
    const tick = (now: number) => {
      const t = (now - start) / 1000;
      setFrameText(renderSolarFrame(t));
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  useEffect(() => {
    const timeouts: NodeJS.Timeout[] = [];
    timeouts.push(setTimeout(() => setPoweredOn(true), 120));
    timeouts.push(setTimeout(() => setBootStep(1), 400));
    timeouts.push(setTimeout(() => setBootStep(2), 900));
    timeouts.push(setTimeout(() => setBootStep(3), 1400));

    const bootNotifyTimeout = setTimeout(() => {
      ipcRenderer.send('splash-ready');
    }, 2000);
    timeouts.push(bootNotifyTimeout);

    const handleStatus = (_e: any, msg: string) => {
      setStatusText(msg);
    };
    const handleReady = () => {
      if (onComplete) onComplete();
    };

    ipcRenderer.on('app:ready-status', handleStatus);
    ipcRenderer.on('app:ready', handleReady);

    const failsafeWarn = setTimeout(() => {
      setStatusText('Syncing workspace services…');
    }, 4000);
    timeouts.push(failsafeWarn);

    const failsafeComplete = setTimeout(() => {
      if (onComplete) onComplete();
    }, 5000);
    timeouts.push(failsafeComplete);

    return () => {
      timeouts.forEach(clearTimeout);
      ipcRenderer.off('app:ready-status', handleStatus);
      ipcRenderer.off('app:ready', handleReady);
    };
  }, [onComplete]);

  return (
    <div
      data-testid="copernicus-splash"
      className="fixed inset-0 z-[9999] bg-[#040704] overflow-hidden select-none cursor-wait flex flex-col items-center justify-center font-mono text-[var(--phosphor)]"
    >
      {/* Draggable Title Region */}
      <div
        className="absolute top-0 left-0 h-8 w-full pl-20 z-[100]"
        style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
      />

      {/* CRT Phosphor Scanlines + Vignette */}
      <div className="absolute inset-0 z-40 pointer-events-none bg-[linear-gradient(rgba(18,16,16,0)_50%,rgba(0,0,0,0.32)_50%)] bg-[length:100%_4px]" />
      <div className="absolute inset-0 z-30 pointer-events-none bg-[radial-gradient(circle_at_center,transparent_45%,rgba(0,0,0,0.75)_100%)]" />

      {/* Top Terminal Header */}
      <div className="absolute top-4 left-6 right-6 z-20 flex items-center justify-between text-[11px] tracking-[0.22em] uppercase opacity-75">
        <span>COPERNICUS // HELIOCENTRIC AGENT HARNESS</span>
        <span>v{appVersion}</span>
      </div>

      {/* Main CRT Terminal Frame */}
      <div
        className={`relative z-20 flex flex-col items-center gap-4 px-6 py-5 border border-[var(--phosphor)]/25 bg-[#030804]/90 rounded shadow-[0_0_50px_rgba(74,222,128,0.12)] transition-all duration-500 ${
          poweredOn ? 'opacity-100 scale-100' : 'opacity-0 scale-95'
        }`}
      >
        <div className="text-[11px] tracking-[0.35em] uppercase text-[var(--phosphor)]/90 font-bold">
          C O P E R N I C U S &nbsp; I D E
        </div>

        {/* Live Animated High-Res ASCII Solar System */}
        <pre
          data-testid="solar-system-ascii"
          className="text-[11px] leading-[1.15] tracking-[0.06em] whitespace-pre text-[var(--phosphor)]"
          style={{ textShadow: '0 0 8px rgba(74, 222, 128, 0.55)' }}
        >
          {frameText}
        </pre>

        {/* Live Boot Telemetry Strip */}
        <div className="w-full flex items-center justify-between text-[10px] tracking-widest uppercase border-t border-[var(--phosphor)]/20 pt-3 gap-6">
          <div className="flex items-center gap-4">
            <span className={bootStep >= 1 ? 'opacity-90' : 'opacity-30'}>[OK] LEDGER</span>
            <span className={bootStep >= 2 ? 'opacity-90' : 'opacity-30'}>[OK] WORKFLOW ENGINE</span>
            <span className={bootStep >= 3 ? 'opacity-90' : 'opacity-30'}>[OK] BYO MODEL BUS</span>
          </div>
          <span className="text-[var(--phosphor)]/80 truncate max-w-[260px] animate-pulse">
            &gt; {statusText}
          </span>
        </div>
      </div>
    </div>
  );
};

export default SplashScreen;
