import { config } from '../config'
import { WorkflowState, VALID_TRANSITIONS } from './states';
import { WorkflowGraph, WFNode, NodeStatus, WorkflowExecutionEvent, WorkflowStepStartEvent, WorkflowStepEndEvent } from './types';
import type { AuthManager } from '../auth-manager';
import type { ModelRegistry } from '../models/model-registry';
import type { PTYManager } from '../pty-manager';
import type { StateLedger } from '../db/state-ledger';
import type { FSManager } from '../fs-manager';
import type { TriggerNodeData } from './types';
import type { BrowserWindow } from 'electron';
import type { JulesManager } from '../jules/jules-manager';
import type { GithubManager } from '../github-manager';
import type { StoriesManager } from '../stories';
import { ExtensionRegistry } from '../extensions/ExtensionRegistry'; // Import as a concrete class
import log from '../utils/logger';
import path from 'path';
import crypto from 'crypto';
import { SnapshotManager } from './snapshot-manager';
import { browserSession } from '../browser-session';
import { memoryService } from '../memory/memoryService';
import { RECALL_MEMORY_TOOL, ToolExecutor } from '../llm/tools';

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

export type StateCallback = (event: WorkflowExecutionEvent) => void;

export interface EngineServices {
  authManager: AuthManager;
  modelRegistry: ModelRegistry;
  ptyManager: PTYManager;
  stateLedger: StateLedger;
  fsManager: FSManager;
  win: BrowserWindow;
  julesManager: JulesManager;
  githubManager: GithubManager;
  storiesManager: StoriesManager;
  lspManager: import('../lsp/lsp-manager').LspManager;
  worktreeManager?: import('../worktree/WorktreeManager').WorktreeManager;
  snapshotManager: SnapshotManager;
  extensionRegistry: ExtensionRegistry;
  memoryService?: import('../memory/memoryService').MemoryService;
}

export class WorkflowEngine {
  private currentState: WorkflowState = 'IDLE';
  private nodeStatuses: Map<string, { status: NodeStatus; error?: string }> = new Map();
  private context: Map<string, string> = new Map();
  private currentTurn: number = 0;
  private services: EngineServices | null = null;

  constructor(private snapshotManager?: SnapshotManager) {
    log.info('[SYSTEM] WorkflowEngine Initialized in IDLE state.');
  }

  public setServices(services: EngineServices): void {
    this.services = services;
  }

  public setSnapshotManager(manager: SnapshotManager): void {
    this.snapshotManager = manager;
  }

  public getState(): WorkflowState {
    return this.currentState;
  }

  public getNodeStatuses(): Record<string, NodeStatus> {
    const statuses: Record<string, NodeStatus> = {};
    for (const [id, info] of this.nodeStatuses) {
      statuses[id] = info.status;
    }
    return statuses;
  }

  public getNodeStatusDetails(): Record<string, { status: NodeStatus; error?: string }> {
    return Object.fromEntries(this.nodeStatuses);
  }

  public getContext(): Record<string, string> {
    return Object.fromEntries(this.context);
  }

  public updateContext(obj: Record<string, string>): void {
    for (const [k, v] of Object.entries(obj)) {
      this.context.set(k, String(v));
    }
  }

  public reset(): void {
    log.info('[WorkflowEngine] Administrative reset to IDLE.');
    this.currentState = 'IDLE';
    this.nodeStatuses.clear();
    this.context.clear();
    this.currentTurn = 0;
  }

  public transition(newState: WorkflowState): boolean {
    const isValid = VALID_TRANSITIONS.some(
      t => t.from === this.currentState && t.to === newState
    );

    if (isValid) {
      log.info(`[WorkflowEngine] Transition: ${this.currentState} -> ${newState}`);
      this.currentState = newState;
      if (this.services?.win) {
        this.services.win.webContents.send('workflow:status-update', {
          status: newState,
          isGlobalState: true,
          timestamp: Date.now()
        });
      }
      return true;
    }

    log.warn(`[SECURITY] Invalid workflow transition attempted: ${this.currentState} -> ${newState}`);
    return false;
  }

