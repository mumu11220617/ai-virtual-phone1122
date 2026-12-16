export type ReplyRun = {
    check: () => void;
    saveMessage?: (msg: any) => Promise<void>;
};

export async function withReplyCancellation<T>(run: ReplyRun | undefined, op: () => Promise<T>): Promise<T> {
    run?.check?.();
    return op();
}
