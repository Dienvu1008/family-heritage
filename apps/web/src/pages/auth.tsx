import { useState } from 'react';
import { client, post } from '../api';
import { useMe } from '../App';
import { href, go } from '../router';
import { ErrorBox, useAction } from '../ui';
import { pendingInvitation } from '@fh/client';
import { platform } from '../platform';

/** After login/registration, continue a pending invitation if there is one. */
async function continueAfterAuth() {
  const token = await pendingInvitation(platform.sessionStore).take();
  go(token ? `/invite/${token}` : '/');
}

export function Login() {
  const { refresh } = useMe();
  const [email, setEmail] = useState(''); const [password, setPassword] = useState('');
  const [challenge, setChallenge] = useState<string | null>(null); const [code, setCode] = useState('');
  const a = useAction();
  const done = async () => { await refresh(); await continueAfterAuth(); };
  if (challenge) return (
    <main><div className="card" style={{ maxWidth: 480, margin: '2rem auto' }}>
      <h1>Xác thực hai bước</h1>
      <p className="muted">Nhập mã 6 số trong ứng dụng xác thực trên điện thoại, hoặc một mã khôi phục.</p>
      <form onSubmit={async e => { e.preventDefault(); if (await a.run(() => client.auth.loginMfa({ challenge, code }))) await done(); }}>
        <label htmlFor="code">Mã xác thực</label>
        <input id="code" inputMode="numeric" autoComplete="one-time-code" required value={code} onChange={e => setCode(e.target.value)} />
        <ErrorBox error={a.error} />
        <div className="row" style={{ marginTop: '1rem' }}>
          <button disabled={a.busy}>Xác nhận</button>
          <button type="button" className="secondary" onClick={() => { setChallenge(null); setCode(''); }}>Quay lại</button>
        </div>
      </form>
    </div></main>
  );
  return (
    <main><div className="card" style={{ maxWidth: 480, margin: '2rem auto' }}>
      <h1>Đăng nhập</h1>
      <form onSubmit={async e => {
        e.preventDefault();
        let r: Awaited<ReturnType<typeof client.auth.login>> | undefined;
        if (!(await a.run(async () => { r = await client.auth.login({ email, password }); }))) return;
        if (r && 'mfaRequired' in r) setChallenge(r.challenge); else await done();
      }}>
        <label htmlFor="email">Email</label>
        <input id="email" type="email" autoComplete="email" required value={email} onChange={e => setEmail(e.target.value)} />
        <label htmlFor="pw">Mật khẩu</label>
        <input id="pw" type="password" autoComplete="current-password" required value={password} onChange={e => setPassword(e.target.value)} />
        <ErrorBox error={a.error} />
        <div className="row" style={{ marginTop: '1rem' }}>
          <button disabled={a.busy}>Đăng nhập</button>
          <a href={href('/forgot')}>Quên mật khẩu?</a>
        </div>
      </form>
      <p>Chưa có tài khoản? <a href={href('/register')}>Đăng ký</a></p>
    </div></main>
  );
}

export function Register() {
  const { refresh } = useMe();
  const [f, setF] = useState({ displayName: '', email: '', password: '' });
  const a = useAction();
  return (
    <main><div className="card" style={{ maxWidth: 480, margin: '2rem auto' }}>
      <h1>Tạo tài khoản</h1>
      <p className="muted">Tài khoản của bạn khác với hồ sơ trong gia phả. Bạn có thể quản lý thông tin người thân mà không cần họ có tài khoản.</p>
      <form onSubmit={async e => { e.preventDefault(); if (await a.run(() => post('/auth/register', f))) { await refresh(); continueAfterAuth(); } }}>
        <label htmlFor="dn">Tên hiển thị</label>
        <input id="dn" required value={f.displayName} onChange={e => setF({ ...f, displayName: e.target.value })} />
        <label htmlFor="em">Email</label>
        <input id="em" type="email" autoComplete="email" required value={f.email} onChange={e => setF({ ...f, email: e.target.value })} />
        <label htmlFor="pw">Mật khẩu <span className="hint">(ít nhất 10 ký tự)</span></label>
        <input id="pw" type="password" autoComplete="new-password" minLength={10} required value={f.password} onChange={e => setF({ ...f, password: e.target.value })} />
        <ErrorBox error={a.error} />
        <button style={{ marginTop: '1rem' }} disabled={a.busy}>Đăng ký</button>
      </form>
      <p>Đã có tài khoản? <a href={href('/')}>Đăng nhập</a></p>
    </div></main>
  );
}

