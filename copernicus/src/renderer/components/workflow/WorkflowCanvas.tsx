import React, { useState, useEffect, useRef } from 'react';
import { useIpcError } from '../../hooks/useIpcError';
import { unwrapIpc } from '../../types/ipc';
import { useWorkspaceStore } from '../../store/workspace'
import { useTourStore } from '../../store/tour';
import { WorkflowGraph, WFNode, WFEdge, NodeType, NodeStatus, WorkflowNodeData } from '../../../../electron/workflow/types';
import { NodeInspector } from './NodeInspector';
import { DispatchQueue } from './DispatchQueue';
import { ORCHESTRATOR_TILES, OrchestratorTile } from '../orchestrator/tiles'; // Import OrchestratorTile type
import { useOrchestratorStore } from '../../store/orchestrator';
import { useExtensionStore } from '../../store/extensionStore';
import log from '../../utils/logger'

const GRID_SIZE = 20;

interface PaletteTile {
  type: NodeType;
  label: string;
  defaultData: WorkflowNodeData;
  color: string;
}

const PALETTE_TRIGGERS: PaletteTile[] = [
  { type: 'trigger', label: 'Manual Start',    color: '#A78BFA',
    defaultData: { variant: 'manual' } },
  { type: 'trigger', label: 'Cron Schedule',   color: '#A78BFA',
    defaultData: { variant: 'cron', scheduleNl: 'every day at 9am', scheduleCron: '0 9 * * *' } },
  { type: 'trigger', label: 'Story Activated', color: '#A78BFA',
    defaultData: { variant: 'story-activated' } },
  { type: 'trigger', label: 'Status Change',   color: '#A78BFA',
    defaultData: { variant: 'story-status-change', expectedStatus: 'IN PROGRESS' } },
  { type: 'trigger', label: 'Terminal Exit',   color: '#A78BFA',
    defaultData: { variant: 'terminal-exit' } },
];

const PALETTE_AGENTS: PaletteTile[] = [
  { type: 'agent', label: 'Agent (BYO)', color: 'var(--phosphor)',
    defaultData: {
      variant: 'agent', provider: 'groq',
      modelId: 'openai/gpt-oss-120b', persona: 'Implementer',
      systemPrompt: '', task: '', contextFiles: [], outputChannel: 'terminal',
    } },
];

const PALETTE_TOOLS: PaletteTile[] = [
  { type: 'tool', label: 'Shell Command',   color: '#60A5FA',
    defaultData: { variant: 'shell-command', command: '' } },
  { type: 'tool', label: 'Makefile Target', color: '#60A5FA',
    defaultData: { variant: 'makefile-run', command: 'test' } },
  { type: 'tool', label: 'File Read',       color: '#60A5FA',
    defaultData: { variant: 'file-read', filePath: '' } },
  { type: 'tool', label: 'File Write',      color: '#60A5FA',
    defaultData: { variant: 'file-write', filePath: '', content: '' } },
  { type: 'tool', label: 'Story Update',    color: '#60A5FA',
    defaultData: { variant: 'story-update', field: 'status', value: '' } },
  { type: 'tool', label: 'Log Event',       color: '#60A5FA',
    defaultData: { variant: 'log-event', message: '' } },
  { type: 'tool', label: 'Screenshot',      color: '#60A5FA',
    defaultData: { variant: 'screenshot' } },
  { type: 'tool', label: 'Browser',         color: '#34D399',
    defaultData: { variant: 'browser-action', action: 'screenshot' } },
];

const PALETTE_DECISIONS: PaletteTile[] = [
  { type: 'decision', label: 'Exit Code Gate',  color: '#FBBF24',
    defaultData: { variant: 'exit-code-gate' } },
  { type: 'decision', label: 'Output Match',    color: '#FBBF24',
    defaultData: { variant: 'output-match', pattern: '' } },
  { type: 'decision', label: 'Human Approval',  color: '#FBBF24',
    defaultData: { variant: 'human-approval' } },
  { type: 'decision', label: 'Status Check',    color: '#FBBF24',
    defaultData: { variant: 'story-status-check', expectedStatus: 'COMPLETE' } },
];

const PALETTE_FLOW: PaletteTile[] = [
  { type: 'flow', label: 'Delay', color: '#71717A',
    defaultData: { variant: 'delay', durationMs: 2000 } },
];

const PALETTE_QUALITY: PaletteTile[] = [
  { type: 'verification', label: 'Verification Gate', color: '#10B981',
    defaultData: { variant: 'verification', checklist: [] } },
];

// Group orchestrator tiles by category
const categoryMap: { [key: string]: string } = {
  'vcs': 'SOURCE CONTROL',
  'container': 'INFRASTRUCTURE',
  'browser': 'BROWSER',
  'review': 'QUALITY TOOLS',
  'search': 'SEARCH',
};

const orchestratorTileCategories: Record<string, OrchestratorTile[]> = {
  'SOURCE CONTROL': [],
  'INFRASTRUCTURE': [],
  'BROWSER': [],
  'QUALITY TOOLS': [],
  'SEARCH': [],
};

ORCHESTRATOR_TILES.forEach(tile => {
  const mappedCategory = categoryMap[tile.category];
  if (mappedCategory) { // Check if mappedCategory exists
    orchestratorTileCategories[mappedCategory]!.push(tile); // Added non-null assertion
  }
});


interface WorkflowStatusPush {
  rewoundTo?: number
  detachedHead?: boolean
}

