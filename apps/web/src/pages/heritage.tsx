import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import { client, del, get, patch, post, put } from '../api';
import { platform } from '../platform';
import type { PickedFile } from '@fh/client';
import { href } from '../router';
import { Badge, Confirm, Empty, ErrorBox, useAction, useLoad, F } from '../ui';
import { useClan } from './clan';
import { BranchSelect } from './persons';
import { useMe } from '../App';

// ---- Memorials -----------------------------------------------------------------
export function Memorials() {
  const { clanId, base } = useClan();
  const [days, setDays] = useState(60);
  const list = useLoad(() => get<any[]>(`/clans/${clanId}/memorials/upcoming?days=${days}`), [days]);
  const rem = useLoad(() => get<any>(`/clans/${clanId}/reminders`), []);
  const a = useAction();
  return (
    <>
      <h1>Ngày giỗ sắp tới</h1>
      <div className="row">
        <label htmlFor="days" style={{ margin: 0 }}>Trong</label>
        <select id="days" style={{ width: 'auto' }} value={days} onChange={e => setDays(Number(e.target.value))}>
          {[30, 60, 90, 180, 365].map(d => <option key={d} value={d}>{d} ngày</option>)}
        </select>
      </div>
      <ErrorBox error={list.error} />
      {list.data?.length === 0 && <Empty>Không có ngày giỗ nào trong khoảng này. Ngày giỗ được thêm ở trang của từng người.</Empty>}
      <table><tbody>
        {list.data?.map(m => (
          <tr key={m.memorialId + m.solarDate}>
            <td><strong>{m.solarDate.split('-').reverse().join('/')}</strong><div className="hint">{m.daysUntil === 0 ? 'Hôm nay' : `còn ${m.daysUntil} ngày`}</div></td>
            <td>{m.lunar.day}/{m.lunar.month}{m.lunar.leap ? ' nhuận' : ''} âm lịch
              {m.adjustment !== 'NONE' && <div className="hint">Đã điều chỉnh theo quy ước (tháng nhuận / tháng thiếu)</div>}</td>
            <td><a href={href(`${base}/person/${m.personId}`)}>{m.personName}</a></td>
          </tr>
        ))}
      </tbody></table>
      {rem.data && (
        <div className="card" style={{ marginTop: '1rem' }}>
          <h2>Nhắc qua email</h2>
          <label style={{ display: 'flex', alignItems: 'center', fontWeight: 400 }}>
            <input type="checkbox" checked={rem.data.enabled} onChange={e => a.run(async () => { await put(`/clans/${clanId}/reminders`, { enabled: e.target.checked, daysBefore: rem.data.daysBefore }); rem.reload(); })} />
            Gửi email nhắc trước {rem.data.daysBefore} ngày
          </label>
          <ErrorBox error={a.error} />
        </div>
      )}
    </>
  );
}

// ---- Graves ---------------------------------------------------------------------
const VIS_LABEL: Record<string, string> = {
  RESTRICTED: 'Hạn chế: chỉ người có quyền thấy vị trí chính xác, người khác thấy vị trí gần đúng (~1 km)',
  HIDDEN: 'Ẩn: chỉ người có quyền thấy vị trí',
  MEMBERS: 'Mọi thành viên xem được vị trí chính xác',
};

function GraveMap({ graves }: { graves: any[] }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!ref.current) return;
    const located = graves.filter(g => g.location);
    const map = L.map(ref.current).setView(located[0] ? [located[0].location.latitude, located[0].location.longitude] : [16.0, 106.0], located[0] ? 12 : 5);
    // OpenStreetMap tiles: free under the OSMF tile usage policy (attribution required, no heavy use).
    // Production deployments should configure their own tile provider (docs/research/maps.md).
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; OpenStreetMap contributors' }).addTo(map);
    for (const g of located) {
      const exact = g.location.precision === 'EXACT';
      const layer = exact
        ? L.circleMarker([g.location.latitude, g.location.longitude], { radius: 8, color: '#7a2e1d' })
        : L.circle([g.location.latitude, g.location.longitude], { radius: g.location.accuracyM, color: '#8a5a00', dashArray: '6 4' });
      layer.bindTooltip(`${g.cemetery || 'Mộ'}${exact ? '' : ' (vị trí gần đúng)'}`).addTo(map);
    }
    return () => { map.remove(); };
  }, [graves]);
  return <div ref={ref} className="map" aria-label="Bản đồ mộ phần" />;
}

