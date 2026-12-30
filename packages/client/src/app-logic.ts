/** UI-framework-independent client logic shared by web, mobile and desktop clients. */
import type { Action } from '@fh/core';
import type { Branch, ClanMe, TreeEdge, TreeNode } from '@fh/contracts';
import type { KeyValueStore } from './platform.js';

/**
 * Permission hints for the UI (show or hide controls). Never a security control: the server
 * re-checks every request.
 */
export function permissionView(info: ClanMe, branches: Branch[], clanLabel = 'Toàn dòng họ') {
  const p = info.permissions;
  const can = (action: Action | string, branchId?: string | null) =>
    branchId === undefined
      ? p.clan.includes(action as Action) || Object.values(p.branches).some(a => a.includes(action as Action))
      : branchId === null ? p.clan.includes(action as Action) : (p.branches[branchId] ?? []).includes(action as Action);
  const branchName = (id: string | null) => (id ? branches.find(b => b.id === id)?.name ?? '?' : clanLabel);
  return { can, branchName };
}

/**
 * Remember an invitation while the user logs in or registers, then continue it. Uses session storage
 * (cleared when the session ends) because the token is a bearer secret.
 */
export function pendingInvitation(store: KeyValueStore, key = 'fh_pending_invite') {
  return {
    remember: (token: string) => store.set(key, token),
    async take(): Promise<string | null> {
      const t = await store.get(key);
      if (t) await store.remove(key);
      return t;
    },
  };
}

export const TREE_LAYOUT = { nodeWidth: 170, nodeHeight: 54, gapX: 24, gapY: 70, top: 20 } as const;

export interface LaidOutNode extends TreeNode { row: number; x: number; y: number }

/**
 * Generational layout of an ancestor + descendant projection around a root person: ancestors in rows
 * above (negative), descendants below. A node reachable by several paths appears once.
 * Pure geometry, usable by SVG (web), react-native-svg (mobile) or canvas (desktop).
 */
export function layoutTree(up: { nodes: TreeNode[]; edges: TreeEdge[] }, down: { nodes: TreeNode[]; edges: TreeEdge[] },
  compare: (a: string, b: string) => number = (a, b) => a.localeCompare(b, 'vi'), L = TREE_LAYOUT) {
  const byId = new Map<string, TreeNode & { row: number }>();
  for (const n of up.nodes) byId.set(n.id, { ...n, row: -n.generation });
  for (const n of down.nodes) if (!byId.has(n.id)) byId.set(n.id, { ...n, row: n.generation });
  const edges = [...up.edges, ...down.edges].filter((e, i, all) => all.findIndex(x => x.parentId === e.parentId && x.childId === e.childId) === i);
  const rows = new Map<number, Array<TreeNode & { row: number }>>();
  for (const n of byId.values()) rows.set(n.row, [...(rows.get(n.row) ?? []), n]);
  if (!rows.size) return { nodes: [] as LaidOutNode[], edges, width: 0, height: 0 };
  const minRow = Math.min(...rows.keys()), maxRow = Math.max(...rows.keys());
  const widest = Math.max(...[...rows.values()].map(r => r.length));
  const width = widest * (L.nodeWidth + L.gapX) + L.gapX;
  const nodes: LaidOutNode[] = [];
  for (const [row, list] of rows) {
    list.sort((a, b) => compare(a.fullName, b.fullName));
    const offset = (width - list.length * (L.nodeWidth + L.gapX) + L.gapX) / 2;
    list.forEach((n, i) => nodes.push({ ...n, x: offset + i * (L.nodeWidth + L.gapX), y: (row - minRow) * (L.nodeHeight + L.gapY) + L.top }));
  }
  return { nodes, edges, width, height: (maxRow - minRow + 1) * (L.nodeHeight + L.gapY) + L.top };
}

/** Major-version compatibility check against GET /meta. */
export function isCompatible(meta: { apiVersion: string; minClientApiVersion: string }, clientApiVersion: string): boolean {
  const major = (v: string) => Number(v.split('.')[0]);
  return major(clientApiVersion) >= major(meta.minClientApiVersion) && major(clientApiVersion) <= major(meta.apiVersion);
}
