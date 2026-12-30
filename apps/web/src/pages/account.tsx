import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import type { DeviceSession } from '@fh/contracts';
import { client } from '../api';
import { useMe } from '../App';
import { Confirm, ErrorBox, useAction, useLoad } from '../ui';

/** Account security: signed-in devices, two-factor authentication, password. */
export function Account() {
  const { me, refresh } = useMe();
  const sessions = useLoad(() => client.auth.sessions(), []);
  const [revoke, setRevoke] = useState<DeviceSession | null>(null);
  const a = useAction();
  return (
    <main>
      <h1>Tài khoản và bảo mật</h1>
      <div className="card">
        <p><strong>{me?.displayName}</strong> · {me?.email} {me?.emailVerified ? '(đã xác nhận)' : '(chưa xác nhận)'}</p>
      </div>
      <Mfa enabled={!!me?.mfaEnabled} onChange={refresh} />
      <Deletion />
      <div className="card">
        <h2>Thiết bị đang đăng nhập</h2>
        <p className="muted">Nếu mất điện thoại hoặc máy tính, hãy đăng xuất thiết bị đó tại đây.</p>
        <ErrorBox error={sessions.error || a.error} />
        <table><tbody>{sessions.data?.map(s => (
          <tr key={s.id}>
            <td>{s.clientLabel || (s.kind === 'BEARER' ? 'Ứng dụng' : 'Trình duyệt')}{s.current && <strong> (thiết bị này)</strong>}
              <div className="hint">Dùng lần cuối {new Date(s.lastUsedAt).toLocaleString('vi-VN')}{s.mfa ? ' · đã xác thực hai bước' : ''}</div></td>
            <td>{!s.current && <button className="secondary" onClick={() => setRevoke(s)}>Đăng xuất thiết bị</button>}</td>
          </tr>
        ))}</tbody></table>
        <button className="secondary" onClick={() => a.run(async () => { await client.auth.logoutAll(); location.hash = '#/'; location.reload(); })}>Đăng xuất khỏi mọi thiết bị</button>
      </div>
      <Confirm open={!!revoke} danger title="Đăng xuất thiết bị này?" confirmLabel="Đăng xuất" onCancel={() => setRevoke(null)}
        onConfirm={async () => { const s = revoke!; setRevoke(null); if (await a.run(() => client.auth.revokeSession(s.id))) sessions.reload(); }}>
        <p>{revoke?.clientLabel || 'Thiết bị'} sẽ phải đăng nhập lại.</p>
      </Confirm>
    </main>
  );
}

function Deletion() {
  const d = useLoad(() => client.request<any>('GET', '/account/deletion'), []);
  const [password, setPassword] = useState(''); const [confirm, setConfirm] = useState('');
  const a = useAction();
  const p = d.data?.preview, req = d.data?.request;
  return (
    <div className="card">
      <h2>Xoá tài khoản</h2>
      {req?.status === 'PENDING' ? (
        <>
          <div className="error">Tài khoản sẽ bị xoá sau {new Date(req.executeAfter).toLocaleDateString('vi-VN')}.</div>
          <button onClick={() => a.run(async () => { await client.request('POST', '/account/deletion/cancel'); d.reload(); })}>Huỷ yêu cầu xoá</button>
        </>
      ) : p && (
        <>
          <p>Khi xoá tài khoản: <strong>{p.personalPersons}</strong> hồ sơ riêng tư, {p.personalClaims} thông tin nháp, {p.privateNotes} ghi chú riêng và {p.personalMedia} tệp riêng sẽ bị xoá; {p.proposalsWithdrawn} đề xuất đang chờ sẽ được rút lại; quyền của bạn ở mọi dòng họ bị thu hồi.</p>
          <p className="muted">Những gì bạn đã đóng góp cho gia phả chung ({p.sharedContributionsKept.persons} người, {p.sharedContributionsKept.claims} thông tin đã duyệt, {p.sharedContributionsKept.media} tư liệu) được giữ lại cho dòng họ, ghi là "Tài khoản đã xoá". Có 7 ngày để đổi ý.</p>
          {p.blockers.length > 0 ? (
            <div className="error">Chưa thể xoá: {p.blockers.map((b: any) => b.code === 'SOLE_CLAN_ADMIN' ? `bạn là quản trị viên duy nhất của "${b.clanName}" — hãy giao quyền quản trị cho người khác trước` : 'tài khoản đang bị giữ theo yêu cầu pháp lý').join('; ')}.</div>
          ) : (
            <form className="grid2" onSubmit={async e => { e.preventDefault(); if (await a.run(() => client.request('POST', '/account/deletion', { password, confirm }))) { setPassword(''); setConfirm(''); d.reload(); } }}>
              <label className="f"><span className="f-label">Mật khẩu</span><input type="password" value={password} onChange={e => setPassword(e.target.value)} required /></label>
              <label className="f"><span className="f-label">Gõ DELETE để xác nhận</span><input value={confirm} onChange={e => setConfirm(e.target.value)} required /></label>
              <div><button className="danger" disabled={a.busy || confirm !== 'DELETE'}>Yêu cầu xoá tài khoản</button></div>
            </form>
          )}
        </>
      )}
      <ErrorBox error={d.error || a.error} />
    </div>
  );
}

