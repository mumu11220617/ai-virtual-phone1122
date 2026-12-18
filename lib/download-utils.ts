export type DownloadFileOptions = {
    disableNativeShare?: boolean;
    nativeShareOnly?: boolean;
};

export function isAndroidBrowser(): boolean {
    return typeof navigator !== "undefined" && /Android/i.test(navigator.userAgent);
}

export function isIOSBrowser(): boolean {
    if (typeof navigator === "undefined") return false;
    const ua = navigator.userAgent || "";
    const platform = navigator.platform || "";
    return /iPad|iPhone|iPod/i.test(ua) || (platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

// APK 壳的原生保存桥：WebView 里 a[download] + blob: 不会触发下载，
// 所以 APK 注入 window.AndroidSaver.saveBase64(filename, mime, base64)，由它写进相册/下载。
type AndroidSaverBridge = {
    saveBase64: (filename: string, mime: string, base64: string) => string;
};

function getAndroidSaverBridge(): AndroidSaverBridge | null {
    if (typeof window === "undefined") return null;
    const bridge = (window as any).AndroidSaver as AndroidSaverBridge | undefined;
    return bridge && typeof bridge.saveBase64 === "function" ? bridge : null;
}

function blobToBase64Payload(blob: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
            const text = typeof reader.result === "string" ? reader.result : "";
            const comma = text.indexOf(",");
            resolve(comma >= 0 ? text.slice(comma + 1) : text);
        };
        reader.onerror = () => reject(new Error("读取文件失败"));
        reader.readAsDataURL(blob);
    });
}

export async function downloadFile(blob: Blob, filename: string, options: DownloadFileOptions = {}): Promise<string> {
    const url = URL.createObjectURL(blob);
    const androidBridge = getAndroidSaverBridge();
    if (androidBridge) {
        try {
            const base64 = await blobToBase64Payload(blob);
            const result = androidBridge.saveBase64(filename, blob.type || "application/octet-stream", base64);
            const text = typeof result === "string" ? result : "";
            if (text.startsWith("OK")) {
                URL.revokeObjectURL(url);
                // 返回真正落盘的位置（APK 原生桥会回 OK:/完整路径），调用方可以把它提示给用户
                return text.replace(/^OK:?/, "");
            }
            URL.revokeObjectURL(url);
            if (text === "ERR:permission") throw new Error("需要「所有文件访问」权限：在刚弹出的设置页里给 float 打开开关，回来再保存一次");
            throw new Error(text.replace(/^ERR:/, "") || "保存失败");
        } catch (err) {
            URL.revokeObjectURL(url);
            throw err instanceof Error ? err : new Error(String(err));
        }
    }
    const anchorDownload = () => {
        const a = document.createElement("a");
        a.href = url;
        a.download = filename;
        a.rel = "noopener";
        document.body.appendChild(a);
        a.click();
        a.remove();
    };

    const shouldUseNativeShare = options.nativeShareOnly || (!options.disableNativeShare && isIOSBrowser());
    if (shouldUseNativeShare) {
        const file = new File([blob], filename, { type: blob.type || "application/octet-stream" });
        const canNativeShare = typeof navigator !== "undefined"
            && typeof navigator.share === "function"
            && typeof navigator.canShare === "function"
            && navigator.canShare({ files: [file] });
        if (canNativeShare) {
            try {
                await navigator.share({ files: [file] });
                setTimeout(() => URL.revokeObjectURL(url), 1000);
                return "";
            } catch (err) {
                // User explicitly dismissed the share sheet → respect it, don't force a download.
                if (err instanceof DOMException && err.name === "AbortError") {
                    setTimeout(() => URL.revokeObjectURL(url), 1000);
                    return "";
                }
                // Any other failure (webview without real file-share support, lost user
                // activation, etc.) is surfaced to the caller on iOS instead of opening
                // the blob URL, which can navigate away from the app.
            }
        }
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        throw new Error("当前浏览器没有成功打开系统分享，请在 Safari 中重试，或导出轻量备份后再试。");
    }

    anchorDownload();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return "";
}

export async function downloadUrl(url: string, filename: string): Promise<void> {
    let blob: Blob | null = null;

    try {
        const res = await fetch(url);
        if (res.ok) blob = await res.blob();
    } catch { /* CORS or network error — try proxy */ }

    if (!blob && /^https?:\/\//.test(url)) {
        try {
            const res = await fetch("/api/tool-proxy", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ url, method: "GET" }),
            });
            if (res.ok) blob = await res.blob();
        } catch { /* proxy also failed */ }
    }

    if (blob) {
        await downloadFile(blob, filename);
    } else {
        const a = document.createElement("a");
        a.href = url;
        a.target = "_blank";
        a.rel = "noopener";
        document.body.appendChild(a);
        a.click();
        a.remove();
    }
}