  public async runGraph(graph: WorkflowGraph, callback?: StateCallback): Promise<void> {
    if (!this.transition('RUNNING')) {
      throw new Error('WorkflowEngine could not transition to RUNNING state.');
    }

    this.nodeStatuses.clear();

    // Inject LSP state into context bag for agent awareness
    try {
      const allDiags = [...(this.services?.lspManager as any)?.diagnosticsCache?.values() ?? []]
      const errors = allDiags.flat().filter((d: any) => d.severity === 1) // LSP: 1=error
      const errorCount = errors.length
      if (errorCount > 0) {
        this.context.set('__lspErrors', JSON.stringify({ errorCount, summary: `${errorCount} TypeScript error(s) in workspace` }))
      }
    } catch { /* lspManager not yet available — safe to ignore */ }

    this.context.set('__workflowId', graph.id);
    this.context.set('__workflowRunId', `wfrun_${Date.now()}`);
    this.currentTurn = 0;
    this.snapshotManager?.beginRun()
    graph.nodes.forEach(n => this.nodeStatuses.set(n.id, { status: 'idle' }));

    const triggerNode = graph.nodes.find(n => n.type === 'trigger');
    if (triggerNode?.data) {
      const td = triggerNode.data as TriggerNodeData;
      if (td.storyId) this.context.set('__storyId', String(td.storyId));
    }

    // Hydrate story markdown and per-card provider/model routing into workflow context
    const activeStoryId = this.context.get('storyId') || this.context.get('__storyId');
    if (activeStoryId && this.services?.storiesManager) {
      this.context.set('__storyId', activeStoryId);
      this.context.set('storyId', activeStoryId);
      try {
        const storyContent = this.services.storiesManager.getStoryContent(activeStoryId);
        if (storyContent) {
          this.context.set('__storyContent', storyContent);
        }
        const storyRecord = this.services.stateLedger.getStoryById(activeStoryId);
        if (storyRecord?.title && !this.context.get('storyTitle')) {
          this.context.set('storyTitle', storyRecord.title);
        }
        const assigned = storyRecord?.assigned_to?.trim();
        if (assigned && assigned !== '(unassigned)' && assigned !== 'human' && assigned.includes(':')) {
          const colonIdx = assigned.indexOf(':');
          const cardProvider = assigned.slice(0, colonIdx).trim();
          const cardModel = assigned.slice(colonIdx + 1).trim();
          if (cardProvider && cardModel) {
            this.context.set('__cardProvider', cardProvider);
            this.context.set('__cardModel', cardModel);
          }
        }
      } catch (e) {
        log.warn(`[WorkflowEngine] Could not hydrate story ${activeStoryId}:`, e);
      }
    }

    try {
      const sortedNodes = this.topologicalSort(graph);
      const skipped = new Set<string>();

      log.info('[WorkflowEngine] Execution Order:', sortedNodes.map(n => n.id).join(' -> '));

      for (const node of sortedNodes) {
        if (skipped.has(node.id)) {
          this.updateNodeStatus(node.id, 'skipped', undefined, callback);
          if (this.services?.win) {
            this.services.win.webContents.send('workflow:step-end', {
              workflowId: graph.id,
              nodeId: node.id,
              status: 'skipped',
              durationMs: 0,
              timestamp: Date.now(),
              promptId: crypto.randomUUID()
            } as WorkflowStepEndEvent);
          }
          continue;
        }

        const feedsExitCodeGate = graph.edges.some((e) => {
          if (e.source !== node.id) return false;
          const target = graph.nodes.find((n) => n.id === e.target);
          return target?.type === 'decision' && (target.data as any)?.variant === 'exit-code-gate';
        });

        try {
          await this.executeNode(node, callback);
        } catch (nodeErr: unknown) {
          if (feedsExitCodeGate) {
            const msg = nodeErr instanceof Error ? nodeErr.message : String(nodeErr);
            this.context.set('__lastOutput', msg);
            if (!this.context.get('__lastExitCode') || this.context.get('__lastExitCode') === '0') {
              this.context.set('__lastExitCode', '1');
            }
            log.warn(`[WorkflowEngine] Node ${node.id} exited non-zero; routing to exit-code-gate decision node.`);
          } else {
            throw nodeErr;
          }
        }

        if (node.type === 'decision') {
          const branch = this.context.get(node.id) ?? 'Yes';
          graph.edges
            .filter(e => e.source === node.id && e.label && e.label !== branch)
            .forEach(e => this.markSubtreeSkipped(e.target, graph, skipped));
        }
      }

      this.transition('COMPLETE');
    } catch (error: unknown) {
      log.error('[WorkflowEngine] Execution Failed:', error);
      if (this.currentState !== 'PAUSED') {
        this.transition('FAILED');
      }
      throw error;
    } finally {
      this.snapshotManager?.endRun()
      if (browserSession.browser) {
        await browserSession.browser.close().catch(() => {})
        browserSession.browser = null
        browserSession.page = null
      }
    }
  }

  private markSubtreeSkipped(
    nodeId: string,
    graph: WorkflowGraph,
    skipped: Set<string>
  ): void {
    if (skipped.has(nodeId)) return;
    skipped.add(nodeId);
    graph.edges
      .filter(e => e.source === nodeId)
      .forEach(e => this.markSubtreeSkipped(e.target, graph, skipped));
  }

  private topologicalSort(graph: WorkflowGraph): WFNode[] {
    const { nodes, edges } = graph;
    const inDegree: Map<string, number> = new Map();
    const adj: Map<string, string[]> = new Map();

    nodes.forEach(node => {
      inDegree.set(node.id, 0);
      adj.set(node.id, []);
    });

    edges.forEach(edge => {
      if (adj.has(edge.source) && inDegree.has(edge.target)) {
        adj.get(edge.source)!.push(edge.target);
        inDegree.set(edge.target, (inDegree.get(edge.target) || 0) + 1);
      }
    });

    const queue: string[] = [];
    inDegree.forEach((degree, id) => {
      if (degree === 0) {
        queue.push(id);
      }
    });

    const sorted: WFNode[] = [];
    while (queue.length > 0) {
      const u = queue.shift()!;
      const node = nodes.find(n => n.id === u);
      if (node) sorted.push(node);

      const neighbors = adj.get(u) || [];
      for (const v of neighbors) {
        inDegree.set(v, (inDegree.get(v)!) - 1);
        if (inDegree.get(v) === 0) {
          queue.push(v);
        }
      }
    }

    if (sorted.length !== nodes.length) {
      throw new Error('Workflow contains a cycle or invalid nodes.');
    }

    return sorted;
  }

