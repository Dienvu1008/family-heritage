import { useState } from 'react';
import { formatValue, FIELD_LABEL, offlineCache, SEX_LABEL } from '@fh/client';
import { client } from '../api';
import { webEncryptedStore } from '../offline-store';
import { href } from '../router';
import { Confirm, Empty, ErrorBox, useAction, useLoad } from '../ui';

export const offline = offlineCache(webEncryptedStore, client);

const hoursLeft = (ms: number) => Math.max(0, Math.round(ms / 3600_000));

/** Offline viewer: works without network and without signing in (data is local, encrypted, time-limited). */
export function OfflineList() {
  const list = useLoad(() => offline.list(), []);
  return (
    <main>
      <h1>Xem ngoại tuyến</h1>
      <p className="muted">Bản tải về chỉ xem được trên thiết bị này và tự xoá khi hết hạn (72 giờ), khi bạn đăng xuất, hoặc khi kết nối lại mà quyền xem đã bị thu hồi.</p>
      <ErrorBox error={list.error} />
      {list.data?.length === 0 && <Empty>Chưa có bản tải về. Khi có mạng, vào một dòng họ và chọn "Tải về để xem ngoại tuyến".</Empty>}
      <ul className="list">{list.data?.map(s => (
        <li key={s.lease.id} className="row">
          <a href={href(`/offline/${s.lease.id}`)}><strong>{s.clanName}</strong>{s.branchName ? ` · ${s.branchName}` : ''}</a>
          <span className="muted">{s.persons} người · còn {hoursLeft(s.expiresInMs)} giờ</span>
        </li>
      ))}</ul>
    </main>
  );
}

export function OfflineView({ leaseId }: { leaseId: string }) {
  const snap = useLoad(() => offline.get(leaseId), [leaseId]);
  const [q, setQ] = useState(''); const [sel, setSel] = useState<string | null>(null);
  if (snap.loading) return <main><p>Đang mở…</p></main>;
  const s = snap.data;
  if (!s) return <main><div className="error">Bản tải về đã hết hạn hoặc đã bị xoá.</div><a href={href('/offline')}>Quay lại</a></main>;
  const d = s.data;
  const name = (id: string) => d.persons.find((p: any) => p.id === id)?.fullName ?? '?';
  const shown = d.persons.filter((p: any) => p.fullName.toLowerCase().includes(q.toLowerCase())).slice(0, 200);
  const p = sel ? d.persons.find((x: any) => x.id === sel) : null;
  return (
    <main>
      <div className="ok" role="status">Đang xem bản ngoại tuyến của <strong>{d.clanName}</strong>{d.branchName ? ` · ${d.branchName}` : ''}. Chỉ có thông tin chính thức; có thể đã cũ. Hết hạn {new Date(s.lease.expiresAt).toLocaleString('vi-VN')}.</div>
      <label className="f"><span className="f-label">Tìm theo tên</span><input type="search" value={q} onChange={e => setQ(e.target.value)} /></label>
      <div className="grid2">
        <ul className="list">{shown.map((x: any) => <li key={x.id}><button className="secondary" onClick={() => setSel(x.id)}>{x.fullName}</button></li>)}</ul>
        {p && (
          <div className="card">
            <h2>{p.fullName}</h2>
            <p className="muted">{SEX_LABEL[p.sex]}{p.isDeceased ? ' · đã mất' : ''}</p>
            <table><tbody>{d.facts.filter((f: any) => f.personId === p.id).map((f: any) => (
              <tr key={f.field}><th>{FIELD_LABEL[f.field]}</th><td>{formatValue(f.field, f.value)}</td></tr>))}</tbody></table>
            <h3>Quan hệ</h3>
            <ul className="list">{d.relationships.filter((r: any) => r.personA === p.id || r.personB === p.id).map((r: any) => (
              <li key={r.id}>{r.type === 'SPOUSE' ? 'Vợ/chồng' : r.personA === p.id ? 'Con' : 'Cha/mẹ'}: <button className="secondary" onClick={() => setSel(r.personA === p.id ? r.personB : r.personA)}>{name(r.personA === p.id ? r.personB : r.personA)}</button></li>))}</ul>
            {d.memorials.filter((m: any) => m.personId === p.id).map((m: any) => <p key="m">Ngày giỗ: {m.lunarDay}/{m.lunarMonth}{m.lunarLeap ? ' nhuận' : ''} âm lịch</p>)}
            {d.graves.filter((g: any) => g.personIds.includes(p.id)).map((g: any) => (
              <div key={g.id} className="card"><strong>{g.cemetery || 'Mộ'}</strong>
                {g.location ? <div className="hint">{g.location.precision === 'EXACT' ? `${g.location.latitude}, ${g.location.longitude}` : 'Vị trí gần đúng (~1 km)'}</div> : <div className="hint">Không có toạ độ</div>}
                {g.accessInstructions && <div className="hint">Đường đi: {g.accessInstructions}</div>}</div>))}
          </div>
        )}
      </div>
    </main>
  );
}

/** In a clan (online): download a branch for offline viewing, with an explicit privacy notice. */
export function OfflineDownload({ clanId, branches }: { clanId: string; branches: Array<{ id: string; name: string }> }) {
  const [branchId, setBranchId] = useState<string>('');
  const [confirm, setConfirm] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const a = useAction();
  return (
    <div className="card">
      <h2>Tải về để xem khi không có mạng</h2>
      <p className="muted">Hữu ích khi đi thăm mộ ở nơi sóng yếu. Chỉ tải thông tin chính thức bạn được xem; không tải ghi chú, hồ sơ riêng tư hay ảnh.</p>
      <div className="row">
        <select aria-label="Chi cần tải" value={branchId} onChange={e => setBranchId(e.target.value)} style={{ maxWidth: 320 }}>
          <option value="">Toàn dòng họ</option>{branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
        </select>
        <button className="secondary" onClick={() => setConfirm(true)}>Tải về</button>
        {done && <a href={href(`/offline/${done}`)}>Mở bản tải về</a>}
      </div>
      <ErrorBox error={a.error} />
      <Confirm open={confirm} title="Tải dữ liệu về thiết bị này?" confirmLabel="Tải về" onCancel={() => setConfirm(false)}
        onConfirm={async () => { setConfirm(false); let id = ''; if (await a.run(async () => { id = (await offline.download(clanId, branchId || null)).id; })) setDone(id); }}>
        <p>Dữ liệu được mã hoá trên thiết bị và xem được trong <strong>72 giờ</strong>. Nếu quyền xem của bạn bị thu hồi trong lúc thiết bị không có mạng, dữ liệu vẫn xem được trên thiết bị này cho tới khi kết nối lại hoặc hết hạn. Đừng tải về trên máy dùng chung.</p>
      </Confirm>
    </div>
  );
}