function GraveCard({ g }: { g: any }) {
  const { base } = useClan();
  return (
    <div className="card">
      <div className="row"><strong>{g.cemetery || 'Mộ chưa đặt tên'}</strong>
        {g.status === 'RELOCATED' && <Badge status="SUPERSEDED" />}
        {g.location?.precision === 'APPROXIMATE' && <span className="badge private" title="Bạn chỉ thấy vị trí gần đúng">Vị trí gần đúng</span>}</div>
      <div>{g.persons.map((p: any) => <a key={p.id} href={href(`${base}/person/${p.id}`)} style={{ marginRight: '.6rem' }}>{p.fullName}</a>)}</div>
      {g.address && <div>{g.address}</div>}
      {g.accessInstructions && <div className="hint">Đường đi: {g.accessInstructions}</div>}
      {g.location?.directionsUrl && <a href={g.location.directionsUrl} target="_blank" rel="noopener noreferrer">Chỉ đường</a>}
      {!g.location && <div className="hint">Không có (hoặc bạn không được xem) toạ độ.</div>}
      <div className="perm">Chế độ vị trí: {VIS_LABEL[g.locationVisibility]}</div>
    </div>
  );
}

export function GraveList({ personId }: { personId: string }) {
  const { clanId } = useClan();
  const list = useLoad(() => get<any[]>(`/clans/${clanId}/persons/${personId}/graves`), [personId]);
  return (
    <div className="card"><h2>Mộ phần</h2>
      {list.data?.length === 0 && <p className="muted">Chưa có thông tin mộ phần.</p>}
      {list.data?.map(g => <GraveCard key={g.id} g={g} />)}
    </div>
  );
}

