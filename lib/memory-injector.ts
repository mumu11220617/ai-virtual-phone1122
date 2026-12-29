// lib/memory-injector.ts
// Formats long-term memory entries into injectable prompt text.

import type { MemoryEntry } from "./memory-types";

/**
 * Format long-term memories for prompt injection.
 * The service layer already handles token-budget filtering,
 * so this just formats the selected entries.
 */
function formatEntryDatePrefix(entry: MemoryEntry): string {
    const timeSpan = typeof entry.metadata?.timeSpan === "string" ? entry.metadata.timeSpan : "";
    const first = timeSpan.split("~")[0]?.trim() || entry.createdAt || "";
    if (!first) return "";
    const date = new Date(first);
    if (Number.isNaN(date.getTime())) return "";
    const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
    return `[${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}] `;
}

export function formatLongTermMemories(memories: MemoryEntry[]): string {
    if (memories.length === 0) return "";

    const lines: string[] = [];
    for (const entry of memories) {
        lines.push(`- ${formatEntryDatePrefix(entry)}${entry.content}`);
    }
    return lines.join("\n");
}

export function formatCoreMemories(memories: MemoryEntry[]): string {
    if (memories.length === 0) return "";

    const lines: string[] = [];
    for (const entry of memories) {
        lines.push(`- ${entry.content}`);
    }
    return lines.join("\n");
}
