/**
 * Compatibility shim.
 *
 * This module used to define a SECOND `useWorkspaceStore` that shadowed the
 * canonical one in `./layout`. Two live instances of the same store meant a
 * view change made through one was invisible to the other — e.g. IPC
 * `layout:set-view` wrote the layout store while ViewRouter read the
 * workspace store, so navigation silently did nothing.
 *
 * `./layout` is a strict superset of this file's state, so it is the single
 * source of truth. Re-export it here so existing `from '../store/workspace'`
 * imports keep working without a second store instance.
 */
export { useWorkspaceStore } from './layout'
export type {
  StoryboardView,
  PaneId,
  ReviewSession,
  PhosphorColor,
  CenterMode,
  KanbanColumn,
  TerminalSession,
} from './layout'
