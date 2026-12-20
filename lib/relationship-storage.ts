// lib/relationship-storage.ts
// 关系成长档案持久化：按角色 id 存一条 RelationshipProfile，走 kv-db。

import { kvGet, kvSet, registerKvMigration } from "./kv-db";
import type { RelationshipProfile } from "./relationship-types";

export const RELATIONSHIP_STORAGE_KEY = "ai_phone_relationship_v1";
registerKvMigration(RELATIONSHIP_STORAGE_KEY);

export const RELATIONSHIP_UPDATED_EVENT = "relationship-updated";

type RelationshipStore = {
    profiles: RelationshipProfile[];
};

function loadStore(): RelationshipStore {
    if (typeof window === "undefined") return { profiles: [] };
    try {
        const raw = kvGet(RELATIONSHIP_STORAGE_KEY);
        if (!raw) return { profiles: [] };
        const parsed = JSON.parse(raw) as Partial<RelationshipStore>;
        return { profiles: Array.isArray(parsed.profiles) ? parsed.profiles : [] };
    } catch {
        return { profiles: [] };
    }
}

function saveStore(store: RelationshipStore): void {
    if (typeof window === "undefined") return;
    kvSet(RELATIONSHIP_STORAGE_KEY, JSON.stringify(store));
}

export function dispatchRelationshipUpdated(): void {
    if (typeof window === "undefined") return;
    window.dispatchEvent(new CustomEvent(RELATIONSHIP_UPDATED_EVENT));
}

export function loadRelationshipProfiles(): RelationshipProfile[] {
    return loadStore().profiles;
}

export function loadRelationshipProfile(characterId: string): RelationshipProfile | null {
    return loadStore().profiles.find(profile => profile.charId === characterId) || null;
}

export function createEmptyRelationshipProfile(characterId: string): RelationshipProfile {
    const now = Date.now();
    return {
        charId: characterId,
        stage: "stranger",
        milestones: [],
        createdAt: now,
        updatedAt: now,
    };
}

export function saveRelationshipProfile(
    profile: RelationshipProfile,
    options?: { silent?: boolean },
): RelationshipProfile {
    const store = loadStore();
    const next: RelationshipProfile = {
        ...profile,
        milestones: Array.isArray(profile.milestones) ? profile.milestones : [],
        updatedAt: Date.now(),
    };
    const index = store.profiles.findIndex(entry => entry.charId === next.charId);
    if (index >= 0) store.profiles[index] = next;
    else store.profiles.push(next);
    saveStore(store);
    if (!options?.silent) dispatchRelationshipUpdated();
    return next;
}

export function deleteRelationshipProfile(characterId: string): void {
    const store = loadStore();
    const next = store.profiles.filter(profile => profile.charId !== characterId);
    if (next.length === store.profiles.length) return;
    store.profiles = next;
    saveStore(store);
    dispatchRelationshipUpdated();
}
