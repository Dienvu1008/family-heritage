import { useState } from 'react';
import { post } from '../api';
import { useMe } from '../App';
import { ROLE_HELP, ROLE_LABEL } from '../labels';
import { go, href } from '../router';
import { ErrorBox, useAction, useLoad } from '../ui';
import { pendingInvitation } from '@fh/client';
import { platform } from '../platform';

/** Invitation landing page. The link (or QR code) only identifies the invitation; it never logs anyone in. */
export function Invite({ token }: { token: string }) {
  const { me } = useMe();
  const pv = useLoad(() => post<any>('/invitations/preview', { token }), [token]);
  const [linkPerson, setLinkPerson] = useState(true);
  const a = useAction();
  const [declined, setDeclined] = useState(false);
  const needAuth = async (path: string) => { await pendingInvitation(platform.sessionStore).remember(token); go(path); };
  if (pv.error) return <main><ErrorBox error={pv.error} /></main>;
  const i = pv.data;
  if (!i) return <main><p>Đang tải lời mời…</p></main>;
  return (
    <main><div className="card" style={{ maxWidth: 560, margin: '2rem auto' }}>
      <h1>Lời mời tham gia gia phả</h1>
      <p><strong>{i.inviterName}</strong> mời bạn tham gia <strong>{i.clanName}</strong>{i.branchName ? <> (chi <strong>{i.branchName}</strong>)</> : null}.</p>
      <p>Vai trò: <strong>{ROLE_LABEL[i.role]}</strong>. <span className="hint">{ROLE_HELP[i.role]}</span></p>
      {i.message && <blockquote>{i.message}</blockquote>}
      {i.restrictedToEmail && <p className="hint">Lời mời này chỉ dành cho một địa chỉ email cụ thể.</p>}
      {i.status !== 'PENDING' ? <div className="error">Lời mời không còn hiệu lực ({{ ACCEPTED: 'đã được sử dụng', DECLINED: 'đã bị từ chối', REVOKED: 'đã bị thu hồi', EXPIRED: 'đã hết hạn' }[i.status as string]}).</div>
        : declined ? <div className="ok">Bạn đã từ chối lời mời.</div>
        : !me ? (
          <div className="row">
            <button onClick={() => needAuth('/')}>Đăng nhập để nhận lời mời</button>
            <button className="secondary" onClick={() => needAuth('/register')}>Tạo tài khoản</button>
          </div>
        ) : (
          <>
            {i.suggestsPersonLink && (
              <label style={{ display: 'flex', alignItems: 'center', fontWeight: 400 }}>
                <input type="checkbox" checked={linkPerson} onChange={e => setLinkPerson(e.target.checked)} />
                Liên kết tài khoản của tôi với hồ sơ của tôi trong gia phả (người mời đã chọn sẵn)
              </label>
            )}
            <div className="row" style={{ marginTop: '1rem' }}>
              <button disabled={a.busy} onClick={async () => {
                let clanId = '';
                if (await a.run(async () => { clanId = (await post('/invitations/accept', { token, linkPerson })).clanId; })) go(`/clans/${clanId}`);
              }}>Nhận lời mời</button>
              <button className="secondary" disabled={a.busy} onClick={async () => { if (await a.run(() => post('/invitations/decline', { token }))) setDeclined(true); }}>Từ chối</button>
            </div>
          </>
        )}
      <ErrorBox error={a.error} />
      <p style={{ marginTop: '1rem' }}><a href={href('/')}>Về trang chủ</a></p>
    </div></main>
  );
}
