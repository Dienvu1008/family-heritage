import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { client, get, post } from '../api';
import { FIELD_LABEL, formatValue, ROLE_HELP, ROLE_LABEL, CONFIDENCE_LABEL } from '../labels';
import { href } from '../router';
import { Badge, Confirm, Empty, ErrorBox, useAction, useLoad, F } from '../ui';
import { useClan, type Branch } from './clan';
import { BranchSelect } from './persons';
import { platform } from '../platform';
import { GedcomImport } from './import';

// ---- Review queue ------------------------------------------------------------------------------
export function Review() {
  const { clanId, base } = useClan();
  const q = useLoad(() => get<any[]>(`/clans/${clanId}/review-queue`), []);
  const [reason, setReason] = useState<Record<string, string>>({});
  const a = useAction();
  const decide = (id: string, decision: 'APPROVE' | 'REJECT') =>
    a.run(async () => { await post(`/clans/${clanId}/claims/${id}/review`, { decision, reason: reason[id] }); q.reload(); });
  return (
    <>
      <h1>Thông tin chờ duyệt</h1>
      <p className="muted">Khi duyệt, giá trị chính thức cũ (nếu có) được đánh dấu "đã thay thế" và vẫn được lưu trong lịch sử.</p>
      <ErrorBox error={q.error || a.error} />
      {q.data?.length === 0 && <Empty>Không có gì cần duyệt.</Empty>}
      {q.data?.map(c => (
        <div className="card" key={c.id}>
          <div className="row"><a href={href(`${base}/person/${c.personId}`)}><strong>{c.personName}</strong></a>
            <span>{FIELD_LABEL[c.field]}: <strong>{formatValue(c.field, c.value)}</strong></span>
            <Badge status="PROPOSED" /><span className="hint">{CONFIDENCE_LABEL[c.confidence]}</span>
            {c.origin === 'AI' && <span className="badge uncertain">Do máy đề xuất</span>}</div>
          {c.note && <p className="hint">{c.note}</p>}
          <label htmlFor={`r-${c.id}`}>Lý do / căn cứ (bắt buộc)</label>
          <input id={`r-${c.id}`} value={reason[c.id] ?? ''} onChange={e => setReason({ ...reason, [c.id]: e.target.value })} />
          <div className="row" style={{ marginTop: '.5rem' }}>
            <button disabled={a.busy || !reason[c.id]} onClick={() => decide(c.id, 'APPROVE')}>Duyệt thành chính thức</button>
            <button className="secondary" disabled={a.busy || !reason[c.id]} onClick={() => decide(c.id, 'REJECT')}>Từ chối</button>
          </div>
        </div>
      ))}
    </>
  );
}

// ---- Admin: branches, permissions, invitations -----------------------------------------------------
function BranchTree({ branches, parent = null }: { branches: Branch[]; parent?: string | null }) {
  const kids = branches.filter(b => b.parentId === parent);
  if (!kids.length) return null;
  return <ul>{kids.map(b => <li key={b.id}>{b.name}<BranchTree branches={branches} parent={b.id} /></li>)}</ul>;
}

