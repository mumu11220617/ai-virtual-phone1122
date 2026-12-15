#!/usr/bin/env node
// 把 float 站点静态导出，塞进安卓壳的 assets/www 里。
//
// 为什么需要这个脚本：`output: "export"` 不支持这两种东西，得先挪开：
//   - app/api/**           （61 个 route.ts，全是服务端接口）
//   - middleware.ts        （账号门禁用的）
//   - app/shortcut-run、app/personal-shortcut-run、app/manifest.webmanifest（也是 route.ts）
// 挪开 → next build → 导出 → 立刻挪回来（try/finally，中途失败也会还原）。
//
// 用法：
//   node scripts/build-apk-web.mjs              # 导出到 android-apk/app/src/main/assets/www
//   node scripts/build-apk-web.mjs --out=x      # 自定义输出目录
//
// 注意：public/models（89MB 的 3D 模型）不进包，外壳用不到 world-builder。
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, renameSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const outArg = args.find((a) => a.startsWith("--out="));
const OUT_DIR = outArg
  ? path.resolve(ROOT, outArg.slice("--out=".length))
  : path.join(ROOT, "android-apk", "app", "src", "main", "assets", "www");

const STASH = path.join(ROOT, ".apk-stash");
const STASH_ITEMS = [
  "app/api",
  "middleware.ts",
  "app/shortcut-run",
  "app/personal-shortcut-run",
  "app/manifest.webmanifest",
];

function log(...a) { console.log("[apk-web]", ...a); }

function move(src, dst) {
  mkdirSync(path.dirname(dst), { recursive: true });
  renameSync(src, dst);
}

let stashed = [];
try {
  rmSync(STASH, { recursive: true, force: true });
  mkdirSync(STASH, { recursive: true });
  for (const rel of STASH_ITEMS) {
    const abs = path.join(ROOT, rel);
    if (!existsSync(abs)) continue;
    move(abs, path.join(STASH, rel));
    stashed.push(rel);
  }
  log(`已挪开 ${stashed.length} 项（静态导出不支持的服务端文件）`);

  const res = spawnSync(
    process.execPath,
    [path.join(ROOT, "node_modules", "next", "dist", "bin", "next"), "build"],
    {
      cwd: ROOT,
      stdio: "inherit",
      env: { ...process.env, NEXT_STATIC_APK: "1", NEXT_PUBLIC_SELF_HOSTED_MODE: "true" },
    },
  );
  if (res.status !== 0) {
    console.error("[apk-web] next build 失败，退出码", res.status);
    process.exitCode = res.status ?? 1;
  }
} finally {
  for (const rel of stashed) {
    const from = path.join(STASH, rel);
    if (existsSync(from)) move(from, path.join(ROOT, rel));
  }
  rmSync(STASH, { recursive: true, force: true });
  log("已还原被挪开的文件");
}

if (process.exitCode) process.exit(process.exitCode);

const outDir = path.join(ROOT, "out");
if (!existsSync(outDir)) {
  console.error("[apk-web] 没找到 out/ 目录，导出可能没成功");
  process.exit(1);
}

rmSync(OUT_DIR, { recursive: true, force: true });
mkdirSync(OUT_DIR, { recursive: true });
cpSync(outDir, OUT_DIR, {
  recursive: true,
  filter: (src) => {
    const rel = path.relative(outDir, src);
    // 3D 模型不进包（world-builder 那个 App 在 APK 里用不了）
    if (rel === "models" || rel.startsWith(`models${path.sep}`)) return false;
    return true;
  },
});

// 写一个标记文件，方便壳/排查时确认包里是哪次构建
writeFileSync(
  path.join(OUT_DIR, "float-build.json"),
  JSON.stringify({ builtAt: new Date().toISOString() }, null, 2),
);

function dirSize(dir) {
  let total = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    total += entry.isDirectory() ? dirSize(p) : statSync(p).size;
  }
  return total;
}
log(`www 就绪：${OUT_DIR}`);
log(`大小 ${(dirSize(OUT_DIR) / 1024 / 1024).toFixed(1)} MB`);
