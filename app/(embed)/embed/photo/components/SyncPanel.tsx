"use client";

import { useState } from "react";
import type { SyncStatus } from "../useSync";

/** 跨裝置同步：開啟（輸入密語）、狀態、立即同步、關閉 */
export function SyncPanel({
  enabled,
  status,
  onEnable,
  onDisable,
  onSyncNow,
}: {
  enabled: boolean;
  status: SyncStatus;
  onEnable: (pass: string) => Promise<string | null>;
  onDisable: () => void;
  onSyncNow: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [pass, setPass] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  if (!enabled) {
    return (
      <div className="rounded-lg border border-neutral-200 dark:border-neutral-800 px-3 py-2.5 text-sm space-y-2">
        <div className="flex items-center gap-2">
          <span>☁️ 跨裝置同步：關閉</span>
          <span className="flex-1" />
          {!open && (
            <button
              type="button"
              onClick={() => setOpen(true)}
              className="rounded-md bg-sky-600 text-white px-3 py-1 text-xs font-medium hover:bg-sky-700"
            >
              開啟同步
            </button>
          )}
        </div>
        {status.message && <p className="text-xs text-amber-700 dark:text-amber-400">{status.message}</p>}
        {open && (
          <form
            className="space-y-2"
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              setErr(null);
              const error = await onEnable(pass);
              setBusy(false);
              if (error) setErr(error);
              else {
                setOpen(false);
                setPass("");
              }
            }}
          >
            <p className="text-xs text-neutral-500">
              輸入同步密語（Vercel 環境變數 SYNC_PASSPHRASE）。手機和電腦都輸入同一組，照片、分組、上架資料就會自動同步；這台裝置原有的資料會和雲端合併，不會被蓋掉。
            </p>
            <div className="flex gap-2">
              <input
                type="password"
                value={pass}
                onChange={(e) => setPass(e.target.value)}
                placeholder="同步密語"
                autoComplete="current-password"
                className="flex-1 rounded-md border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 px-2.5 py-1.5 text-sm"
              />
              <button
                type="submit"
                disabled={busy || !pass.trim()}
                className="rounded-md bg-sky-600 text-white px-3 py-1.5 text-sm font-medium disabled:opacity-50"
              >
                {busy ? "確認中…" : "開啟"}
              </button>
              <button type="button" onClick={() => setOpen(false)} className="text-xs text-neutral-500 underline">
                取消
              </button>
            </div>
            {err && <p className="text-xs text-red-600">{err}</p>}
          </form>
        )}
      </div>
    );
  }

  const time = status.lastSyncAt
    ? new Date(status.lastSyncAt).toLocaleTimeString("zh-TW", { hour: "2-digit", minute: "2-digit" })
    : null;

  return (
    <div
      className={`rounded-lg border px-3 py-2 text-sm flex flex-wrap items-center gap-x-3 gap-y-1 ${
        status.phase === "error"
          ? "border-red-300 bg-red-50 dark:border-red-900 dark:bg-red-950/30"
          : "border-sky-200 bg-sky-50 dark:border-sky-900 dark:bg-sky-950/30"
      }`}
    >
      <span className="font-medium">☁️ 同步</span>
      <span className="text-xs text-neutral-600 dark:text-neutral-400 flex-1 min-w-0">
        {status.phase === "syncing"
          ? status.message ?? "同步中…"
          : status.phase === "error"
          ? <span className="text-red-700 dark:text-red-400">{status.message}</span>
          : time
          ? `已同步 ${time}`
          : "已開啟"}
        {status.phase === "idle" && !!status.waiting && (
          <span className="text-amber-700 dark:text-amber-400">
            {" "}· {status.waiting} 張照片等其他裝置上傳完再下載
          </span>
        )}
      </span>
      <button
        type="button"
        onClick={onSyncNow}
        disabled={status.phase === "syncing"}
        className="text-xs text-sky-700 dark:text-sky-300 underline disabled:opacity-50"
      >
        立即同步
      </button>
      <button
        type="button"
        onClick={() => {
          if (window.confirm("關閉這台裝置的同步？\n這台和雲端的資料都會保留，之後再開啟會重新合併。")) onDisable();
        }}
        className="text-xs text-neutral-500 underline"
      >
        關閉
      </button>
    </div>
  );
}
