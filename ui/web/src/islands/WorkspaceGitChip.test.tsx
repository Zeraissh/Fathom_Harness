// @vitest-environment jsdom
import { act, fireEvent, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// @ts-expect-error legacy JS module without .d.ts
import * as githubPrMod from "../../../public/features/github-pr.js";
// @ts-expect-error legacy JS module without .d.ts
import * as workspaceGitMod from "../../../public/features/workspace-git.js";
import { initWorkspaceGitChipIsland, type WorkspaceGitChipIslandApi } from "../islands";
import type { WorkspaceGitChipLogic } from "./WorkspaceGitChip";

function makeLogic(): WorkspaceGitChipLogic {
  return {
    ...(workspaceGitMod as unknown as WorkspaceGitChipLogic),
    ...(githubPrMod as unknown as Partial<WorkspaceGitChipLogic>),
  };
}

describe("WorkspaceGitChip React 19 Island (Phase 3 Wave 3-C)", () => {
  let api: WorkspaceGitChipIslandApi | null = null;
  let root: HTMLElement;

  beforeEach(() => {
    document.body.innerHTML = `
      <div id="workspace-git-chip" hidden>
        <button id="workspace-git-trigger" type="button">
          <span id="workspace-git-trigger-text"></span>
        </button>
        <div id="workspace-git-menu" hidden></div>
      </div>
    `;
    root = document.getElementById("workspace-git-chip")!;
  });

  afterEach(() => {
    if (api) {
      act(() => {
        api?.unmount();
      });
      api = null;
    }
  });

  it("refreshes git status, opens PR form + branch list, and creates PR cleanly", async () => {
    const onAnnounce = vi.fn();
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.startsWith("/api/workspace/git?")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            present: true,
            branch: "feat/ui",
            dirty: true,
            branches: ["main", "feat/ui"],
            github: { owner: "Zeraissh", repo: "Fathom_Harness" },
          }),
        } as unknown as Response;
      }
      if (url.startsWith("/api/workspace/git/pr?") && (!init?.method || init.method === "GET")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            ready: true,
            head: "feat/ui",
            base: "main",
            defaultTitle: "feat(ui): react 19",
          }),
        } as unknown as Response;
      }
      if (url === "/api/workspace/git/pr" && init?.method === "POST") {
        return {
          ok: true,
          status: 200,
          json: async () => ({ url: "https://github.com/Zeraissh/Fathom_Harness/pull/42" }),
        } as unknown as Response;
      }
      return { ok: false, status: 404, json: async () => ({}) } as unknown as Response;
    });

    act(() => {
      api = initWorkspaceGitChipIsland(
        root,
        {
          getWorkdir: () => "/repo",
          onAnnounce,
          fetch: fetchMock,
        },
        makeLogic(),
      );
    });

    await act(async () => {
      await api!.refresh();
    });

    expect(root.hidden).toBe(false);
    expect(document.getElementById("workspace-git-trigger-text")?.textContent).toBe("feat/ui *");

    // Open menu -> loads PR ready state and renders form + branches
    fireEvent.click(document.getElementById("workspace-git-trigger")!);
    await waitFor(() => {
      expect(root.querySelector(".git-pr-route")?.textContent).toContain("feat/ui");
      expect(root.querySelectorAll(".git-option")).toHaveLength(2);
    });

    // Submit PR form -> renders opened PR link
    const form = root.querySelector('[data-github-pr="form"]') as HTMLFormElement;
    fireEvent.submit(form);
    await waitFor(() => {
      const link = root.querySelector(".git-pr-opened") as HTMLAnchorElement;
      expect(link?.href).toBe("https://github.com/Zeraissh/Fathom_Harness/pull/42");
    });
    expect(onAnnounce).toHaveBeenCalledWith("https://github.com/Zeraissh/Fathom_Harness/pull/42");
  });

  it("shows dirty worktree prompt when checkout returns dirty_worktree", async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.startsWith("/api/workspace/git?")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            present: true,
            branch: "main",
            dirty: true,
            branches: ["main", "dev"],
          }),
        } as unknown as Response;
      }
      if (url === "/api/workspace/git/checkout" && init?.method === "POST") {
        const body = JSON.parse(String(init.body));
        if (!body.dirtyAction) {
          return {
            ok: false,
            status: 409,
            json: async () => ({ code: "dirty_worktree" }),
          } as unknown as Response;
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({
            present: true,
            branch: "dev",
            dirty: false,
            branches: ["main", "dev"],
          }),
        } as unknown as Response;
      }
      return { ok: true, status: 200, json: async () => ({}) } as unknown as Response;
    });

    act(() => {
      api = initWorkspaceGitChipIsland(
        root,
        { getWorkdir: () => "/repo", fetch: fetchMock },
        makeLogic(),
      );
    });

    await act(async () => {
      await api!.refresh();
    });

    fireEvent.click(document.getElementById("workspace-git-trigger")!);
    const devBtn = root.querySelector('.git-option[data-branch="dev"]')!;
    fireEvent.click(devBtn);

    await waitFor(() => {
      expect(root.querySelector(".git-dirty-title")?.textContent).toBe("有未提交的改动");
    });

    fireEvent.click(root.querySelector('[data-dirty-action="stash"]')!);
    await waitFor(() => {
      expect(document.getElementById("workspace-git-trigger-text")?.textContent).toBe("dev");
    });
  });
});