function Mfa({ enabled, onChange }: { enabled: boolean; onChange: () => Promise<void> }) {
  const [password, setPassword] = useState(''); const [code, setCode] = useState('');
  const [setup, setSetup] = useState<{ otpauthUri: string; secret: string } | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const a = useAction();
  useEffect(() => { if (setup) void QRCode.toDataURL(setup.otpauthUri, { margin: 1, width: 220 }).then(setQr); }, [setup]);
  if (codes) return (
    <div className="card">
      <h2>Mã khôi phục</h2>
      <div className="ok">Hãy in hoặc chép các mã sau và cất nơi an toàn. Mỗi mã dùng được một lần khi bạn mất điện thoại. Chúng chỉ hiện một lần.</div>
      <pre style={{ fontSize: '1.1rem' }}>{codes.join('\n')}</pre>
      <button onClick={() => setCodes(null)}>Tôi đã lưu các mã</button>
    </div>
  );
  return (
    <div className="card">
      <h2>Xác thực hai bước</h2>
      {enabled ? (
        <>
          <p>Đang bật. Khi đăng nhập trên thiết bị mới bạn cần mã từ ứng dụng xác thực.</p>
          <form className="grid2" onSubmit={async e => { e.preventDefault(); let r: string[] = []; if (await a.run(async () => { await client.auth.mfaVerify(code); r = (await client.auth.mfaRecoveryCodes()).recoveryCodes; })) { setCode(''); setCodes(r); } }}>
            <label className="f"><span className="f-label">Mã hiện tại</span><input inputMode="numeric" value={code} onChange={e => setCode(e.target.value)} required /></label>
            <div style={{ alignSelf: 'end' }}><button className="secondary" disabled={a.busy}>Tạo mã khôi phục mới</button></div>
          </form>
          <form className="grid2" onSubmit={async e => { e.preventDefault(); if (await a.run(() => client.auth.mfaDisable({ password, code }))) { setPassword(''); setCode(''); await onChange(); } }}>
            <label className="f"><span className="f-label">Mật khẩu</span><input type="password" value={password} onChange={e => setPassword(e.target.value)} required /></label>
            <div style={{ alignSelf: 'end' }}><button className="danger" disabled={a.busy || !code}>Tắt xác thực hai bước</button></div>
          </form>
        </>
      ) : setup ? (
        <form onSubmit={async e => { e.preventDefault(); let r: string[] = []; if (await a.run(async () => { r = (await client.auth.mfaActivate(code)).recoveryCodes; })) { setSetup(null); setCode(''); setCodes(r); await onChange(); } }}>
          <p>Quét mã QR bằng ứng dụng xác thực (Google Authenticator, Microsoft Authenticator…), rồi nhập mã 6 số.</p>
          {qr && <img className="qr" src={qr} alt="Mã QR xác thực hai bước" width={220} height={220} />}
          <p className="hint">Không quét được? Nhập khoá: <code>{setup.secret}</code></p>
          <label className="f"><span className="f-label">Mã 6 số</span><input inputMode="numeric" autoComplete="one-time-code" value={code} onChange={e => setCode(e.target.value)} required /></label>
          <button style={{ marginTop: '.5rem' }} disabled={a.busy}>Bật</button>
        </form>
      ) : (
        <form onSubmit={async e => { e.preventDefault(); let s: any; if (await a.run(async () => { s = await client.auth.mfaSetup(password); })) { setPassword(''); setSetup(s); } }}>
          <p>Khuyến nghị cho quản trị viên dòng họ. Dòng họ có thể bắt buộc quản trị viên bật tính năng này.</p>
          <label className="f"><span className="f-label">Nhập mật khẩu để bắt đầu</span><input type="password" value={password} onChange={e => setPassword(e.target.value)} required /></label>
          <button style={{ marginTop: '.5rem' }} disabled={a.busy}>Bắt đầu cài đặt</button>
        </form>
      )}
      <ErrorBox error={a.error} />
    </div>
  );
}
