export async function safeResponseJson(response: Response): Promise<any> {
    const text = await response.text();
    try {
        return JSON.parse(text);
    } catch {
        throw new Error(`响应不是 JSON：${text.slice(0, 120)}`);
    }
}
