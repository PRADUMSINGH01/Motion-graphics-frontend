import { applyPatches, type Patch } from "immer";
import type { ProjectDoc } from "@reel/protocol";
import { applyCommand, type CommandContext, type EngineCommand } from "./commands.js";

interface HistoryEntry {
  label: string;
  forward: Patch[];
  inverse: Patch[];
}

export interface HistoryState {
  canUndo: boolean;
  canRedo: boolean;
  undoDepth: number;
  redoDepth: number;
}

/**
 * Local undo/redo over inverse Immer patches. One call to execute() is one
 * user-visible step; callers coalesce continuous gestures before execution.
 */
export class EngineHistory {
  private undoStack: HistoryEntry[] = [];
  private redoStack: HistoryEntry[] = [];
  constructor(private readonly maxEntries = 200) {}

  execute(doc: ProjectDoc, cmd: EngineCommand, ctx: CommandContext = {}): { doc: ProjectDoc; result: ReturnType<typeof applyCommand> } {
    const result = applyCommand(doc, cmd, ctx);
    if (result.forward.length > 0) {
      this.undoStack.push({ label: cmd.type, forward: result.forward, inverse: result.inverse });
      if (this.undoStack.length > this.maxEntries) this.undoStack.shift();
      this.redoStack = [];
    }
    return { doc: result.doc, result };
  }

  undo(doc: ProjectDoc): ProjectDoc {
    const entry = this.undoStack.pop();
    if (!entry) return doc;
    const previous = applyPatches(doc, entry.inverse);
    this.redoStack.push(entry);
    return previous;
  }

  redo(doc: ProjectDoc): ProjectDoc {
    const entry = this.redoStack.pop();
    if (!entry) return doc;
    const next = applyPatches(doc, entry.forward);
    this.undoStack.push(entry);
    return next;
  }

  clear(): void {
    this.undoStack = [];
    this.redoStack = [];
  }

  get state(): HistoryState {
    return { canUndo: this.undoStack.length > 0, canRedo: this.redoStack.length > 0, undoDepth: this.undoStack.length, redoDepth: this.redoStack.length };
  }
}