export function Graves() {
  const { clanId, can } = useClan();
  const list = useLoad(() => get<any[]>(`/clans/${clanId}/graves`), []);
  const [f, setF] = useState({ cemetery: '', address: '', latitude: '', longitude: '', accuracyM: '', locationVisibility: 'RESTRICTED', accessInstructions: '', branchId: null as string | null, personIds: [] as string[] });
  const [q, setQ] = useState('');
  const found = useLoad(() => (q ? get<any[]>(`/clans/${clanId}/persons?q=${encodeURIComponent(q)}&limit=10`) : Promise.resolve([])), [q]);
  const a = useAction();
  const locate = () => a.run(async () => {
    const pos = await platform.geolocation!.current({ highAccuracy: true });
    setF(x => ({ ...x, latitude: pos.latitude.toFixed(6), longitude: pos.longitude.toFixed(6), accuracyM: String(Math.round(pos.accuracyM)) }));
  });
  return (
    <>
      <h1>Mộ phần</h1>
      <ErrorBox error={list.error} />
      {list.data && <GraveMap graves={list.data} />}
      {list.data?.length === 0 && <Empty>Chưa có mộ phần nào.</Empty>}
      {list.data?.map(g => <GraveCard key={g.id} g={g} />)}
      {can('person.edit') && (
        <form className="card" onSubmit={async e => {
          e.preventDefault();
          const ok = await a.run(() => post(`/clans/${clanId}/graves`, {
            ...f, latitude: f.latitude ? Number(f.latitude) : null, longitude: f.longitude ? Number(f.longitude) : null, accuracyM: f.accuracyM ? Number(f.accuracyM) : null,
          }));
          if (ok) { setF({ ...f, cemetery: '', address: '', latitude: '', longitude: '', accuracyM: '', accessInstructions: '', personIds: [] }); list.reload(); }
        }}>
          <h2>Thêm mộ phần</h2>
          <div className="grid2">
            <div><F label={<>Nghĩa trang / khu mộ</>}><input value={f.cemetery} onChange={e => setF({ ...f, cemetery: e.target.value })} /></F></div>
            <div><F label={<>Địa chỉ</>}><input value={f.address} onChange={e => setF({ ...f, address: e.target.value })} /></F></div>
            <div><F label={<>Vĩ độ</>}><input inputMode="decimal" value={f.latitude} onChange={e => setF({ ...f, latitude: e.target.value })} /></F></div>
            <div><F label={<>Kinh độ</>}><input inputMode="decimal" value={f.longitude} onChange={e => setF({ ...f, longitude: e.target.value })} /></F></div>
          </div>
          {platform.geolocation && <button type="button" className="secondary" style={{ marginTop: '.5rem' }} onClick={locate}>📍 Lấy vị trí hiện tại (khi đang đứng tại mộ)</button>}
          <F label={<>Ai được xem vị trí?</>}>
          <select value={f.locationVisibility} onChange={e => setF({ ...f, locationVisibility: e.target.value })}>
            {Object.entries(VIS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select></F>
          <F label={<>Hướng dẫn đường đi</>}><textarea value={f.accessInstructions} onChange={e => setF({ ...f, accessInstructions: e.target.value })} /></F>
          <F label={<>Thuộc chi</>}><BranchSelect value={f.branchId} onChange={v => setF({ ...f, branchId: v })} action="person.edit" /></F>
          <F label={<>Người an táng tại đây</>}>
          <input type="search" placeholder="Tìm tên…" value={q} onChange={e => setQ(e.target.value)} /></F>
          {found.data?.filter(p => !p.private).map(p => (
            <label key={p.id} style={{ display: 'flex', alignItems: 'center', fontWeight: 400 }}>
              <input type="checkbox" checked={f.personIds.includes(p.id)} onChange={e => setF({ ...f, personIds: e.target.checked ? [...f.personIds, p.id] : f.personIds.filter(x => x !== p.id) })} />
              {p.fullName}</label>
          ))}
          <ErrorBox error={a.error} />
          <button style={{ marginTop: '.8rem' }} disabled={a.busy}>Lưu</button>
        </form>
      )}
    </>
  );
}

// ---- Media ------------------------------------------------------------------------
function MediaGrid({ items, onDelete }: { items: any[]; onDelete?: (m: any) => void }) {
  return (
    <div className="grid2">
      {items.map(m => (
        <figure key={m.id} className="card" style={{ margin: 0 }}>
          {m.kind === 'IMAGE' && m.mime !== 'image/heic' ? <img src={m.contentUrl} alt={m.title || m.originalName} style={{ maxWidth: '100%', borderRadius: 6 }} loading="lazy" />
            : m.kind === 'AUDIO' ? <audio controls src={m.contentUrl} style={{ width: '100%' }} />
            : m.kind === 'VIDEO' ? <video controls src={m.contentUrl} style={{ width: '100%' }} />
            : <a href={m.contentUrl}>📄 Tải xuống {m.originalName || 'tài liệu'}</a>}
          <figcaption><strong>{m.title || m.originalName}</strong> {m.visibility === 'PERSONAL' && <Badge status="PERSONAL" />}
            {m.description && <div className="hint">{m.description}</div>}</figcaption>
          {onDelete && <button className="secondary" onClick={() => onDelete(m)}>Gỡ bỏ</button>}
        </figure>
      ))}
    </div>
  );
}

function Upload({ personId, onDone }: { personId?: string; onDone: () => void }) {
  const { clanId } = useClan();
  const [file, setFile] = useState<PickedFile | null>(null);
  const [title, setTitle] = useState(''); const [visibility, setVisibility] = useState('SHARED');
  const a = useAction();
  if (!platform.media) return null;
  return (
    <form className="row" onSubmit={async e => {
      e.preventDefault(); if (!file) return;
      const meta = { title, filename: file.name, visibility: visibility as 'SHARED' | 'PERSONAL', ...(personId ? { personId } : {}) };
      if (await a.run(() => client.media.upload(clanId, file.data, meta))) { setFile(null); setTitle(''); onDone(); }
    }}>
      <button type="button" className="secondary" onClick={async () => setFile(await platform.media!.pickFile(['image', 'document', 'audio', 'video']))}>
        {file ? `📎 ${file.name}` : 'Chọn tệp…'}</button>
      <input placeholder="Tiêu đề" aria-label="Tiêu đề" value={title} onChange={e => setTitle(e.target.value)} style={{ maxWidth: 260 }} />
      <select aria-label="Ai được xem" value={visibility} onChange={e => setVisibility(e.target.value)} style={{ maxWidth: 220 }}>
        <option value="SHARED">Chia sẻ</option><option value="PERSONAL">Riêng tư</option>
      </select>
      <button disabled={!file || a.busy}>{a.busy ? 'Đang tải lên…' : 'Tải lên'}</button>
      <ErrorBox error={a.error} />
    </form>
  );
}

export function Media() {
  const { clanId } = useClan();
  const list = useLoad(() => get<any[]>(`/clans/${clanId}/media`), []);
  const [del_, setDel] = useState<any>(null);
  const a = useAction();
  return (
    <>
      <h1>Tư liệu: ảnh, giấy tờ, ghi âm</h1>
      <Upload onDone={list.reload} />
      <ErrorBox error={list.error || a.error} />
      {list.data?.length === 0 && <Empty>Chưa có tư liệu. Hãy tải lên ảnh cũ, trang gia phả chép tay hay bản ghi âm lời kể của ông bà.</Empty>}
      {list.data && <MediaGrid items={list.data} onDelete={setDel} />}
      <Confirm open={!!del_} danger title="Gỡ bỏ tư liệu?" confirmLabel="Gỡ bỏ" onCancel={() => setDel(null)}
        onConfirm={async () => { const m = del_; setDel(null); if (await a.run(() => del(`/clans/${clanId}/media/${m.id}`))) list.reload(); }}>
        <p>Tư liệu sẽ không còn hiển thị. Bản lưu trữ vẫn được giữ trong sao lưu theo chính sách lưu trữ.</p>
      </Confirm>
    </>
  );
}

export function PersonMedia({ person }: { person: any }) {
  const { clanId, can } = useClan();
  const list = useLoad(() => get<any[]>(`/clans/${clanId}/media?personId=${person.id}`), [person.id]);
  return (
    <div className="card"><h2>Ảnh và tư liệu</h2>
      {list.data?.length === 0 && <p className="muted">Chưa có tư liệu.</p>}
      {list.data && <MediaGrid items={list.data} />}
      {(person.private || can('media.upload', person.branchId)) && <Upload personId={person.id} onDone={list.reload} />}
    </div>
  );
}

// ---- Notes (personal workspace) ---------------------------------------------------------
export function Notes() {
  const { clanId, base } = useClan();
  const list = useLoad(() => get<any[]>(`/clans/${clanId}/notes`), []);
  const [body, setBody] = useState('');
  const a = useAction();
  return (
    <>
      <h1>Sổ tay riêng</h1>
      <p className="muted"><Badge status="PRIVATE" /> Ghi chú ở đây chỉ mình bạn thấy, kể cả quản trị viên cũng không xem được. Chúng không xuất hiện trong tìm kiếm, xuất dữ liệu hay nhật ký.</p>
      <form onSubmit={async e => { e.preventDefault(); if (await a.run(() => post(`/clans/${clanId}/notes`, { body }))) { setBody(''); list.reload(); } }}>
        <textarea aria-label="Ghi chú mới" value={body} onChange={e => setBody(e.target.value)} required />
        <button style={{ marginTop: '.5rem' }} disabled={a.busy}>Lưu ghi chú</button>
      </form>
      <ErrorBox error={a.error || list.error} />
      <ul className="list">
        {list.data?.map(n => (
          <li key={n.id}>
            <div style={{ whiteSpace: 'pre-wrap' }}>{n.body}</div>
            <div className="hint">{new Date(n.updatedAt).toLocaleString('vi-VN')} {n.personId && <a href={href(`${base}/person/${n.personId}`)}>· xem người</a>} <Badge status={n.visibility} /></div>
            <button className="secondary" onClick={() => a.run(async () => { await del(`/clans/${clanId}/notes/${n.id}`); list.reload(); })}>Xoá</button>
          </li>
        ))}
      </ul>
    </>
  );
}

export function PersonNotes({ person }: { person: any }) {
  const { clanId, can } = useClan();
  const list = useLoad(() => get<any[]>(`/clans/${clanId}/persons/${person.id}/notes`), [person.id]);
  const [body, setBody] = useState(''); const [vis, setVis] = useState('PRIVATE');
  const [editing, setEditing] = useState<{ id: string; body: string } | null>(null);
  const { me } = useMe();
  const a = useAction();
  return (
    <div className="card"><h2>Ghi chú</h2>
      <ul className="list">
        {list.data?.map(n => (
          <li key={n.id}>
            {editing?.id === n.id
              ? <form onSubmit={async e => { e.preventDefault(); if (await a.run(() => patch(`/clans/${clanId}/notes/${n.id}`, { body: editing!.body }))) { setEditing(null); list.reload(); } }}>
                  <textarea value={editing!.body} onChange={e => setEditing({ id: n.id, body: e.target.value })} /><button>Lưu</button></form>
              : <div style={{ whiteSpace: 'pre-wrap' }}>{n.body}</div>}
            <div className="hint">{n.ownerName} <Badge status={n.visibility} />
              {n.ownerId === me?.id && editing?.id !== n.id && <button className="secondary" onClick={() => setEditing({ id: n.id, body: n.body })}>Sửa</button>}</div>
          </li>
        ))}
      </ul>
      <form onSubmit={async e => { e.preventDefault(); if (await a.run(() => post(`/clans/${clanId}/notes`, { body, personId: person.id, visibility: vis }))) { setBody(''); list.reload(); } }}>
        <textarea aria-label="Ghi chú" value={body} onChange={e => setBody(e.target.value)} required />
        <div className="row" style={{ marginTop: '.5rem' }}>
          <select aria-label="Ai được xem ghi chú" value={vis} onChange={e => setVis(e.target.value)} style={{ maxWidth: 320 }}>
            <option value="PRIVATE">Riêng tư - chỉ mình tôi</option>
            {!person.private && can('claim.submit', person.branchId) && <option value="SHARED">Chia sẻ với người xem được hồ sơ này</option>}
          </select>
          <button disabled={a.busy}>Thêm ghi chú</button>
        </div>
      </form>
      <ErrorBox error={a.error} />
    </div>
  );
}