export function Forgot() {
  const [email, setEmail] = useState(''); const [sent, setSent] = useState(false);
  const a = useAction();
  return (
    <main><div className="card" style={{ maxWidth: 480, margin: '2rem auto' }}>
      <h1>Quên mật khẩu</h1>
      {sent ? <div className="ok">Nếu email này có tài khoản, chúng tôi đã gửi liên kết đặt lại mật khẩu (hiệu lực 1 giờ).</div> : (
        <form onSubmit={async e => { e.preventDefault(); if (await a.run(() => post('/auth/password-reset/request', { email }))) setSent(true); }}>
          <label htmlFor="em">Email</label>
          <input id="em" type="email" required value={email} onChange={e => setEmail(e.target.value)} />
          <ErrorBox error={a.error} />
          <button style={{ marginTop: '1rem' }} disabled={a.busy}>Gửi liên kết</button>
        </form>
      )}
      <p><a href={href('/')}>Quay lại đăng nhập</a></p>
    </div></main>
  );
}

export function VerifyEmail({ token, onDone }: { token: string; onDone: () => Promise<void> }) {
  const a = useAction();
  const [done, setDone] = useState(false);
  return (
    <main><div className="card" style={{ maxWidth: 480, margin: '2rem auto' }}>
      <h1>Xác nhận email</h1>
      {done ? <div className="ok">Đã xác nhận email. <a href={href('/')}>Tiếp tục</a></div> : (
        <button disabled={a.busy} onClick={async () => { if (await a.run(() => post('/auth/verify-email', { token }))) { setDone(true); await onDone(); } }}>
          Xác nhận địa chỉ email của tôi</button>
      )}
      <ErrorBox error={a.error} />
    </div></main>
  );
}

export function VerifyBanner() {
  const a = useAction();
  const [sent, setSent] = useState(false);
  return (
    <div className="ok" style={{ margin: '.5rem 1rem' }} role="status">
      Email của bạn chưa được xác nhận. Hãy mở thư xác nhận chúng tôi đã gửi.{' '}
      {sent ? 'Đã gửi lại.' : <button className="secondary" disabled={a.busy} onClick={async () => { if (await a.run(() => post('/auth/verify-email/resend'))) setSent(true); }}>Gửi lại thư</button>}
      <ErrorBox error={a.error} />
    </div>
  );
}

export function Reset({ token }: { token: string }) {
  const [pw, setPw] = useState(''); const [done, setDone] = useState(false);
  const a = useAction();
  return (
    <main><div className="card" style={{ maxWidth: 480, margin: '2rem auto' }}>
      <h1>Đặt mật khẩu mới</h1>
      {done ? <div className="ok">Đã đổi mật khẩu. Mọi phiên đăng nhập cũ đã bị đăng xuất. <a href={href('/')}>Đăng nhập</a></div> : (
        <form onSubmit={async e => { e.preventDefault(); if (await a.run(() => post('/auth/password-reset/confirm', { token, newPassword: pw }))) setDone(true); }}>
          <label htmlFor="pw">Mật khẩu mới <span className="hint">(ít nhất 10 ký tự)</span></label>
          <input id="pw" type="password" autoComplete="new-password" minLength={10} required value={pw} onChange={e => setPw(e.target.value)} />
          <ErrorBox error={a.error} />
          <button style={{ marginTop: '1rem' }} disabled={a.busy}>Lưu</button>
        </form>
      )}
    </div></main>
  );
}
