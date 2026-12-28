import { useEffect, useRef, useState } from "react";
import { App } from "@modelcontextprotocol/ext-apps";

export interface McpToolResult<T = unknown> {
  content?: Array<{ type: string; text?: string }>;
  structuredContent?: T;
  isError?: boolean;
}

interface HostContextLike {
  theme?: "light" | "dark";
  safeAreaInsets?: { top?: number; right?: number; bottom?: number; left?: number };
  styles?: { variables?: Record<string, string | undefined> };
}

function applyHostContext(ctx: HostContextLike | undefined) {
  if (!ctx) return;
  const root = document.documentElement;
  if (ctx.theme === "dark" || ctx.theme === "light") {
    root.dataset.theme = ctx.theme;
  } else if (window.matchMedia?.("(prefers-color-scheme: dark)").matches) {
    root.dataset.theme = "dark";
  }
  const vars = ctx.styles?.variables;
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      if (typeof v === "string") {
        root.style.setProperty(k.startsWith("--") ? k : `--${k}`, v);
      }
    }
  }
  const insets = ctx.safeAreaInsets;
  if (insets) {
    document.body.style.padding = `${12 + (insets.top ?? 0)}px ${12 + (insets.right ?? 0)}px ${12 + (insets.bottom ?? 0)}px ${12 + (insets.left ?? 0)}px`;
  }
}

export function parseToolPayload<T>(result: McpToolResult<T> | null): T | null {
  if (!result) return null;
  if (result.structuredContent !== undefined) return result.structuredContent;
  const text = result.content?.find((c) => c.type === "text" && typeof c.text === "string")?.text;
  if (!text) return null;
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

export function useMcpApp<TResult = unknown>(widgetName: string) {
  const appRef = useRef<App | null>(null);
  const [data, setData] = useState<TResult | null>(null);
  const [toolInput, setToolInput] = useState<Record<string, unknown> | null>(null);
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const app = new App({ name: widgetName, version: "1.0.0" }, {}, { autoResize: true });
    appRef.current = app;

    app.ontoolinput = (params) => {
      setToolInput((params as { arguments?: Record<string, unknown> })?.arguments ?? null);
    };

    app.ontoolresult = (result) => {
      const parsed = parseToolPayload<TResult>(result as McpToolResult<TResult>);
      if (parsed !== null) {
        setData(parsed);
        setError(null);
      } else if ((result as McpToolResult)?.isError) {
        const msg = (result as McpToolResult)?.content?.[0]?.text ?? "Tool error";
        setError(msg);
      }
    };

    app.onhostcontextchanged = (ctx) => {
      applyHostContext(ctx as HostContextLike);
    };

    app
      .connect()
      .then(() => {
        setConnected(true);
        const ctx = app.getHostContext() as HostContextLike | undefined;
        applyHostContext(ctx);
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : String(err));
      });
  }, [widgetName]);

  return { app: appRef.current, data, setData, toolInput, connected, error, setError };
}
