// 生活记录 App 的图片引用层（适配 float 的 media-cache-storage）
import { useEffect, useState } from "react";
import { MEDIA_STORE_PROTOCOL, storeMediaBlob, loadMediaBlob, deleteMediaRef } from "@/lib/media-cache-storage";

export type BlobRef = string & { readonly __blobRef: unique symbol };
export const BLOBREF_PREFIX = MEDIA_STORE_PROTOCOL;

export const isBlobRef = (v: unknown): v is BlobRef =>
    typeof v === "string" && v.startsWith(MEDIA_STORE_PROTOCOL);

export function dataUrlToBlob(dataUrl: string): Blob {
    const [head, body] = dataUrl.split(",");
    if (body === undefined) return new Blob([dataUrl], { type: "text/plain" });
    const mime = /data:([^;]+)/.exec(head)?.[1] || "application/octet-stream";
    if (head.includes(";base64")) {
        const binary = atob(body);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
        return new Blob([bytes], { type: mime });
    }
    return new Blob([decodeURIComponent(body)], { type: mime });
}

export function blobToDataUrl(blob: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ""));
        reader.onerror = () => reject(reader.error || new Error("读取图片失败"));
        reader.readAsDataURL(blob);
    });
}

export async function putImageBlob(blob: Blob): Promise<string> {
    return storeMediaBlob(blob, blob.type || "image/png", "image");
}

export async function getBlobForRef(ref: string): Promise<Blob | null> {
    if (!isBlobRef(ref)) return null;
    const result = await loadMediaBlob(ref);
    return result?.blob || null;
}

export async function deleteBlobRef(ref: string | undefined | null): Promise<void> {
    if (!ref || !isBlobRef(ref)) return;
    await deleteMediaRef(ref);
}

export async function deleteBlobRefIfUnreferenced(ref: string | undefined | null): Promise<boolean> {
    if (!ref || !isBlobRef(ref)) return false;
    try {
        await deleteBlobRef(ref);
        return true;
    } catch {
        return false;
    }
}

export async function migrateDataUrlToRef(dataUrl: string): Promise<string> {
    try {
        if (!dataUrl.startsWith("data:")) return dataUrl;
        return await putImageBlob(dataUrlToBlob(dataUrl));
    } catch {
        return dataUrl;
    }
}

export function useBlobRefUrl(value?: string | null): string | undefined {
    const [url, setUrl] = useState<string | undefined>(() => {
        if (!value) return undefined;
        if (value.startsWith("data:") || /^https?:\/\//i.test(value) || value.startsWith("/")) return value;
        return undefined;
    });

    useEffect(() => {
        let cancelled = false;
        let objectUrl: string | null = null;
        if (!value) {
            setUrl(undefined);
            return;
        }
        if (value.startsWith("data:") || /^https?:\/\//i.test(value) || value.startsWith("/")) {
            setUrl(value);
            return;
        }
        if (isBlobRef(value)) {
            loadMediaBlob(value)
                .then(result => {
                    if (cancelled || !result?.blob) return;
                    objectUrl = URL.createObjectURL(result.blob);
                    setUrl(objectUrl);
                })
                .catch(() => { });
        } else {
            setUrl(value);
        }
        return () => {
            cancelled = true;
            if (objectUrl) URL.revokeObjectURL(objectUrl);
        };
    }, [value]);

    return url;
}
