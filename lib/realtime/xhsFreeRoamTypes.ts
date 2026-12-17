export type XhsActionType = 'post' | 'browse' | 'search' | 'comment' | 'save_topic' | 'idle';

export interface XhsActivityRecord {
    id: string;
    characterId: string;
    timestamp: number;
    actionType: XhsActionType;
    content: {
        noteId?: string;
        title?: string;
        body?: string;
        tags?: string[];
        keyword?: string;
        savedTopics?: { title: string; desc: string; noteId?: string }[];
        notesViewed?: { noteId: string; title: string; desc: string; author: string; likes: number }[];
        commentTarget?: { noteId: string; title: string; commentId?: string };
        commentText?: string;
    };
    thinking: string;
    result: 'success' | 'failed' | 'skipped';
    resultMessage?: string;
}

export interface XhsOwnedPost {
    id: string;
    characterId: string;
    noteId: string;
    title: string;
    body: string;
    tags?: string[];
    publishedAt: number;
    updatedAt: number;
    xsecToken?: string;
    likes?: number;
    collects?: number;
    commentCount?: number;
    shareCount?: number;
}

export interface XhsFreeRoamSession {
    id: string;
    characterId: string;
    startedAt: number;
    endedAt?: number;
    activities: XhsActivityRecord[];
    summary?: string;
}