  public async executeNode(node: WFNode, callback?: StateCallback): Promise<void> {
    this.currentTurn++;
    const workflowId = this.context.get('__workflowId') ?? 'unknown';
    const startTime = Date.now();
    const promptId = crypto.randomUUID();

    // Store promptId in context so it can be passed to agents as an env var/metadata
    // This allows OTel telemetry (e.g. from Claude Code) to correlate with this step
    this.context.set('__promptId', promptId);

    if (this.services?.win) {
      this.services.win.webContents.send('workflow:step-start', {
        workflowId,
        nodeId: node.id,
        nodeType: node.type,
        turn: this.currentTurn,
        timestamp: startTime,
        promptId
      } as WorkflowStepStartEvent);
    }

    this.updateNodeStatus(node.id, 'running', undefined, callback);

    const projectId = this.services?.stateLedger.getActiveProject()?.id ?? 'default';

    this.services?.memoryService?.addMemory({
      projectId,
      bankId: `workflow:node:${node.id}`,
      eventType: 'session_start',
      content: `Node ${node.label} started (workflow: ${workflowId})`,
      importance: 3,
      meta: JSON.stringify({
        model: (node.data as any).modelId,
        workflow_id: workflowId,
        node_type: node.type
      })
    });

    try {
      let output = '';

      switch (node.type) {
        case 'trigger':
          const triggerNodeData = node.data as TriggerNodeData;
          if (triggerNodeData?.variant === 'story-activated' && triggerNodeData.storyId) {
            this.context.set('__storyId', triggerNodeData.storyId);
          }
          output = `trigger:${triggerNodeData?.variant ?? 'manual'}`;
          break;
        case 'agent':
          output = await this.dispatchAgent(node);
          break;
        case 'tool':
          output = await this.dispatchTool(node);
          break;
        case 'decision':
          output = await this.dispatchDecision(node);
          break;
        case 'flow':
          output = await this.dispatchFlow(node);
          break;
        case 'verification':
          output = await this.dispatchVerification(node);
          break;
        case 'extension':
          output = await this.dispatchExtension(node);
          break;
        default:
          output = `unknown:${node.type}`;
      }

      this.context.set(node.id, output);
      if (node.type !== 'decision') this.context.set('__lastOutput', output);
      this.updateNodeStatus(node.id, 'completed', undefined, callback);

      const endTime = Date.now();
      const durationMs = endTime - startTime;

      this.services?.memoryService?.addMemory({
        projectId,
        bankId: `workflow:node:${node.id}`,
        eventType: 'session_end',
        content: `Node ${node.label} completed in ${durationMs}ms`,
        importance: 3,
        meta: JSON.stringify({ status: 'completed', duration_ms: durationMs, workflow_id: workflowId })
      });

      if (this.services?.win) {
        this.services.win.webContents.send('workflow:step-end', {
          workflowId,
          nodeId: node.id,
          status: 'completed',
          durationMs,
          timestamp: endTime,
          promptId
        } as WorkflowStepEndEvent);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      this.context.set(node.id, `ERROR:${msg}`);
      this.updateNodeStatus(node.id, 'error', msg, callback);

      const endTime = Date.now();
      const durationMs = endTime - startTime;

      this.services?.memoryService?.addMemory({
        projectId,
        bankId: `workflow:node:${node.id}`,
        eventType: 'session_end',
        content: `Node ${node.label} failed in ${durationMs}ms`,
        importance: 7,
        meta: JSON.stringify({ status: 'failed', duration_ms: durationMs, workflow_id: workflowId })
      });

      if (this.services?.win) {
        this.services.win.webContents.send('workflow:step-end', {
          workflowId,
          nodeId: node.id,
          status: 'error',
          durationMs,
          timestamp: endTime,
          promptId
        } as WorkflowStepEndEvent);
      }

      throw err;
    }
  }

  /**
   * Build the tool list an agent node is allowed to see.
   * Scoped by the node's toolPolicy so a read-only researcher is never even
   * offered write_file/run_command — least privilege at the model boundary.
   */
  private buildWorkspaceTools(policy: NonNullable<import('./types').AgentNodeData['toolPolicy']> = 'all'): any[] {
    const allTools = [
      {
        type: 'function',
        function: {
          name: 'list_files',
          description: 'List files and directories inside the active project workspace.',
          parameters: {
            type: 'object',
            properties: {
              dir: { type: 'string', description: 'Relative directory path inside workspace (default ".")' },
            },
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'read_file',
          description: 'Read a text file from the active project workspace.',
          parameters: {
            type: 'object',
            required: ['file_path'],
            properties: {
              file_path: { type: 'string', description: 'Relative path inside workspace (e.g. "package.json")' },
            },
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'write_file',
          description: 'Create or overwrite a file in the active project workspace (automatically creates parent directories).',
          parameters: {
            type: 'object',
            required: ['file_path', 'content'],
            properties: {
              file_path: { type: 'string', description: 'Relative path inside workspace (e.g. "src/game/types.ts")' },
              content: { type: 'string', description: 'Complete file content to write' },
            },
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'patch_file',
          description: 'Surgically replace an exact substring in an existing workspace file without rewriting the entire file.',
          parameters: {
            type: 'object',
            required: ['file_path', 'target', 'replacement'],
            properties: {
              file_path: { type: 'string', description: 'Relative path inside workspace' },
              target: { type: 'string', description: 'Exact existing text to find and replace' },
              replacement: { type: 'string', description: 'Replacement text' },
            },
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'run_command',
          description: 'Run a build, typecheck, or test shell command inside the active project workspace.',
          parameters: {
            type: 'object',
            required: ['command'],
            properties: {
              command: { type: 'string', description: 'Shell command (e.g. "npx tsc --noEmit" or "npm run build")' },
            },
          },
        },
      },
      {
        type: 'function',
        function: {
          name: RECALL_MEMORY_TOOL.name,
          description: RECALL_MEMORY_TOOL.description,
          parameters: RECALL_MEMORY_TOOL.input_schema || RECALL_MEMORY_TOOL.parameters,
        },
      },
    ];

    // Least-privilege filter. The model only ever receives the subset its
    // role permits, so it cannot attempt a forbidden tool.
    const readOnly = new Set(['list_files', 'read_file', RECALL_MEMORY_TOOL.name]);
    const noExec = new Set([...readOnly, 'write_file', 'patch_file']);
    const bashNoWrite = new Set([...readOnly, 'run_command']);

    let allowed: Set<string>;
    switch (policy) {
      case 'read-only': allowed = readOnly; break;
      case 'read-no-exec': allowed = noExec; break;
      case 'read-bash-no-write': allowed = bashNoWrite; break;
      case 'all':
      default: allowed = new Set(allTools.map(t => t.function.name));
    }
    return allTools.filter(t => allowed.has(t.function.name));
  }

  private async executeWorkspaceTool(
    nodeId: string,
    toolName: string,
    args: Record<string, any>,
    policy: NonNullable<import('./types').AgentNodeData['toolPolicy']> = 'all'
  ): Promise<string> {
    if (!this.services) return 'Error: ENGINE_SERVICES_NOT_INJECTED';
    const rootPath = this.services.fsManager.getRootPath();
    if (!rootPath) return 'Error: No workspace root set';

    // Server-side scope enforcement (defense in depth). The model is only
    // offered permitted tools, but a hallucinated/forbidden call is rejected
    // here too, keyed off the node's toolPolicy.
    const readOnly = new Set(['list_files', 'read_file', RECALL_MEMORY_TOOL.name]);
    const noExec = new Set([...readOnly, 'write_file', 'patch_file']);
    const bashNoWrite = new Set([...readOnly, 'run_command']);
    let allowed: Set<string>;
    switch (policy) {
      case 'read-only': allowed = readOnly; break;
      case 'read-no-exec': allowed = noExec; break;
      case 'read-bash-no-write': allowed = bashNoWrite; break;
      default: allowed = new Set(['list_files', 'read_file', 'write_file', 'patch_file', 'run_command', RECALL_MEMORY_TOOL.name]);
    }
    if (!allowed.has(toolName)) {
      const msg = `Tool '${toolName}' not permitted by role policy '${policy}'`;
      this.services.stateLedger.logEvent('WORKFLOW_TOOL_CALL', `${nodeId}:${toolName}:DENIED`, { tool: toolName, policy }, `workflow:${nodeId}`);
      return `Tool denied: ${msg}`;
    }

    const resolveSafe = (rel: string) => {
      const target = path.resolve(rootPath, rel || '.');
      const normalizedRoot = path.resolve(rootPath);
      if (target !== normalizedRoot && !target.startsWith(normalizedRoot + path.sep)) {
        throw new Error(`Path escapes workspace root: ${rel}`);
      }
      return target;
    };

    try {
      let result = '';
      if (toolName === 'list_files') {
        const fs = require('node:fs');
        const dirPath = resolveSafe(String(args.dir || '.'));
        const entries = fs.readdirSync(dirPath, { withFileTypes: true })
          .filter((e: any) => e.name !== 'node_modules' && e.name !== '.git')
          .map((e: any) => (e.isDirectory() ? `${e.name}/` : e.name));
        result = entries.join('\n') || '(empty directory)';
      } else if (toolName === 'read_file') {
        const target = resolveSafe(String(args.file_path || args.path || ''));
        result = this.services.fsManager.readFile(target).slice(0, 48000);
      } else if (toolName === 'write_file') {
        const fs = require('node:fs');
        const target = resolveSafe(String(args.file_path || args.path || ''));
        fs.mkdirSync(path.dirname(target), { recursive: true });
        await this.services.fsManager.writeFile(target, String(args.content ?? ''));
        result = `WROTE ${path.relative(rootPath, target)} (${String(args.content ?? '').length} bytes)`;
      } else if (toolName === 'patch_file') {
        const target = resolveSafe(String(args.file_path || args.path || ''));
        const current = this.services.fsManager.readFile(target);
        const findStr = String(args.target ?? '');
        const replStr = String(args.replacement ?? '');
        if (!findStr || !current.includes(findStr)) {
          result = `PATCH_NOT_FOUND in ${path.relative(rootPath, target)}: target snippet not found`;
        } else {
          const updated = current.replace(findStr, replStr);
          await this.services.fsManager.writeFile(target, updated);
          result = `PATCHED ${path.relative(rootPath, target)} (${updated.length} bytes)`;
        }
      } else if (toolName === 'run_command') {
        const cmd = String(args.command || '').trim();
        try {
          const out = await this.runShell(cmd);
          result = `EXIT 0\n${out.slice(0, 8000)}`;
        } catch (err: any) {
          result = `EXIT ${this.context.get('__lastExitCode') ?? '1'}\n${(err?.message || String(err)).slice(0, 8000)}`;
        }
      } else if (toolName === 'recall_memory') {
        const executor = new ToolExecutor();
        const projectId = this.services.stateLedger.getProjectByPath(rootPath)?.id ?? 'default';
        result = await executor.execute('recall_memory', args, { projectId, bankId: `workflow:node:${nodeId}` });
      } else {
        result = `Unknown tool: ${toolName}`;
      }

      this.services.stateLedger.logEvent(
        'WORKFLOW_TOOL_CALL',
        `${nodeId}:${toolName}`,
        { tool: toolName, args: { ...args, content: args.content ? `[${String(args.content).length} chars]` : undefined }, ok: true },
        `workflow:${nodeId}`
      );
      return result;
    } catch (err: any) {
      const msg = err?.message || String(err);
      this.services.stateLedger.logEvent(
        'WORKFLOW_TOOL_CALL',
        `${nodeId}:${toolName}:ERROR`,
        { tool: toolName, error: msg },
        `workflow:${nodeId}`
      );
      return `Tool error (${toolName}): ${msg}`;
    }
  }

  private async dispatchAgent(node: WFNode): Promise<string> {
    if (!this.services) throw new Error('ENGINE_SERVICES_NOT_INJECTED');

    const { authManager, stateLedger } = this.services;
    const d = node.data as import('./types').AgentNodeData;

    if (d.useWorktree && this.services?.worktreeManager) {
      const branch = `agent-${node.id}-${Date.now()}`;
      const wt = await this.services.worktreeManager.create(
        branch,
        this.context.get('__storyId') ?? null,
        node.id,
        d.mergeMode ?? 'gated'
      );
      this.context.set('__worktreePath', wt.worktreePath);
      this.context.set('__worktreeBranch', branch);
    }

    // Honor per-card or per-node provider/model overrides (model switching!)
    const nodeOverrideProvider = this.context.get(`nodeProvider:${node.id}`) || this.context.get('__cardProvider');
    const nodeOverrideModel = this.context.get(`nodeModel:${node.id}`) || this.context.get('__cardModel');
    let activeProvider = nodeOverrideProvider || d.provider;
    let activeModel = nodeOverrideModel || d.modelId;

    let apiKey = authManager.getApiKey(activeProvider);
    if (!apiKey && activeProvider !== 'ollama' && activeProvider !== 'ollama-anthropic') {
      const fallbacks: Array<[string, string]> = [
        ['groq', 'openai/gpt-oss-120b'],
        ['openrouter', 'openrouter/free'],
        ['nvidia', 'nvidia/nemotron-3.5-lightning-30b-a3b'],
      ];
      for (const [fbProv, fbModel] of fallbacks) {
        const fbKey = authManager.getApiKey(fbProv);
        if (fbKey) {
          stateLedger.logEvent(
            'WORKFLOW_MODEL_SWITCH',
            `Node ${node.id} switched ${activeProvider}/${activeModel} -> ${fbProv}/${fbModel} (missing key)`,
            { nodeId: node.id, from: `${activeProvider}/${activeModel}`, to: `${fbProv}/${fbModel}` },
            'workflow'
          );
          activeProvider = fbProv;
          activeModel = fbModel;
          apiKey = fbKey;
          break;
        }
      }
    }
    if (!apiKey && activeProvider !== 'ollama' && activeProvider !== 'ollama-anthropic') {
      throw new Error(`AUTH_MISSING:${activeProvider}`);
    }

    const task = this.interpolate(d.task ?? '');
    const systemPrompt = d.systemPrompt || `You are a ${d.persona ?? 'helpful assistant'}.`;
    const workflowId = this.context.get('__workflowId') ?? 'unknown';
    const workflowRunId = this.context.get('__workflowRunId') ?? `wfrun_${Date.now()}`;
    const sessionId = this.context.get('__storyId') || workflowRunId;

    if (activeProvider === 'ollama-anthropic') {
      const { dispatchOllamaAnthropic } = await import('../llm/providers/ollama-anthropic');
      return await dispatchOllamaAnthropic({
        modelId: activeModel,
        systemPrompt,
        task,
        maxTokens: d.maxTokens,
        baseUrl: process.env.OLLAMA_BASE_URL,
      });
    }

    const tools = this.buildWorkspaceTools(d.toolPolicy ?? 'all');
    const messages: any[] = [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: task },
    ];

    const maxTurns = 14;
    let finalOutput = '';
    let writeCount = 0;
    let nudgedForWrite = false;
    const providerChain: Array<{ provider: string; model: string }> = [
      { provider: activeProvider, model: activeModel },
      { provider: 'nvidia', model: 'nvidia/nemotron-3.5-lightning-30b-a3b' },
      { provider: 'groq', model: 'openai/gpt-oss-120b' },
      { provider: 'openrouter', model: 'openrouter/free' },
    ].filter((entry, idx, arr) =>
      arr.findIndex(e => e.provider === entry.provider && e.model === entry.model) === idx &&
      (entry.provider === 'ollama' || Boolean(authManager.getApiKey(entry.provider)))
    );

    const callWithFailover = async (reqMessages: any[], turnNum: number): Promise<{ json: any; provider: string; model: string; latencyMs: number }> => {
      // Collect every candidate's failure, not just the last one: reporting
      // only the final error masks the real cause (e.g. the requested provider
      // failed first and a fallback's 429 was surfaced instead).
      const failures: string[] = [];
      for (let attempt = 0; attempt < 2; attempt++) {
        for (const candidate of providerChain) {
          const candKey = authManager.getApiKey(candidate.provider);
          const candBase = this.resolveBaseUrl(candidate.provider);
          const candHeaders: Record<string, string> = { 'Content-Type': 'application/json' };
          if (candKey) candHeaders['Authorization'] = `Bearer ${candKey}`;
          if (candidate.provider === 'openrouter') {
            candHeaders['HTTP-Referer'] = 'https://copernicus.ide';
            candHeaders['X-Title'] = 'COPERNICUS IDE';
          }
          if (candidate.provider !== activeProvider || candidate.model !== activeModel) {
            stateLedger.logEvent(
              'WORKFLOW_MODEL_SWITCH',
              `Node ${node.id} turn ${turnNum}: ${activeProvider}/${activeModel} -> ${candidate.provider}/${candidate.model}`,
              { nodeId: node.id, from: `${activeProvider}/${activeModel}`, to: `${candidate.provider}/${candidate.model}`, attempt },
              'workflow'
            );
          }
          const t0 = Date.now();
          try {
            const res = await fetch(`${candBase}/chat/completions`, {
              method: 'POST',
              headers: candHeaders,
              body: JSON.stringify({
                model: candidate.model,
                messages: reqMessages,
                tools,
                tool_choice: 'auto',
                temperature: d.temperature ?? 0.2,
                max_tokens: d.maxTokens ?? 8192,
              }),
              signal: AbortSignal.timeout(120_000),
            });
            const latencyMs = Date.now() - t0;
            if (res.ok) {
              const json = await res.json() as any;
              activeProvider = candidate.provider;
              activeModel = candidate.model;
              return { json, provider: candidate.provider, model: json.model || candidate.model, latencyMs };
            }
            const errText = await res.text();
            const msg = `${candidate.provider} (${candidate.model}) HTTP ${res.status}: ${errText.slice(0, 240)}`;
            failures.push(msg);
            log.warn(`[WorkflowEngine] ${msg}`);
          } catch (err: any) {
            const msg = `${candidate.provider} (${candidate.model}) error: ${err?.message || String(err)}`;
            failures.push(msg);
            log.warn(`[WorkflowEngine] ${msg}`);
          }
        }
        if (attempt === 0) {
          await sleep(6500);
        }
      }
      throw new Error(failures.length ? failures.join(' | ') : 'All workflow LLM providers failed');
    };

    for (let turn = 0; turn < maxTurns; turn++) {
      const { json, provider: usedProvider, model: usedModel, latencyMs } = await callWithFailover(messages, turn + 1);
      const choice = json.choices?.[0];
      const msg = choice?.message ?? {};
      const usage = json.usage ?? {};

      stateLedger.logModelCall({
        session_id: sessionId,
        panel_id: `workflow:${workflowId}:${node.id}`,
        model_id: usedModel,
        provider: usedProvider,
        tokens_in: Number(usage.prompt_tokens ?? 0),
        tokens_out: Number(usage.completion_tokens ?? 0),
        cost_usd: 0,
        latency_ms: latencyMs,
        workflow_run_id: workflowRunId,
        persona_role: d.persona || node.label,
      });
      stateLedger.logEvent(
        'WORKFLOW_AGENT_CALL',
        `${node.id} turn ${turn + 1} via ${usedProvider}/${usedModel} (${latencyMs}ms)`,
        { nodeId: node.id, provider: usedProvider, model: usedModel, turn: turn + 1, toolCalls: msg.tool_calls?.length ?? 0 },
        `workflow:${node.id}`
      );

      if (msg.content) finalOutput = String(msg.content);
      messages.push(msg);

      const toolCalls = msg.tool_calls;
      if (!Array.isArray(toolCalls) || toolCalls.length === 0) {
        if ((node.id === 'implementer' || node.id === 'reviewer') && writeCount === 0 && !nudgedForWrite) {
          nudgedForWrite = true;
          messages.push({
            role: 'user',
            content: 'You have not written or patched any files on disk yet. Call write_file (or patch_file) right now to create/update every required file in the workspace, then verify with run_command("npm run build").',
          });
          continue;
        }
        break;
      }

      for (const tc of toolCalls) {
        const fnName = tc?.function?.name;
        if (fnName === 'write_file' || fnName === 'patch_file') {
          writeCount++;
        }
        let parsedArgs: Record<string, any> = {};
        try {
          parsedArgs = JSON.parse(tc?.function?.arguments || '{}');
        } catch {
          parsedArgs = {};
        }
        const toolResult = await this.executeWorkspaceTool(node.id, fnName, parsedArgs, d.toolPolicy ?? 'all');
        messages.push({
          role: 'tool',
          tool_call_id: tc.id,
          name: fnName,
          content: toolResult,
        });
      }
    }

    if (d.outputChannel === 'file' && d.outputFile) {
      this.services.fsManager.writeFile(d.outputFile, finalOutput);
    }

    return finalOutput;
  }

  private async dispatchTool(node: WFNode): Promise<string> {
    if (!this.services) throw new Error('ENGINE_SERVICES_NOT_INJECTED');
    const { stateLedger, fsManager, win } = this.services;
    const d = node.data as import('./types').ToolNodeData;

    switch (d.variant) {
      case 'shell-command': {
        if (!d.command) throw new Error('shell-command: command is required');
        const rootPath = fsManager.getRootPath();
        const projectId = rootPath ? (stateLedger.getProjectByPath(rootPath)?.id ?? 'default') : 'default';
        try {
          const result = await this.runShell(d.command);
          memoryService.logWork({
            projectId,
            bankId: `workflow:node:${node.id}`,
            eventType: 'tool_call',
            meta: { tool: 'shell-command', command: d.command, exit_code: 0 }
          }).catch(log.warn);
          return result;
        } catch (err: unknown) {
          const exitCodeStr = this.context.get('__lastExitCode');
          const exitCode = exitCodeStr ? parseInt(exitCodeStr, 10) : 1;
          memoryService.logWork({
            projectId,
            bankId: `workflow:node:${node.id}`,
            eventType: 'tool_call',
            meta: { tool: 'shell-command', command: d.command, exit_code: exitCode }
          }).catch(log.warn);
          throw err;
        }
      }
      case 'makefile-run': {
        const target = d.command ?? 'test';
        return await this.runShell(`make ${target.trim()}`);
      }
      case 'file-read': {
        if (!d.filePath) throw new Error('file-read: filePath is required');
        return fsManager.readFile(d.filePath);
      }
      case 'file-write': {
        if (!d.filePath) throw new Error('file-write: filePath is required');
        const content = this.interpolate(d.content ?? '');
        await fsManager.writeFile(d.filePath, content);
        return `written:${d.filePath}`;
      }
      case 'story-update': {
        if (d.field === 'status' && d.storyId && d.value) {
          this.services.storiesManager.updateStoryStatus(d.storyId, d.value);
        }
        stateLedger.logEvent(
          'STORY_UPDATE',
          JSON.stringify({ field: d.field, value: d.value, storyId: d.storyId }),
          {},
          'workflow'
        );
        return `story-update:${d.field}=${d.value}`;
      }
      case 'log-event': {
        const msg = this.interpolate(d.message ?? '');
        stateLedger.logEvent('WORKFLOW_LOG', msg, {}, 'workflow');
        return `logged:${msg}`;
      }
      case 'send-chat': {
        const msg = this.interpolate(d.message ?? '');
        stateLedger.logEvent('CHAT_MESSAGE', msg, {}, 'workflow');
        return `chat:${msg}`;
      }
      case 'notify': {
        const { Notification } = await import('electron');
        new Notification({ title: 'COPERNICUS', body: d.message ?? '' }).show();
        return `notify:${d.message}`;
      }
      case 'screenshot': {
        const image = await win.webContents.capturePage();
        const base64 = image.toPNG().toString('base64');
        const dataUrl = `data:image/png;base64,${base64}`;
        win.webContents.send('canvas:render', { 
          content: `<img src="${dataUrl}" style="max-width:100%;display:block;margin:auto;" />` 
        });
        return 'screenshot:captured';
      }
      case 'browser-action': {
          const action = d.action
        if (!action) throw new Error('browser-action: action is required')

        stateLedger.logEvent('BROWSER_ACTION', action, { url: d.url, selector: d.selector }, 'workflow')

        switch (action) {
          case 'launch': {
            const { chromium } = await import('playwright-core')
            if (browserSession.browser) await browserSession.browser.close()
            browserSession.browser = await chromium.launch({ headless: true })
            const context = await browserSession.browser.newContext()
            browserSession.page = await context.newPage()
            return 'browser:launched'
          }
          case 'navigate': {
            if (!browserSession.page) throw new Error('NO_BROWSER_SESSION')
            const url = this.interpolate(d.url ?? '')
            await browserSession.page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 })
            return `browser:navigated:${browserSession.page.url()}`
          }
          case 'click': {
            if (!browserSession.page) throw new Error('NO_BROWSER_SESSION')
            await browserSession.page.click(d.selector!, { timeout: 10000 })
            return `browser:clicked:${d.selector}`
          }
          case 'fill': {
            if (!browserSession.page) throw new Error('NO_BROWSER_SESSION')
            const val = this.interpolate(d.value ?? '')
            await browserSession.page.fill(d.selector!, val)
            return `browser:filled:${d.selector}`
          }
          case 'screenshot': {
            if (!browserSession.page) throw new Error('NO_BROWSER_SESSION')
            const buffer = await browserSession.page.screenshot({ fullPage: false })
            const dataUrl = `data:image/png;base64,${buffer.toString('base64')}`
            win.webContents.send('canvas:render', { content: `<img src="${dataUrl}" style="max-width:100%;display:block;margin:auto;" />` })
            return 'browser:screenshot:captured'
          }
          case 'close': {
            if (browserSession.browser) {
              await browserSession.browser.close()
              browserSession.browser = null
              browserSession.page = null
            }
            return 'browser:closed'
          }
          default:
            throw new Error(`browser-action: unknown action: ${action}`)
        }
      }
      case 'jules-watch': {
        const sessionId = this.context.get('__julesSessionId')
        if (!sessionId) throw new Error('jules-watch: __julesSessionId not in context')
        const { julesManager } = this.services
        let jStatus = 'pending'
        while (jStatus === 'pending' || jStatus === 'running') {
          await sleep(30_000)
          const session = await julesManager.getSessionStatus(sessionId)
          if (!session) throw new Error(`jules-watch: session ${sessionId} not found`)
          jStatus = session.status
          if (session.pr_number != null) this.context.set('__prNumber', String(session.pr_number))
          if (session.pr_url)   this.context.set('__prUrl',  session.pr_url)
          if (session.repo)     this.context.set('__repo',   session.repo)
        }
        if (jStatus === 'failed') throw new Error('jules-watch: Jules session failed')
        return `jules-watch:completed:${sessionId}`
      }
      case 'github-fetch-diff': {
        const prNumberStr = this.context.get('__prNumber')
        const repo        = this.context.get('__repo')
        if (!prNumberStr || !repo) throw new Error('github-fetch-diff: __prNumber or __repo missing from context')
        const prNumber = parseInt(prNumberStr, 10)
        const diff = await this.services.githubManager.getPrDiff(repo, prNumber)
        this.context.set('__prDiff', diff)
        return `github-fetch-diff:${diff.length}chars`
      }
      case 'github-post-comment': {
        const prNumberStr = this.context.get('__prNumber')
        const repo        = this.context.get('__repo')
        const body        = this.context.get('__lastOutput') ?? ''
        if (!prNumberStr || !repo) throw new Error('github-post-comment: __prNumber or __repo missing from context')
        const prNumber = parseInt(prNumberStr, 10)
        await this.services.githubManager.postPrComment(repo, prNumber, body)
        return 'github-post-comment:posted'
      }
      case 'kanban-flag-card': {
        const storyId = this.context.get('__storyId')
        if (!storyId) throw new Error('kanban-flag-card: __storyId missing from context')
        this.services.storiesManager.setField(storyId, 'flagged', true)
        this.services.win.webContents.send('stories:updated', this.services.storiesManager.listStories())
        return `kanban-flag-card:flagged:${storyId}`
      }
      case 'db-query': {
        if (!d.query) throw new Error('db-query: query is required');
        const key = d.contextKey ?? 'db_result';
        const since = Date.now() - 14 * 24 * 60 * 60 * 1000; // 14-day window
        let result: any;
        if (d.query === 'model-calls-sprint') {
          result = stateLedger.queryModelCallsSprint(since);
        } else if (d.query === 'model-performance-sprint') {
          result = stateLedger.queryModelPerformanceSprint(since);
        } else {
          throw new Error(`db-query: unknown query "${d.query}"`);
        }
        const json = JSON.stringify(result, null, 2);
        this.context.set(key, json);
        return `db-query:${key}:${json.length} bytes`;
      }
      case 'memory-write': {
        const content = this.interpolate(d.content ?? '');
        stateLedger.addProjectMemory({
          content,
          importance: d.importance ?? 3,
          source: d.source ?? 'workflow'
        });
        return `memory-write:${content.substring(0, 30)}...`;
      }
      case 'agents-md-append': {
        const content = this.interpolate(d.content ?? '');
        if (!content.trim()) return 'agents-md-append:skipped:empty';
        const repoPath = this.services!.fsManager.getRootPath();
        const agentsMdPath = path.join(repoPath, 'AGENTS.md');
        const fsm = this.services!.fsManager;
        let existing = '';
        try {
          existing = fsm.readFile(agentsMdPath);
        } catch {
          // File might not exist, which is fine for append
        }
        await fsm.writeFile(agentsMdPath, existing + '\n' + content);
        return `agents-md-append:ok`;
      }
      default:
        throw new Error(`Unknown tool variant: ${(d as any).variant}`);
    }
  }

  private async dispatchDecision(node: WFNode): Promise<string> {
    const d = node.data as import('./types').DecisionNodeData;
    let winningBranch = 'Yes';
    let decisionReason = '';

    switch (d.variant) {
      case 'exit-code-gate': {
        const code = this.context.get('__lastExitCode') ?? '0';
        winningBranch = code === '0' ? 'Yes' : 'No';
        decisionReason = `Exit code was ${code}`;
        break;
      }
      case 'output-match': {
        const last = this.context.get('__lastOutput') ?? '';
        if (!d.pattern) {
          winningBranch = 'No';
          decisionReason = 'No pattern provided';
        } else {
          try {
            winningBranch = new RegExp(d.pattern).test(last) ? 'Yes' : 'No';
            decisionReason = `Output matched pattern ${d.pattern}`;
          } catch {
            winningBranch = 'No'; // Invalid regex -> No
            decisionReason = `Invalid regex pattern: ${d.pattern}`;
          }
        }
        break;
      }
      case 'story-status-check': {
        this.services?.stateLedger.logEvent(
          'DECISION_SKIP',
          `story-status-check not implemented - auto-Yes`,
          {},
          'workflow'
        );
        winningBranch = 'Yes';
        decisionReason = 'Story status check not implemented';
        break;
      }
      case 'human-approval': {
        this.services?.stateLedger.logEvent(
          'HUMAN_GATE',
          `Node ${node.id} approval gate - auto-approved (MVP)`,
          {},
          'workflow'
        );
        await sleep(3000);
        winningBranch = 'Yes';
        decisionReason = 'Auto-approved (MVP)';
        break;
      }
      default:
        winningBranch = 'Yes';
        decisionReason = 'Default behavior';
        break;
    }

    const projectId = this.services?.stateLedger.getActiveProject()?.id ?? 'default';
    const workflowId = this.context.get('__workflowId') ?? 'unknown';

    this.services?.memoryService?.addMemory({
      projectId,
      bankId: `workflow:${workflowId}`,
      eventType: 'decision',
      content: `Decision node "${node.label}" resolved branch: ${winningBranch}`,
      importance: 5,
      meta: JSON.stringify({ node_id: node.id, branch: winningBranch, reason: decisionReason })
    });

    return winningBranch;
  }

  private async dispatchFlow(node: WFNode): Promise<string> {
    const d = node.data as import('./types').FlowNodeData;
    switch (d.variant) {
      case 'delay': {
        const ms = Math.min(d.durationMs ?? 1000, 300_000); // cap at 5 min
        await sleep(ms);
        return `delayed:${ms}ms`;
      }
      default:
        return 'pass';
    }
  }

  private async dispatchVerification(node: WFNode): Promise<string> {
    if (!this.services) throw new Error('ENGINE_SERVICES_NOT_INJECTED');
    const d = node.data as import('./types').VerificationNodeData;

    const failures: string[] = [];

    // TSC check
    try {
      await this.runShell('npx tsc --noEmit');
    } catch {
      failures.push('TSC failed');
    }

    // LSP check
    const lspManager = this.services.lspManager;
    if (!lspManager) {
      failures.push('LSPManager not available');
    } else {
      try {
        const status = await lspManager.workspaceCheck();
        if (status.errorCount > 0) {
          failures.push(`LSP check failed (${status.errorCount} errors)`);
        }
      } catch {
        failures.push('LSP check failed');
      }
    }

    // AC Checklist check
    if (d.checklist && d.checklist.length > 0) {
      const allChecked = d.checklist.every((_, i) => this.context.get(`__check_${node.id}_${i}`) === 'true');
      if (!allChecked) {
        failures.push('Checklist incomplete');
      }
    }

    if (failures.length > 0) {
      this.transition('PAUSED');
      const msg = failures.join('\n');
      this.updateNodeStatus(node.id, 'paused', msg);
      throw new Error(`Verification failed:\n${msg}`);
    }

    return 'verification:passed';
  }

  private async dispatchExtension(node: WFNode): Promise<string> {
    if (!this.services) throw new Error('ENGINE_SERVICES_NOT_INJECTED');
    const extensionData = (node.data as { type: 'extension'; data: import('./types').ExtensionNodeData }).data;
    const registry = this.services.extensionRegistry;
    const executor = registry.getNodeExecutor(extensionData.extensionType);
    if (!executor) throw new Error(`No executor registered for extension node type: ${extensionData.extensionType}`);
    const result = await executor(extensionData.config as Record<string, string> ?? {}, this.getContext());
    if (result) this.updateContext({ __lastOutput: result });
    return `extension:${extensionData.extensionType}:executed`;
  }

  private resolveBaseUrl(provider: string): string {
    switch (provider) {
      case 'anthropic':  return 'https://api.anthropic.com/v1';
      case 'openai':     return 'https://api.openai.com/v1';
      case 'google':     return 'https://generativelanguage.googleapis.com/v1beta/openai';
      case 'openrouter': return 'https://openrouter.ai/api/v1';
      case 'groq':       return 'https://api.groq.com/openai/v1';
      case 'nvidia':     return 'https://integrate.api.nvidia.com/v1';
      case 'deepinfra':  return 'https://api.deepinfra.com/v1/openai';
      case 'ollama':
      case 'ollama-anthropic': return `${config.ollama.url}/v1`;
      default:
        return this.services?.authManager.getBaseUrl(provider)
               ?? 'https://api.openai.com/v1';
    }
  }

  private interpolate(template: string): string {
    let result = template;
    for (const [key, value] of this.context.entries()) {
      const escapedKey = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const re = new RegExp(`\\{\\{${escapedKey}\\}\\}(\\}?)`, 'g');
      // If we matched {{key}}, replace it. If it was {{key}}}, we might have a conflict with triple braces if we used them, but here we just do simple {{key}}
      result = result.replace(re, value);
    }
    // Also keep the legacy ones for backward compatibility if they aren't in context
    return result
      .replace(/\{\{storyId\}\}/g,    this.context.get('__storyId') ?? '')
      .replace(/\{\{storyTitle\}\}/g, this.context.get('__storyTitle') ?? '')
      .replace(/\{\{prevOutput\}\}/g, this.context.get('__lastOutput') ?? '');
  }

  private runShell(cmd: string): Promise<string> {
    return new Promise((resolve, reject) => {
      const { spawn } = require('node:child_process');
      const cwd = this.services!.fsManager.getRootPath();
      const trimmed = cmd.trim();
      if (!trimmed) {
        reject(new Error('runShell: empty command'));
        return;
      }
      const env = { ...process.env, PATH: `/opt/homebrew/bin:/usr/local/bin:${process.env.PATH || '/usr/bin:/bin'}` };
      const child = spawn('/bin/bash', ['-lc', trimmed], { cwd, env, shell: false, timeout: 90_000 });
      let stdout = '';
      let stderr = '';
      child.stdout?.on('data', (d: Buffer) => { stdout += d.toString(); });
      child.stderr?.on('data', (d: Buffer) => { stderr += d.toString(); });
      child.on('error', (err: Error) => {
        this.context.set('__lastExitCode', '1');
        reject(err);
      });
      child.on('close', (code: number | null) => {
        const exitCode = code ?? 1;
        this.context.set('__lastExitCode', String(exitCode));
        const combined = [stdout.trim(), stderr.trim()].filter(Boolean).join('\n');
        if (exitCode !== 0) {
          reject(new Error(combined || `exit code ${exitCode}`));
        } else {
          resolve(combined);
        }
      });
    });
  }

  private updateNodeStatus(
    nodeId: string,
    status: NodeStatus,
    error?: string,
    callback?: StateCallback
  ): void {
    this.nodeStatuses.set(nodeId, { status, error });
    if (callback) {
      callback({
        nodeId,
        status,
        timestamp: Date.now(),
        message: `Node ${nodeId} is now ${status}`,
        error
      });
    }

    if (status === 'completed') {
      const workflowId = this.context.get('__workflowId') ?? 'unknown';
      this.snapshotManager?.capture(workflowId, nodeId, Object.fromEntries(this.context));
    }

    // Also push to renderer if possible
    if (this.services?.win) {
      this.services.win.webContents.send('workflow:status-update', {
        nodeId,
        status,
        error
      });
    }
  }
}

export const workflowEngine = new WorkflowEngine();
