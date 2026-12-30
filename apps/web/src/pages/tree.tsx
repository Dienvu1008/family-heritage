import { useState } from 'react';
import { get } from '../api';
import { SUBTYPE_LABEL } from '../labels';
import { go, href } from '../router';
import { Empty, ErrorBox, useLoad } from '../ui';
import { useClan } from './clan';

interface Node { id: string; fullName: string; generation: number; sex: string; isDeceased: boolean | null }
interface Edge { parentId: string; childId: string; subtype: string; certainty: string }

const W = 170, H = 54, GX = 24, GY = 70;

/**
 * Tree view = projection of the relationship graph around one person: ancestors above, descendants below.
 * Nodes appear once even when reachable by several paths (e.g. cousin marriages); dashed lines mark
 * non-biological or uncertain links.
 */
export function TreePage({ personId }: { personId?: string }) {
  const { clanId, base } = useClan();
  const [q, setQ] = useState('');
  const [depth, setDepth] = useState(4);
  const search = useLoad(() => get<any[]>(`/clans/${clanId}/persons?q=${encodeURIComponent(q)}&limit=20`), [q]);
  const data = useLoad(async () => {
    if (!personId) return null;
    const [up, down] = await Promise.all([
      get<{ nodes: Node[]; edges: Edge[] }>(`/clans/${clanId}/persons/${personId}/ancestors?depth=${depth}`),
      get<{ nodes: Node[]; edges: Edge[] }>(`/clans/${clanId}/persons/${personId}/descendants?depth=${depth}`),
    ]);
    const nodes = new Map<string, Node & { row: number }>();
    for (const n of up.nodes) nodes.set(n.id, { ...n, row: -n.generation });
    for (const n of down.nodes) if (!nodes.has(n.id)) nodes.set(n.id, { ...n, row: n.generation });
    const edges = [...up.edges, ...down.edges].filter((e, i, all) => all.findIndex(x => x.parentId === e.parentId && x.childId === e.childId) === i);
    return { nodes: [...nodes.values()], edges };
  }, [personId, depth]);

  const layout = (() => {
    if (!data.data) return null;
    const rows = new Map<number, Array<Node & { row: number }>>();
    for (const n of data.data.nodes) rows.set(n.row, [...(rows.get(n.row) ?? []), n]);
    const minRow = Math.min(...rows.keys()), maxRow = Math.max(...rows.keys());
    const widest = Math.max(...[...rows.values()].map(r => r.length));
    const width = widest * (W + GX) + GX;
    const pos = new Map<string, { x: number; y: number }>();
    for (const [row, list] of rows) {
      list.sort((a, b) => a.fullName.localeCompare(b.fullName, 'vi'));
      const offset = (width - list.length * (W + GX) + GX) / 2;
      list.forEach((n, i) => pos.set(n.id, { x: offset + i * (W + GX), y: (row - minRow) * (H + GY) + 20 }));
    }
    return { pos, width, height: (maxRow - minRow + 1) * (H + GY) + 20 };
  })();

  return (
    <>
      <h1>Cây gia phả</h1>
      <div className="grid2">
        <div><label htmlFor="tq">Chọn người ở trung tâm</label>
          <input id="tq" type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="Tìm tên…" />
          <select aria-label="Kết quả" value={personId ?? ''} onChange={e => go(`${base}/tree/${e.target.value}`)}>
            <option value="">-- chọn --</option>
            {search.data?.map(p => <option key={p.id} value={p.id}>{p.fullName}</option>)}
          </select></div>
        <div><label htmlFor="dp">Số đời hiển thị mỗi phía</label>
          <input id="dp" type="number" min={1} max={30} value={depth} onChange={e => setDepth(Math.max(1, Math.min(30, Number(e.target.value))))} /></div>
      </div>
      <ErrorBox error={data.error} />
      {!personId && <Empty>Chọn một người để xem tổ tiên phía trên và con cháu phía dưới.</Empty>}
      {layout && data.data && (
        <div className="tree" style={{ marginTop: '1rem' }}>
          <svg width={layout.width} height={layout.height} role="img" aria-label="Sơ đồ gia phả">
            {data.data.edges.map(e => {
              const a = layout.pos.get(e.parentId), b = layout.pos.get(e.childId);
              if (!a || !b) return null;
              const dashed = e.subtype !== 'BIOLOGICAL' || e.certainty === 'UNCERTAIN' || e.certainty === 'DISPUTED';
              return (
                <path key={e.parentId + e.childId} d={`M${a.x + W / 2},${a.y + H} C${a.x + W / 2},${a.y + H + GY / 2} ${b.x + W / 2},${b.y - GY / 2} ${b.x + W / 2},${b.y}`}
                  fill="none" stroke={dashed ? '#8a5a00' : '#5c534d'} strokeWidth={2} strokeDasharray={dashed ? '6 4' : undefined}>
                  <title>{SUBTYPE_LABEL[e.subtype]}{e.certainty !== 'REPORTED' ? ` · ${e.certainty}` : ''}</title>
                </path>
              );
            })}
            {data.data.nodes.map(n => {
              const p = layout.pos.get(n.id)!;
              const root = n.id === personId;
              return (
                <a key={n.id} href={href(`${base}/person/${n.id}`)}>
                  <rect x={p.x} y={p.y} width={W} height={H} rx={8} fill={root ? '#7a2e1d' : n.sex === 'FEMALE' ? '#fbeef0' : n.sex === 'MALE' ? '#eef3fb' : '#f3f0ea'}
                    stroke="#7a2e1d" strokeWidth={root ? 3 : 1} />
                  <text x={p.x + W / 2} y={p.y + 24} textAnchor="middle" fill={root ? '#fff' : '#1f1a17'} fontWeight={700}>
                    {n.fullName.length > 20 ? n.fullName.slice(0, 19) + '…' : n.fullName}</text>
                  <text x={p.x + W / 2} y={p.y + 43} textAnchor="middle" fill={root ? '#fff' : '#5c534d'} fontSize={12}>
                    {n.isDeceased ? 'đã mất' : ''}</text>
                </a>
              );
            })}
          </svg>
        </div>
      )}
      <p className="hint">Nét đứt: quan hệ nuôi, kế, chưa chắc chắn hoặc có tranh chấp.</p>
    </>
  );
}