function RoleSelect({ value, onChange, branchId }: { value: string; onChange: (r: string) => void; branchId: string | null }) {
  return (
    <>
      <select value={value} onChange={e => onChange(e.target.value)}>
        {Object.keys(ROLE_LABEL).filter(r => r !== 'CLAN_ADMIN' || branchId === null).map(r => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
      </select>
      <div className="hint">{ROLE_HELP[value]}</div>
    </>
  );
}

function Invitations() {
  const { clanId, can, branchName } = useClan();
  const list = useLoad(() => get<any[]>(`/clans/${clanId}/invitations`), []);
  const [f, setF] = useState({ role: 'VIEWER', branchId: null as string | null, email: '', message: '' });
  const [created, setCreated] = useState<{ url: string; qr: string } | null>(null);
  const a = useAction();
  // Device contacts only help fill the form: the user picks one contact, nothing is uploaded.
  const hasContacts = !!platform.contacts;
  const pickContact = async () => { const c = await platform.contacts?.pickEmail(); if (c) setF(x => ({ ...x, email: c.email })); };
  return (
    <div className="card">
      <h2>Mời người thân</h2>
      <form onSubmit={async e => {
        e.preventDefault();
        await a.run(async () => {
          const r = await post(`/clans/${clanId}/invitations`, { ...f, email: f.email || null });
          setCreated({ url: r.url, qr: await QRCode.toDataURL(r.url, { margin: 1, width: 240 }) });
          list.reload();
        });
      }}>
        <div className="grid2">
          <div><F label={<>Vai trò</>}><RoleSelect value={f.role} onChange={role => setF({ ...f, role })} branchId={f.branchId} /></F></div>
          <div><F label={<>Phạm vi</>}><BranchSelect value={f.branchId} onChange={v => setF({ ...f, branchId: v, role: v && f.role === 'CLAN_ADMIN' ? 'VIEWER' : f.role })} action="invite.create" /></F></div>
          <div><F label={<>Email người nhận <span className="hint">(để trống nếu chỉ dùng liên kết / QR)</span></>}>
            <input type="email" value={f.email} onChange={e => setF({ ...f, email: e.target.value })} /></F>
            {hasContacts && <button type="button" className="secondary" onClick={pickContact}>Chọn từ danh bạ</button>}</div>
          <div><F label={<>Lời nhắn</>}><input value={f.message} onChange={e => setF({ ...f, message: e.target.value })} /></F></div>
        </div>
        <ErrorBox error={a.error} />
        <button style={{ marginTop: '.8rem' }} disabled={a.busy}>Tạo lời mời</button>
      </form>
      {created && (
        <div className="ok" style={{ marginTop: '1rem' }}>
          <p>Lời mời đã tạo. Liên kết chỉ hiện <strong>một lần</strong>, chỉ dùng được một lần và hết hạn sau 14 ngày. Người nhận vẫn phải đăng nhập.</p>
          <div className="row"><img className="qr" src={created.qr} alt="Mã QR lời mời" width={200} height={200} />
            <div><input readOnly value={created.url} onFocus={e => e.target.select()} aria-label="Liên kết mời" />
              <button type="button" className="secondary" onClick={() => platform.clipboard?.writeText(created.url)}>Sao chép liên kết</button></div></div>
        </div>
      )}
      <h3>Lời mời đã gửi</h3>
      <table><tbody>{list.data?.map(i => (
        <tr key={i.id}><td>{i.email ?? '(liên kết)'}</td><td>{ROLE_LABEL[i.role]} · {branchName(i.branchId)}</td>
          <td>{{ PENDING: 'Đang chờ', ACCEPTED: 'Đã nhận', DECLINED: 'Từ chối', REVOKED: 'Đã thu hồi', EXPIRED: 'Hết hạn' }[i.status as string]}</td>
          <td>{i.status === 'PENDING' && can('invite.create', i.branchId) && <button className="secondary" onClick={() => a.run(async () => { await post(`/clans/${clanId}/invitations/${i.id}/revoke`); list.reload(); })}>Thu hồi</button>}</td></tr>
      ))}</tbody></table>
    </div>
  );
}

function Grants() {
  const { clanId, branchName } = useClan();
  const list = useLoad(() => get<any[]>(`/clans/${clanId}/grants`), []);
  const [f, setF] = useState({ subjectEmail: '', role: 'VIEWER', branchId: null as string | null, reason: '' });
  const [revoke, setRevoke] = useState<any>(null);
  const [cascade, setCascade] = useState(false);
  const a = useAction();
  return (
    <div className="card">
      <h2>Phân quyền</h2>
      <p className="muted">Bạn chỉ có thể giao quyền không cao hơn quyền của mình và trong phạm vi bạn quản lý. Khi một quyền bị thu hồi, mọi quyền mà người đó đã giao tiếp cũng mất hiệu lực.</p>
      <table><thead><tr><th>Người</th><th>Vai trò</th><th>Phạm vi</th><th>Trạng thái</th><th /></tr></thead><tbody>
        {list.data?.map(g => (
          <tr key={g.id}><td>{g.subjectName}<div className="hint">{g.subjectEmail}</div></td><td>{ROLE_LABEL[g.role]}</td><td>{branchName(g.branchId)}</td>
            <td>{g.revokedAt ? 'Đã thu hồi' : g.effective ? 'Hiệu lực' : 'Mất hiệu lực'}{g.grantedByName && <div className="hint">do {g.grantedByName} giao</div>}</td>
            <td>{!g.revokedAt && <button className="secondary" onClick={() => setRevoke(g)}>Thu hồi</button>}</td></tr>
        ))}
      </tbody></table>
      <Confirm open={!!revoke} danger title="Thu hồi quyền?" confirmLabel="Thu hồi" onCancel={() => setRevoke(null)}
        onConfirm={async () => {
          const g = revoke; setRevoke(null);
          if (await a.run(() => post(`/clans/${clanId}/grants/${g.id}/revoke`, { reason: 'Thu hồi từ trang quản lý', cascadeAdmins: cascade }))) list.reload();
          setCascade(false);
        }}>
        <p>{revoke?.subjectName} sẽ mất quyền {ROLE_LABEL[revoke?.role]} tại {branchName(revoke?.branchId ?? null)}. Các quyền người này đã giao cho người khác cũng mất hiệu lực.</p>
        {revoke?.role === 'CLAN_ADMIN' && (
          <label style={{ display: 'flex', alignItems: 'center', fontWeight: 400 }}>
            <input type="checkbox" checked={cascade} onChange={e => setCascade(e.target.checked)} />
            Thu hồi luôn quyền quản trị của những người do người này bổ nhiệm (khi bị lạm dụng)
          </label>
        )}
      </Confirm>
      <h3>Giao quyền cho thành viên đã có tài khoản</h3>
      <form onSubmit={async e => { e.preventDefault(); if (await a.run(() => post(`/clans/${clanId}/grants`, f))) list.reload(); }}>
        <div className="grid2">
          <div><F label={<>Email</>}><input type="email" required value={f.subjectEmail} onChange={e => setF({ ...f, subjectEmail: e.target.value })} /></F></div>
          <div><F label={<>Vai trò</>}><RoleSelect value={f.role} onChange={role => setF({ ...f, role })} branchId={f.branchId} /></F></div>
          <div><F label={<>Phạm vi</>}><BranchSelect value={f.branchId} onChange={v => setF({ ...f, branchId: v })} action="grant.create" /></F></div>
          <div><F label={<>Lý do</>}><input value={f.reason} onChange={e => setF({ ...f, reason: e.target.value })} /></F></div>
        </div>
        <ErrorBox error={a.error} />
        <button style={{ marginTop: '.8rem' }} disabled={a.busy}>Giao quyền</button>
      </form>
    </div>
  );
}

function Branches() {
  const { clanId, branches, reloadBranches, can } = useClan();
  const [name, setName] = useState(''); const [parentId, setParentId] = useState<string | null>(null);
  const a = useAction();
  return (
    <div className="card">
      <h2>Các chi, nhánh</h2>
      {branches.length === 0 ? <p className="muted">Chưa chia chi. Bạn có thể chia chi để giao quyền quản lý riêng cho từng chi.</p> : <BranchTree branches={branches} />}
      {can('branch.manage') && (
        <form onSubmit={async e => { e.preventDefault(); if (await a.run(() => post(`/clans/${clanId}/branches`, { name, parentId }))) { setName(''); reloadBranches(); } }}>
          <div className="grid2">
            <div><F label={<>Tên chi mới</>}><input required value={name} onChange={e => setName(e.target.value)} /></F></div>
            <div><F label={<>Thuộc</>}><BranchSelect value={parentId} onChange={setParentId} action="branch.manage" /></F></div>
          </div>
          <ErrorBox error={a.error} />
          <button style={{ marginTop: '.8rem' }} disabled={a.busy}>Thêm chi</button>
        </form>
      )}
    </div>
  );
}

function IdentityLinks() {
  const { clanId, base, can } = useClan();
  const list = useLoad(() => get<any[]>(`/clans/${clanId}/person-links`), []);
  const a = useAction();
  const pending = list.data?.filter(l => l.status === 'PENDING') ?? [];
  if (!pending.length || !can('person.edit')) return null;
  return (
    <div className="card"><h2>Yêu cầu nhận hồ sơ</h2>
      <p className="muted">Thành viên cho biết họ chính là người trong hồ sơ. Hãy xác nhận nếu đúng.</p>
      <ErrorBox error={a.error} />
      <ul className="list">{pending.map(l => (
        <li key={l.id} className="row">{l.accountName} → <a href={href(`${base}/person/${l.personId}`)}>{l.personName}</a>
          <button onClick={() => a.run(async () => { await post(`/clans/${clanId}/person-links/${l.id}/decide`, { decision: 'VERIFIED' }); list.reload(); })}>Xác nhận</button>
          <button className="secondary" onClick={() => a.run(async () => { await post(`/clans/${clanId}/person-links/${l.id}/decide`, { decision: 'REJECTED' }); list.reload(); })}>Từ chối</button></li>
      ))}</ul>
    </div>
  );
}

function ClanSettings() {
  const { clanId } = useClan();
  const s = useLoad(() => client.clans.settings(clanId), [clanId]);
  const a = useAction();
  if (!s.data) return null;
  return (
    <div className="card"><h2>Bảo mật dòng họ</h2>
      <label style={{ display: 'flex', alignItems: 'center', fontWeight: 400 }}>
        <input type="checkbox" checked={s.data.requireAdminMfa}
          onChange={e => a.run(async () => { await client.clans.updateSettings(clanId, { requireAdminMfa: e.target.checked }); s.reload(); })} />
        Bắt buộc quản trị viên và trưởng chi dùng xác thực hai bước khi phân quyền, mời người và đổi cấu hình
      </label>
      <ErrorBox error={a.error} />
    </div>
  );
}

export function Admin() {
  const { clanId, can } = useClan();
  return (
    <>
      <h1>Quản lý & phân quyền</h1>
      <Branches />
      {can('clan.manage', null) && <ClanSettings />}
      {can('person.edit') && <GedcomImport />}
      {can('invite.create') && <Invitations />}
      {can('grant.create') && <Grants />}
      <IdentityLinks />
      <div className="card"><h2>Xuất dữ liệu</h2>
        <p className="muted">Tệp GEDCOM chứa các hồ sơ chia sẻ mà bạn xem được. Hồ sơ riêng tư không bao giờ được xuất; người còn sống chỉ xuất tên.</p>
        <a className="button secondary" href={`/clans/${clanId}/export.ged`}>Tải tệp GEDCOM</a></div>
    </>
  );
}

// ---- Audit ---------------------------------------------------------------------------------------
const ACTION_LABEL: Record<string, string> = {
  'clan.create': 'Tạo dòng họ', 'branch.create': 'Tạo chi', 'person.create': 'Thêm người', 'person.publish': 'Chia sẻ hồ sơ', 'person.move': 'Chuyển chi',
  'relationship.create': 'Thêm quan hệ', 'relationship.certainty': 'Đổi mức chắc chắn', 'grant.create': 'Giao quyền', 'grant.revoke': 'Thu hồi quyền',
  'invitation.create': 'Tạo lời mời', 'invitation.accept': 'Nhận lời mời', 'invitation.revoke': 'Thu hồi lời mời', 'invitation.decline': 'Từ chối lời mời',
  'claim.submit': 'Đề xuất thông tin', 'claim.approve': 'Duyệt thông tin', 'claim.reject': 'Từ chối thông tin', 'claim.withdraw': 'Rút đề xuất',
  'claim.evidence_add': 'Thêm nguồn', 'source.create': 'Thêm nguồn', 'memorial.create': 'Thêm ngày giỗ', 'memorial.update': 'Sửa ngày giỗ',
  'grave.create': 'Thêm mộ', 'grave.update': 'Sửa mộ', 'grave.event': 'Sự kiện mộ phần', 'media.upload': 'Tải tư liệu', 'media.delete': 'Gỡ tư liệu',
  'person_link.request': 'Yêu cầu nhận hồ sơ', 'person_link.decide': 'Xử lý nhận hồ sơ', 'person_link.create': 'Liên kết hồ sơ',
};
export function Audit() {
  const { clanId } = useClan();
  const list = useLoad(() => get<any[]>(`/clans/${clanId}/audit`), []);
  return (
    <>
      <h1>Nhật ký thay đổi</h1>
      <p className="muted">Nhật ký chỉ được ghi thêm, không thể sửa hay xoá.</p>
      <ErrorBox error={list.error} />
      <table><tbody>{list.data?.map(r => (
        <tr key={r.id}><td className="hint">{new Date(r.at).toLocaleString('vi-VN')}</td><td>{ACTION_LABEL[r.action] ?? r.action}</td><td>{r.reason}</td></tr>
      ))}</tbody></table>
    </>
  );
}

export function useQr(text: string | null) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => { if (text) void QRCode.toDataURL(text).then(setSrc); }, [text]);
  return src;
}
