import { useState } from 'react';
import { layoutTree, TREE_LAYOUT as L } from '@fh/client';
import { client } from '../api';
import { SUBTYPE_LABEL } from '../labels';
import { go, href } from '../router';
import { Empty, ErrorBox, useLoad } from '../ui';
import { useClan } from './clan';

/**
 * Tree view = projection of the relationship graph around one person: ancestors above, descendants below.
 * Layout comes from @fh/client (shared with future native clients); this file only draws it as SVG.
 * Dashed lines mark non-biological or uncertain links.
 */
export function TreePage({ personId }: { personId?: string }) {
  const { clanId, base } = useClan();
  const [q, setQ] = useState('');
  const [depth, setDepth] = useState(4);
  const search = useLoad(() => client.persons.search(clanId, { q, limit: 20 }), [q]);
  const data = useLoad(async () => {
    if (!personId) return null;
    const [up, down] = await Promise.all([client.persons.ancestors(clanId, personId, depth), client.persons.descendants(clanId, personId, depth)]);
    return layoutTree(up, down);
  }, [personId, depth]);
  const t = data.data;
  const pos = new Map(t?.nodes.map(n => [n.id, n]) ?? []);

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
      {t && (
        <div className="tree" style={{ marginTop: '1rem' }}>
          <svg width={t.width} height={t.height} role="img" aria-label="Sơ đồ gia phả">
            {t.edges.map(e => {
              const a = pos.get(e.parentId), b = pos.get(e.childId);
              if (!a || !b) return null;
              const dashed = e.subtype !== 'BIOLOGICAL' || e.certainty === 'UNCERTAIN' || e.certainty === 'DISPUTED';
              const ax = a.x + L.nodeWidth / 2, bx = b.x + L.nodeWidth / 2;
              return (
                <path key={e.parentId + e.childId} d={`M${ax},${a.y + L.nodeHeight} C${ax},${a.y + L.nodeHeight + L.gapY / 2} ${bx},${b.y - L.gapY / 2} ${bx},${b.y}`}
                  fill="none" stroke={dashed ? '#8a5a00' : '#5c534d'} strokeWidth={2} strokeDasharray={dashed ? '6 4' : undefined}>
                  <title>{SUBTYPE_LABEL[e.subtype]}{e.certainty !== 'REPORTED' ? ` · ${e.certainty}` : ''}</title>
                </path>
              );
            })}
            {t.nodes.map(n => {
              const root = n.id === personId;
              return (
                <a key={n.id} href={href(`${base}/person/${n.id}`)}>
                  <rect x={n.x} y={n.y} width={L.nodeWidth} height={L.nodeHeight} rx={8} fill={root ? '#7a2e1d' : n.sex === 'FEMALE' ? '#fbeef0' : n.sex === 'MALE' ? '#eef3fb' : '#f3f0ea'}
                    stroke="#7a2e1d" strokeWidth={root ? 3 : 1} />
                  <text x={n.x + L.nodeWidth / 2} y={n.y + 24} textAnchor="middle" fill={root ? '#fff' : '#1f1a17'} fontWeight={700}>
                    {n.fullName.length > 20 ? n.fullName.slice(0, 19) + '…' : n.fullName}</text>
                  <text x={n.x + L.nodeWidth / 2} y={n.y + 43} textAnchor="middle" fill={root ? '#fff' : '#5c534d'} fontSize={12}>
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