function NodePaletteSection({
  title, nodes, onDragStart, orchestratorTiles
}: {
  title: string;
  nodes?: PaletteTile[];
  onDragStart?: (tile: PaletteTile) => void;
  orchestratorTiles?: OrchestratorTile[];
}) {
  return (
    <div>
      <p className="text-[11px] uppercase tracking-widest text-zinc-600 mb-1 px-1">
        {title}
      </p>
      <div className="flex flex-col gap-1">
        {nodes && nodes.map(tile => (
          <div
            key={tile.label}
            draggable
            onDragStart={() => onDragStart && onDragStart(tile)}
            className="px-2 py-1.5 rounded text-[11px] font-mono cursor-grab
                       select-none bg-zinc-900 border hover:bg-zinc-800 transition-colors"
            style={{ borderColor: tile.color, color: tile.color }}
          >
            {tile.label}
          </div>
        ))}
        {orchestratorTiles && orchestratorTiles.map(tile => (
          <div
            key={tile.id}
            draggable
            onDragStart={(e) => {
              e.dataTransfer.setData('tile-id', tile.id);
              e.dataTransfer.effectAllowed = 'copy';
            }}
            className="px-2 py-1.5 rounded text-[11px] font-mono cursor-grab
                       select-none bg-zinc-900 border hover:bg-zinc-800 transition-colors"
            style={{ borderColor: '#FFD700', color: '#FFD700' }} // A distinct color for orchestrator tiles
          >
            {tile.label}
          </div>
        ))}
      </div>
    </div>
  );
}

export default function WorkflowCanvas() {
  const invoke = useIpcError();
  const {
    activeStoryId,
    setActiveWorkflowTemplate,
    activeWorkflowTemplate,
    activeView,
  } = useWorkspaceStore();

  const {
    tourStep,
    setTourStep,
    setTourHighlight,
    setHasCompletedTour,
  } = useTourStore();

  const {
    selectedNodeId: storeSelectedNodeId,
    setSelectedNodeId: setStoreSelectedNodeId,
    canvasNodes: orchestratorNodes,
    setTiles,
    addNodeFromTile: addOrchestratorNode,
    updateNode: updateOrchestratorNode,
  } = useOrchestratorStore();

  const [localSelectedNodeId, setLocalSelectedNodeId] = useState<string | null>(null);
  
  const selectedNodeId = activeView === 'orchestrator' ? storeSelectedNodeId : localSelectedNodeId;
  const setSelectedNodeId = (id: string | null) => {
    if (activeView === 'orchestrator') setStoreSelectedNodeId(id);
    else setLocalSelectedNodeId(id);
  };

  const [nodes, setNodes] = useState<WFNode[]>([]);
  const [edges, setEdges] = useState<WFEdge[]>([]);
  const [templates, setTemplates] = useState<{id:string;name:string;description:string}[]>([]);
  const [snapshots, setSnapshots] = useState<Map<string, string>>(new Map());
  const [detachedHead, setDetachedHead] = useState(false);
  const [rewindError, setRewindError] = useState<string | null>(null);

  const [draggingNodeId, setDraggingNodeId] = useState<string | null>(null);
  const [connectingNodeId, setConnectingNodeId] = useState<string | null>(null);
  const [mousePos, setMousePos] = useState<{ x: number, y: number } | null>(null);

  const [isRunning, setIsRunning] = useState(false);
  const [rootPath, setRootPath] = useState<string>('');

  const [showQueue, setShowQueue] = useState(false);
  const [designerMode, setDesignerMode] = useState<'pipeline' | 'graph'>('pipeline');
  const [authStatus, setAuthStatus] = useState<Record<string, boolean>>({});
  const [availableModels, setAvailableModels] = useState<{id:string;name:string;provider:string}[]>([]);
  const [draggingTile, setDraggingTile] = useState<PaletteTile | null>(null);
  const [context, setContext] = useState<Record<string, string>>({});

  const extensionWorkflowNodes = useExtensionStore(s => s.workflowNodes);

  const svgRef = useRef<SVGSVGElement>(null);
  const wasNodeClickHandled = useRef<boolean>(false);

  // Sync store nodes to local nodes if changed in inspector
  useEffect(() => {
    if (activeView === 'orchestrator') {
      setNodes(prev => {
        const nextNodes = [...prev];
        let changed = false;
        orchestratorNodes.forEach(sn => {
          const idx = nextNodes.findIndex(n => n.id === sn.id);
          if (idx > -1) {
             // Update existing
             const existing = nextNodes[idx];
             if (existing) {
               const newData = { ...existing.data, ...sn.config };
               if (existing.label !== sn.label || 
                   existing.x !== sn.position.x || 
                   existing.y !== sn.position.y || 
                   JSON.stringify(existing.data) !== JSON.stringify(newData)) {
                  nextNodes[idx] = {
                    ...existing,
                    id: existing.id,
                    label: sn.label,
                    x: sn.position.x,
                    y: sn.position.y,
                    data: newData as WorkflowNodeData
                  };
                  changed = true;
               }
             }
          } else {
            // New node from store
            nextNodes.push({
              id: sn.id,
              type: 'tool',
              label: sn.label,
              x: sn.position.x,
              y: sn.position.y,
              data: { variant: sn.tileId, ...sn.config } as unknown as WorkflowNodeData
            });
            changed = true;
          }
        });
        return changed ? nextNodes : prev;
      });
    }
  }, [orchestratorNodes, activeView]);

  // Initial fetch
  useEffect(() => {
    setTiles(ORCHESTRATOR_TILES);
    invoke<string>('app:get-root-path')
      .then((result: any) => setRootPath(result.data || result))
      .catch((err) => log.error('Failed to get root path:', err));

    invoke<{id:string;name:string;description:string}[]>('workflow:list-templates')
      .then((result: any) => setTemplates(result.data || result))
      .catch(log.error);

    invoke<any[]>('auth:status').then((result: any) => {
      const data = result.data || result;
      const active: Record<string, boolean> = {};
      if (Array.isArray(data)) {
        data.forEach((s: any) => { active[s.provider] = s.isActive; });
      }
      setAuthStatus(active);
    }).catch(log.error);

    invoke<any[]>('models:list').then((result: any) => setAvailableModels(result.data || result)).catch(log.error);
  }, [invoke]);

  useEffect(() => {
    if (activeWorkflowTemplate) {
      invoke('workflow:get-snapshots', activeWorkflowTemplate).then(res => {
        const list = unwrapIpc<{node_id: string; id: string}[]>(res) ?? [];
        setSnapshots(new Map(list.map(s => [s.node_id, s.id])));
      });
    }
  }, [invoke, activeWorkflowTemplate]);

  useEffect(() => {
    const remove = window.ipcRenderer.on('workflow:status', (_e, payload: WorkflowStatusPush) => {
      setDetachedHead(payload?.detachedHead === true);
    });
    return () => remove();
  }, []);

  // Keyboard delete
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedNodeId) {
        if (document.activeElement?.tagName === 'INPUT' || document.activeElement?.tagName === 'TEXTAREA') {
          return;
        }
        setNodes(prev => prev.filter(n => n.id !== selectedNodeId));
        setEdges(prev => prev.filter(e => e.source !== selectedNodeId && e.target !== selectedNodeId));
        setSelectedNodeId(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedNodeId]);

  // Status consumption
  useEffect(() => {
    let interval: NodeJS.Timeout;

    if (isRunning) {
      interval = setInterval(async () => {
        try {
          const result = await invoke<any>('workflow:status')
          const data = result.data || result;

          if (data.state === 'COMPLETE' || data.state === 'FAILED') {
            setIsRunning(false);
          }

          setNodes(prev => prev.map(n => ({
            ...n,
            status: data.nodeStatuses[n.id]?.status || data.nodeStatuses[n.id] || 'idle',
            error: data.nodeStatuses[n.id]?.error
          })));

          if (data.context) setContext(data.context);

        } catch (e) {
          log.error("Polling error", e);
        }
      }, 1000);
    }

    return () => clearInterval(interval);
  }, [isRunning, invoke]);

  // Real-time status updates
  useEffect(() => {
    const removeListener = window.ipcRenderer.on('workflow:status-update', (_event: any, update: any) => {
      setNodes(prev => prev.map(n => {
        if (n.id === update.nodeId) {
          return { ...n, status: update.status, error: update.error };
        }
        return n;
      }));
    });
    return () => removeListener();
  }, []);

  const getSvgCoordinates = (e: React.MouseEvent | React.DragEvent) => {
    const svg = svgRef.current;
    if (!svg) return { x: 0, y: 0 };

    const CTM = svg.getScreenCTM();
    if (!CTM) return { x: 0, y: 0 };

    return {
      x: (e.clientX - CTM.e) / CTM.a,
      y: (e.clientY - CTM.f) / CTM.d
    };
  };

  const handleMouseDown = (e: React.MouseEvent, nodeId: string) => {
    e.stopPropagation();
    setSelectedNodeId(nodeId);
    wasNodeClickHandled.current = true;
    if (e.shiftKey) {
        setConnectingNodeId(nodeId);
        setDraggingNodeId(null);
        setMousePos(getSvgCoordinates(e));
    } else {
        setDraggingNodeId(nodeId);
        setConnectingNodeId(null);
    }
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    const coords = getSvgCoordinates(e);
    setMousePos(coords);

    if (draggingNodeId) {
      setNodes(prev => prev.map(n => {
        if (n.id === draggingNodeId) {
          const nextPos = {
            x: Math.round(coords.x / GRID_SIZE) * GRID_SIZE,
            y: Math.round(coords.y / GRID_SIZE) * GRID_SIZE
          };
          if (activeView === 'orchestrator') {
            updateOrchestratorNode(n.id, { position: nextPos });
          }
          return {
            ...n,
            ...nextPos
          };
        }
        return n;
      }));
    }
  };

  const handleMouseUp = () => {
    setDraggingNodeId(null);
    setConnectingNodeId(null);
    setMousePos(null);
    wasNodeClickHandled.current = false;
  };

  const handleNodeMouseUp = (e: React.MouseEvent, targetId: string) => {
      e.stopPropagation();
      wasNodeClickHandled.current = true;

      if (connectingNodeId) {
          if (connectingNodeId !== targetId) {
              const newEdge: WFEdge = {
                  id: `e-${Date.now()}`,
                  source: connectingNodeId,
                  target: targetId
              };
              setEdges(prev => [...prev, newEdge]);
          }
          setConnectingNodeId(null);
          setMousePos(null);
      } else {
          setDraggingNodeId(null);
      }
  };

  const handlePaletteDragStart = (tile: PaletteTile) => {
    setDraggingTile(tile);
  };

  const handleCanvasDrop = (e: React.DragEvent<SVGSVGElement>) => {
    e.preventDefault();
    const tileId = e.dataTransfer.getData('tile-id');

    if (tileId) {
      const tile = ORCHESTRATOR_TILES.find(t => t.id === tileId);
      if (tile && svgRef.current) {
        const coords = getSvgCoordinates(e);
        const x = Math.round(coords.x / GRID_SIZE) * GRID_SIZE;
        const y = Math.round(coords.y / GRID_SIZE) * GRID_SIZE;

        if (activeView === 'orchestrator') {
          addOrchestratorNode(tile, { x, y });
          return;
        }

        const newNode: WFNode = {
          id: `node-${Date.now()}`,
          type: 'tool',
          label: tile.label,
          x,
          y,
          data: { variant: tile.id, ...tile.defaultConfig } as unknown as WorkflowNodeData,
        };

        setNodes(prev => [...prev, newNode]);
        setSelectedNodeId(newNode.id);
        return;
      }
    }

    if (!draggingTile || !svgRef.current) return;

    const coords = getSvgCoordinates(e);
    const x = Math.round(coords.x / GRID_SIZE) * GRID_SIZE;
    const y = Math.round(coords.y / GRID_SIZE) * GRID_SIZE;

    const newNode: WFNode = {
      id: `node-${Date.now()}`,
      type: draggingTile.type,
      label: draggingTile.label,
      x,
      y,
      data: { ...draggingTile.defaultData },
    };

    setNodes(prev => [...prev, newNode]);
    setSelectedNodeId(newNode.id);
    setDraggingTile(null);
  };

  const runWorkflow = async () => {
    setIsRunning(true);
    setDetachedHead(false);
    setRewindError(null);
    setNodes(prev => prev.map(n => ({ ...n, status: 'idle', error: undefined })));

    const graph: WorkflowGraph = {
      id: 'wf-1',
      name: 'Current Workflow',
      nodes,
      edges
    };

    const result = await invoke<{ ok: boolean; error?: string }>('workflow:run', graph)
    const data = (result as { data?: typeof result }).data || result;
    if (!data.ok) {
      log.error('[WorkflowCanvas] workflow:run failed:', data.error)
      setIsRunning(false)
    }
  };

  const saveWorkflow = async () => {
      if (!rootPath) return;

      const workflowData: WorkflowGraph = {
          id: 'wf-current',
          name: 'Current Workflow',
          nodes,
          edges
      };

      const sep = rootPath.includes('/') ? '/' : '/';
      const filePath = `${rootPath}${sep}workflow${sep}workflow.json`;

      try {
          const result = await invoke<any>('fs:save-file', {
              filePath,
              content: JSON.stringify(workflowData, null, 2)
          })
          const data = result.data || result;
          if (!data.ok) {
              log.error('[WorkflowCanvas] fs:save-file failed:', data.error)
          }
      } catch (err) {
          log.error("Failed to save workflow:", err);
      }
  };

  const getNodeColor = (type: NodeType) => {
    switch (type) {
      case 'agent': return `var(--phosphor)`;
      case 'tool': return '#60A5FA';
      case 'decision': return '#FBBF24';
      case 'trigger': return '#A78BFA';
      case 'flow': return '#71717A';
      case 'verification': return '#10B981';
      default: return '#ccc';
    }
  };

  const getStatusColor = (status?: NodeStatus) => {
      switch (status) {
          case 'running': return '#3B82F6';
          case 'completed': return '#10B981';
          case 'failed':
          case 'error': return '#EF4444';
          case 'skipped': return '#71717A';
          case 'paused': return '#F59E0B';
          default: return 'transparent';
      }
  };

  useEffect(() => {
    const removeSave = window.ipcRenderer.on('workflow:save', () => {
      saveWorkflow();
    });
    const removeReset = window.ipcRenderer.on('workflow:reset-canvas', async () => {
      await invoke('workflow:reset');
      setNodes([]);
      setEdges([]);
      setIsRunning(false);
      setActiveWorkflowTemplate(null);
    });
    const removeRun = window.ipcRenderer.on('workflow:run-canvas', () => {
      runWorkflow();
    });

    return () => {
      removeSave();
      removeReset();
      removeRun();
    };
  }, [invoke, nodes, edges, rootPath, activeStoryId]);

  const loadTemplate = async (templateId: string) => {
    const tplResult = await invoke<any>('workflow:get-template', templateId);
    const tpl = tplResult.data || tplResult;
    if (tpl?.graph) {
      setNodes(tpl.graph.nodes);
      setEdges(tpl.graph.edges);
      setActiveWorkflowTemplate(templateId);
      if (activeStoryId) {
        setNodes(prev => prev.map(n =>
          n.type === 'trigger' ? { ...n, data: { ...n.data, storyId: activeStoryId } } : n
        ));
      }
    }
  };

  return (
    <div className="flex flex-col w-full h-full flex-1 bg-[#050505] text-white overflow-hidden relative">
      {/* Streamlined Workflow Designer Header Toolbar */}
      <div
        data-testid="workflow-toolbar"
        className="flex items-center justify-between px-3 py-2 border-b border-zinc-800/80 bg-[#080808] shrink-0 gap-3 z-30"
      >
        <div className="flex items-center gap-2">
          <span className="text-[11px] font-mono uppercase tracking-[0.2em] text-copernicus-phosphor font-bold">
            Workflow
          </span>
          <select
            data-testid="workflow-template-select"
            value={activeWorkflowTemplate ?? ''}
            onChange={(e) => e.target.value && loadTemplate(e.target.value)}
            className="text-[11px] font-mono bg-zinc-900 border border-zinc-800 rounded px-2 py-1 text-zinc-200 focus:outline-none focus:border-copernicus-phosphor/60"
          >
            <option value="">Select pipeline…</option>
            {templates.map(t => (
              <option key={t.id} value={t.id}>{t.name}</option>
            ))}
          </select>
          <div className="flex items-center rounded border border-zinc-800 bg-zinc-950 p-0.5 text-[11px] font-mono">
            <button
              data-testid="workflow-mode-pipeline"
              onClick={() => setDesignerMode('pipeline')}
              className={`px-2 py-0.5 rounded transition-colors ${designerMode === 'pipeline' ? 'bg-copernicus-phosphor text-[#050505] font-bold' : 'text-zinc-400 hover:text-zinc-200'}`}
            >
              Pipeline
            </button>
            <button
              data-testid="workflow-mode-graph"
              onClick={() => setDesignerMode('graph')}
              className={`px-2 py-0.5 rounded transition-colors ${designerMode === 'graph' ? 'bg-copernicus-phosphor text-[#050505] font-bold' : 'text-zinc-400 hover:text-zinc-200'}`}
            >
              Graph
            </button>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            data-testid="workflow-run-btn"
            onClick={runWorkflow}
            disabled={isRunning || nodes.length === 0}
            className={`px-3 py-1 rounded text-[11px] font-mono font-bold uppercase tracking-wider border transition-all ${
              isRunning || nodes.length === 0
                ? 'opacity-40 cursor-not-allowed border-zinc-800 text-zinc-500'
                : 'bg-copernicus-phosphor/15 border-copernicus-phosphor/60 text-copernicus-phosphor hover:bg-copernicus-phosphor hover:text-[#050505]'
            }`}
          >
            {isRunning ? '● Running…' : '▶ Run Pipeline'}
          </button>
          <button
            onClick={async () => {
              await invoke('workflow:reset');
              setIsRunning(false);
              setNodes(prev => prev.map(n => ({ ...n, status: 'idle', error: undefined })));
            }}
            className="px-2.5 py-1 rounded text-[11px] font-mono text-zinc-400 border border-zinc-800 hover:text-zinc-200 hover:border-zinc-700"
          >
            Reset
          </button>
          <button
            onClick={() => setShowQueue(!showQueue)}
            className={`px-2.5 py-1 rounded text-[11px] font-mono border transition-colors ${
              showQueue ? 'bg-copernicus-phosphor text-[#050505] border-copernicus-phosphor font-bold' : 'text-zinc-400 border-zinc-800 hover:text-zinc-200'
            }`}
          >
            Queue
          </button>
        </div>
      </div>
      {detachedHead && (
        <div className="bg-yellow-900/40 border-b border-yellow-600/40 text-yellow-300 text-[11px] font-mono px-3 py-1.5 flex-shrink-0 z-50 flex items-center gap-2">
          <span>⚠ Detached HEAD — create a branch before committing: git checkout -b my-branch</span>
          <button onClick={() => setDetachedHead(false)} className="ml-auto text-yellow-400 hover:text-white leading-none">×</button>
        </div>
      )}
      {rewindError && (
        <div className="bg-red-900/40 border-b border-red-600/40 text-red-400 text-[11px] font-mono px-3 py-1.5 flex-shrink-0 z-50 flex items-center gap-2">
          <span>{rewindError}</span>
          <button onClick={() => setRewindError(null)} className="ml-auto text-red-400 hover:text-white leading-none">×</button>
        </div>
      )}
      {/* AC1: Modal Centering using 'absolute inset-0 flex items-center justify-center' */}
      {nodes.length === 0 && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/60 z-[100]">
          <div className="bg-zinc-800 border border-copernicus-steel rounded p-6 w-96 shadow-2xl">
            <div className="flex flex-col gap-2">
              {templates.map(t => (
                <button
                  key={t.id}
                  onClick={async () => {
                    const tplResult = await invoke<any>('workflow:get-template', t.id);
                    const tpl = tplResult.data || tplResult;
                    if (tpl.graph) {
                      setNodes(tpl.graph.nodes);
                      setEdges(tpl.graph.edges);
                      setActiveWorkflowTemplate(t.id);
                      if (activeStoryId) {
                        setNodes(prev => prev.map(n =>
                          n.type === 'trigger'
                            ? { ...n, data: { ...n.data, storyId: activeStoryId } }
                            : n
                        ));
                      }
                    }
                  }}
                  className="text-left p-3 rounded bg-zinc-800 border border-transparent hover:border-copernicus-phosphor/50 hover:bg-zinc-700 transition-all group"
                >
                  <p className="text-xs font-bold text-zinc-200 group-hover:text-copernicus-phosphor transition-colors">{t.name}</p>
                  <p className="text-[11px] text-zinc-500 mt-0.5">{t.description}</p>
                </button>
              ))}
              <button
                onClick={() => {
                  setNodes([{ id: 'start', type: 'trigger', label: 'Start', x: 50, y: 150, data: { variant: 'manual' } }]);
                  setEdges([]);
                }}
                className="text-center p-3 mt-2 rounded border border-dashed border-zinc-700 text-zinc-600 hover:text-copernicus-phosphor hover:border-copernicus-phosphor transition-all text-xs font-mono uppercase tracking-widest"
              >
                + Empty Canvas
              </button>
            </div>
          </div>
        </div>
      )}

      {/* AC2: Canvas SVG and parent div are 'w-full h-full' */}
      <div className="flex flex-row flex-1 overflow-hidden w-full relative">
        {/* Palette */}
        <div className="w-40 bg-[#080808] border-r border-copernicus-steel
                        flex flex-col overflow-y-auto shrink-0 p-2 gap-3 z-20">
          <NodePaletteSection title="TRIGGERS"  nodes={PALETTE_TRIGGERS}  onDragStart={handlePaletteDragStart} />
          <NodePaletteSection title="AGENT"     nodes={PALETTE_AGENTS}    onDragStart={handlePaletteDragStart} />
          <NodePaletteSection title="TOOLS"     nodes={PALETTE_TOOLS}     onDragStart={handlePaletteDragStart} />
          <NodePaletteSection title="DECISIONS" nodes={PALETTE_DECISIONS} onDragStart={handlePaletteDragStart} />
          <NodePaletteSection title="FLOW"      nodes={PALETTE_FLOW}      onDragStart={handlePaletteDragStart} />
          <NodePaletteSection title="QUALITY"   nodes={PALETTE_QUALITY}   onDragStart={handlePaletteDragStart} />
          {/* New Orchestrator Tile Sections */}
          {Object.entries(orchestratorTileCategories).map(([title, tiles]) => (
            tiles.length > 0 && ( // Only render if there are tiles in the category
              <NodePaletteSection
                key={title}
                title={title}
                orchestratorTiles={tiles}
              />
            )
          ))}
          {extensionWorkflowNodes.length > 0 && (
            <NodePaletteSection title="EXTENSIONS" nodes={extensionWorkflowNodes.map(n => ({
              type: 'extension' as const,
              label: n.label,
              defaultData: { extensionType: n.type, ...n.defaultData } as unknown as WorkflowNodeData,
              color: '#8B5CF6' // A distinct color for extension nodes
            }))} onDragStart={handlePaletteDragStart} />
          )}
          
          <div className="mt-auto pt-4 border-t border-zinc-800">
            <button 
              onClick={() => setShowQueue(!showQueue)}
              className={`w-full py-2 text-[11px] font-mono uppercase tracking-widest rounded border transition-all ${
                showQueue 
                  ? 'bg-copernicus-phosphor text-[#050505] border-copernicus-phosphor' 
                  : 'bg-zinc-900 text-zinc-500 border-zinc-800 hover:border-zinc-700'
              }`}
            >
              Dispatch Queue
            </button>
          </div>
        </div>

        {/* Pipeline Lane (default) or Graph SVG Canvas */}
        <div className="flex-1 relative bg-black w-full h-full overflow-auto">
          {designerMode === 'pipeline' && nodes.length > 0 ? (
            <div data-testid="workflow-pipeline-lane" className="p-6 flex flex-col gap-4 max-w-5xl mx-auto">
              <div className="text-[11px] font-mono uppercase tracking-[0.2em] text-zinc-500">
                Click any stage to configure provider, model, or prompt in the inspector
              </div>
              <div className="flex flex-wrap items-center gap-3">
                {nodes.map((node, idx) => {
                  const isSelected = node.id === selectedNodeId;
                  const agentData = node.type === 'agent' ? (node.data as any) : null;
                  const statusColor = getStatusColor(node.status);
                  return (
                    <React.Fragment key={node.id}>
                      <button
                        type="button"
                        onClick={() => setSelectedNodeId(node.id)}
                        className={`text-left w-56 p-3.5 rounded-md border bg-[#0A0A0A] transition-all ${
                          isSelected
                            ? 'border-copernicus-phosphor shadow-[0_0_20px_rgba(74,222,128,0.18)]'
                            : 'border-zinc-800 hover:border-zinc-600'
                        }`}
                      >
                        <div className="flex items-center justify-between mb-1.5">
                          <span
                            className="text-[10px] font-mono uppercase tracking-widest font-bold"
                            style={{ color: getNodeColor(node.type) }}
                          >
                            {node.type}
                          </span>
                          <span
                            className="inline-block w-2 h-2 rounded-full border border-zinc-700"
                            style={{ backgroundColor: statusColor !== 'transparent' ? statusColor : '#27272a' }}
                            title={node.status || 'idle'}
                          />
                        </div>
                        <div className="text-xs font-mono font-bold text-zinc-100 truncate">{node.label}</div>
                        {agentData && (
                          <div className="mt-2 text-[10px] font-mono text-copernicus-phosphor/80 bg-copernicus-phosphor/10 border border-copernicus-phosphor/20 rounded px-1.5 py-0.5 truncate">
                            {agentData.provider} · {agentData.modelId}
                          </div>
                        )}
                        {node.status === 'error' && (
                          <div className="mt-1.5 text-[10px] font-mono text-red-400 truncate">
                            {(node as any).error || 'Failed'}
                          </div>
                        )}
                      </button>
                      {idx < nodes.length - 1 && (
                        <span className="text-zinc-600 font-mono text-sm select-none">→</span>
                      )}
                    </React.Fragment>
                  );
                })}
              </div>
            </div>
          ) : (
          <svg
            ref={svgRef}
            tabIndex={0}
            className="w-full h-full cursor-crosshair outline-none"
            onMouseMove={handleMouseMove}
            onMouseUp={handleMouseUp}
            onClick={() => {
              // AC3: Only clear selection if no node click was handled
              if (!wasNodeClickHandled.current) {
                setSelectedNodeId(null);
              }
              wasNodeClickHandled.current = false;
            }}
            onDragOver={(e) => e.preventDefault()}
            onDrop={handleCanvasDrop}
          >
            <defs>
              <marker id="arrowhead" markerWidth="10" markerHeight="7" refX="28" refY="3.5" orient="auto">
                <polygon points="0 0, 10 3.5, 0 7" fill="#3F3F46" />
              </marker>
            </defs>

            {/* Grid */}
            <pattern id="grid" width={GRID_SIZE} height={GRID_SIZE} patternUnits="userSpaceOnUse">
              <path d={`M ${GRID_SIZE} 0 L 0 0 0 ${GRID_SIZE}`} fill="none" stroke="#111" strokeWidth="0.5" />
            </pattern>
            <rect width="100%" height="100%" fill="url(#grid)" />

            {/* Edges */}
            {edges.map(edge => {
              const source = nodes.find(n => n.id === edge.source);
              const target = nodes.find(n => n.id === edge.target);
              if (!source || !target) return null;

              return (
                <g key={edge.id}>
                    <line
                    x1={source.x + 60} y1={source.y + 20}
                    x2={target.x + 60} y2={target.y + 20}
                    stroke="#3F3F46"
                    strokeWidth="2"
                    markerEnd="url(#arrowhead)"
                    />
                    {edge.label && (
                        <text
                            x={(source.x + target.x + 120) / 2}
                            y={(source.y + target.y + 40) / 2 - 5}
                            fill="#52525b"
                            fontSize="10"
                            textAnchor="middle"
                            fontFamily="monospace"
                        >
                            {edge.label}
                        </text>
                    )}
                </g>
              );
            })}

            {/* Connection Line */}
            {connectingNodeId && mousePos && (
                <line
                    x1={nodes.find(n => n.id === connectingNodeId)!.x + 60}
                    y1={nodes.find(n => n.id === connectingNodeId)!.y + 20}
                    x2={mousePos.x}
                    y2={mousePos.y}
                    stroke="#3F3F46"
                    strokeWidth="1"
                    strokeDasharray="5,5"
                />
            )}

            {/* Nodes */}
            {nodes.map(node => {
              const isError = node.status === 'error' || node.status === 'failed';
              const errorMsg = (node as WFNode & { error?: string }).error || context[node.id];

              return (
                <g
                  key={node.id}
                  transform={`translate(${node.x}, ${node.y})`}
                  onMouseDown={(e) => handleMouseDown(e, node.id)}
                  onMouseUp={(e) => handleNodeMouseUp(e, node.id)}
                  className="cursor-pointer select-none group"
                >
                  {node.status === 'completed' && snapshots.has(node.id) && (
                    <foreignObject x="102" y="2" width="16" height="16" className="opacity-0 group-hover:opacity-100 transition-opacity">
                      <button
                        onClick={async (e) => {
                          e.stopPropagation();
                          if (window.confirm(`Rewind to after node ${node.id}? This resets all subsequent nodes.`)) {
                            try {
                              setRewindError(null);
                              await invoke('workflow:rewind', snapshots.get(node.id));
                            } catch (err: any) {
                              setRewindError(err?.message ?? 'Rewind failed');
                            }
                          }
                        }}
                        className="w-4 h-4 bg-zinc-800 hover:bg-zinc-700 text-zinc-400 hover:text-white rounded flex items-center justify-center text-[11px]"
                      >
                        ⟳
                      </button>
                    </foreignObject>
                  )}
                  {isError && (
                    <title>{errorMsg ?? 'Execution failed'}</title>
                  )}
                  {/* Selected State */}
                  {node.id === selectedNodeId && (
                    <rect
                      x="-6" y="-6" width="132" height="52"
                      rx="6" ry="6"
                      fill="none"
                      stroke="white"
                      strokeWidth={1}
                      strokeDasharray="4,3"
                      opacity={0.4}
                    />
                  )}

                  {/* Status Halo */}
                  {node.status && node.status !== 'idle' && (
                      <rect
                          x="-4" y="-4" width="128" height="48"
                          rx="6" ry="6"
                          fill="none"
                          stroke={getStatusColor(node.status)}
                          strokeWidth={2}
                          className={node.status === 'running' ? "animate-pulse" : ""}
                      />
                  )}

                  {/* Node Body */}
                  <rect
                    width="120" height="40"
                    rx="4" ry="4"
                    fill="#0A0A0A"
                    stroke={isError ? '#EF4444' : getNodeColor(node.type)}
                    strokeWidth={node.type === 'agent' ? 2 : 1}
                  />

                  {/* Verification specific visual indicators */}
                  {node.type === 'verification' && node.status === 'paused' && errorMsg && (
                    <>
                      <circle cx="110" cy="10" r="4" fill="#EF4444" />
                      <title>{errorMsg}</title>
                    </>
                  )}

                  {/* Label */}
                  <text
                    x="60" y={isError ? 20 : 24}
                    textAnchor="middle"
                    fill="#d4d4d8"
                    fontSize="11"
                    fontFamily="monospace"
                    fontWeight="bold"
                  >
                    {node.label}
                  </text>

                  {/* Error Label */}
                  {isError && errorMsg && (
                    <text
                      x="60" y="32"
                      textAnchor="middle"
                      fill="#F87171"
                      fontSize="7"
                      fontFamily="monospace"
                    >
                      ⚠ {errorMsg.slice(0, 20)}...
                    </text>
                  )}

                  {/* Type Indicator */}
                  <text
                      x="60" y="-8"
                      textAnchor="middle"
                      fill="#52525b"
                      fontSize="8"
                      fontFamily="monospace"
                      className="uppercase font-bold tracking-widest"
                  >
                      {node.type}
                  </text>
                </g>
              );
            })}
          </svg>
          )}
        </div>

        {/* Inspector */}
        {activeView !== 'orchestrator' && selectedNodeId && (() => {
          const node = nodes.find(n => n.id === selectedNodeId);
          if (!node) return null;
          return (
            <NodeInspector
              node={node}
              authStatus={authStatus}
              availableModels={availableModels}
              onChange={(updated) =>
                setNodes(prev => prev.map(n => n.id === updated.id ? updated : n))
              }
              onClose={() => setSelectedNodeId(null)}
              onDelete={() => {
                setNodes(prev => prev.filter(n => n.id !== selectedNodeId));
                setEdges(prev => prev.filter(e =>
                  e.source !== selectedNodeId && e.target !== selectedNodeId
                ));
                setSelectedNodeId(null);
              }}
              invoke={invoke}
            />
          );
        })()}

        {showQueue && <DispatchQueue />}
      </div>

      <div className="absolute bottom-4 left-44 text-[11px] text-zinc-600 font-mono uppercase tracking-widest">
        Shift+Drag to connect • Drag to move
      </div>

      {tourStep > 0 && tourStep < 6 && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/60 z-50">
          <div className="bg-[#0A0A0A] border-2 border-copernicus-phosphor rounded-lg p-6 w-[400px] shadow-[0_0_40px_rgba(74,222,128,0.1)] transition-all duration-300 transform scale-100">
             {/* Animated Preview Placeholder */}
             <div className="w-full h-40 bg-black rounded border border-copernicus-steel/50 mb-6 overflow-hidden relative">
                <div className="absolute inset-0 bg-gradient-to-br from-copernicus-phosphor/10 to-transparent animate-pulse" />
                
                {tourStep === 1 && (
                  <div className="p-4 flex flex-col gap-3">
                     <div className="h-2 w-1/3 bg-zinc-800 rounded animate-pulse" />
                     <div className="grid grid-cols-3 gap-2">
                       <div className="h-16 bg-zinc-900 border border-copernicus-steel/20 rounded animate-pulse" />
                       <div className="h-16 bg-zinc-900 border border-copernicus-steel/20 rounded animate-pulse delay-75" />
                       <div className="h-16 bg-zinc-900 border border-copernicus-steel/20 rounded animate-pulse delay-150" />
                     </div>
                  </div>
                )}
                {tourStep === 2 && (
                   <div className="p-4 font-mono text-[11px] text-zinc-600">
                      <div className="flex gap-2 mb-1 opacity-50"><span className="text-zinc-800">1 |</span> <span className="text-blue-400">import</span> React <span className="text-blue-400">from</span> <span className="text-green-400">&apos;react&apos;</span></div>
                      <div className="flex gap-2 mb-1 animate-pulse"><span className="text-zinc-800">2 |</span> <span className="text-purple-400">export default function</span> <span className="text-yellow-400">App</span>() {'{'}</div>
                      <div className="flex gap-2 mb-1 animate-pulse delay-75"><span className="text-zinc-800">3 |</span>   <span className="text-blue-400">return</span> &lt;<span className="text-red-400">div</span>&gt;Hello World&lt;/<span className="text-red-400">div</span>&gt;</div>
                      <div className="flex gap-2 mb-1 animate-pulse delay-150"><span className="text-zinc-800">4 |</span> {'}'}</div>
                   </div>
                )}
                {tourStep === 3 && (
                   <div className="p-4 flex items-center justify-center h-full">
                      <div className="w-24 h-24 border-2 border-dashed border-copernicus-phosphor/40 rounded-full animate-[spin_10s_linear_infinite] flex items-center justify-center">
                         <div className="w-16 h-16 bg-copernicus-phosphor/20 rounded-lg animate-pulse" />
                      </div>
                   </div>
                )}
                {tourStep === 4 && (
                   <div className="p-4 flex flex-col gap-4">
                      <div className="flex items-center gap-4">
                        <div className="w-8 h-8 rounded bg-zinc-800 animate-pulse" />
                        <div className="h-0.5 w-16 bg-zinc-800 animate-pulse" />
                        <div className="w-8 h-8 rounded bg-zinc-800 animate-pulse delay-150" />
                      </div>
                      <div className="flex items-center gap-4 ml-12">
                        <div className="h-0.5 w-8 bg-zinc-800 animate-pulse delay-75" />
                        <div className="w-8 h-8 rounded bg-zinc-800 animate-pulse delay-200" />
                      </div>
                   </div>
                )}
                {tourStep === 5 && (
                   <div className="p-4 grid grid-cols-2 gap-2">
                      <div className="h-10 bg-zinc-900 border border-zinc-800 rounded animate-pulse" />
                      <div className="h-10 bg-zinc-900 border border-zinc-800 rounded animate-pulse delay-75" />
                      <div className="h-10 bg-zinc-900 border border-zinc-800 rounded animate-pulse delay-150" />
                      <div className="h-10 bg-zinc-900 border border-zinc-800 rounded animate-pulse delay-200" />
                   </div>
                )}
             </div>

             <div className="flex justify-between items-end">
                <div className="space-y-1">
                   <div className="text-[11px] text-zinc-600 font-mono uppercase tracking-[0.2em] font-bold">AREA {tourStep} OF 5</div>
                   <div className="text-lg font-bold text-copernicus-phosphor uppercase tracking-widest drop-shadow-[0_0_10px_rgba(74,222,128,0.3)]">
                      {tourStep === 1 && "PLANNER"}
                      {tourStep === 2 && "EDITOR"}
                      {tourStep === 3 && "DESIGNER"}
                      {tourStep === 4 && "ORCHESTRATOR"}
                      {tourStep === 5 && "COMMAND"}
                   </div>
                </div>
                <div className="flex gap-4 items-center h-10">
                   <button
                     onClick={() => {
                        setHasCompletedTour()
                        setTourHighlight(null)
                     }}
                     className="text-[11px] text-zinc-500 hover:text-zinc-300 uppercase underline decoration-zinc-700 underline-offset-4 font-bold"
                   >
                     Skip
                   </button>
                   <button
                     onClick={() => {
                       const nextStep = tourStep + 1
                       setTourStep(nextStep)
                       if (nextStep === 2) setTourHighlight('editor')
                       else if (nextStep === 3) setTourHighlight('designer')
                       else if (nextStep === 4) setTourHighlight('orchestrator')
                       else if (nextStep === 5) setTourHighlight('reporter')
                       else if (nextStep === 6) setTourHighlight(null)
                     }}
                     className="px-6 py-2 bg-copernicus-phosphor text-[#050505] text-[11px] font-bold uppercase tracking-wider rounded-sm hover:bg-copernicus-phosphor/90 transition-all hover:scale-105 active:scale-95 shadow-[0_4px_10px_rgba(74,222,128,0.2)]"
                   >
                     Next →
                   </button>
                </div>
             </div>
          </div>
        </div>
      )}
    </div>
  );
}
