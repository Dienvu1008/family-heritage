import { useState } from 'react';
import { get, post } from '../api';
import { ROLE_LABEL } from '../labels';
import { go, href } from '../router';
import { Empty, ErrorBox, useAction, useLoad } from '../ui';

export function ClanList() {
  const clans = useLoad(() => get<any[]>('/clans'), []);
  const [name, setName] = useState(''); const [desc, setDesc] = useState('');
  const a = useAction();
  return (
    <main>
      <h1>Dòng họ của bạn</h1>
      <ErrorBox error={clans.error} />
      {clans.data && clans.data.length === 0 && (
        <Empty>
          <p><strong>Bạn chưa tham gia dòng họ nào.</strong></p>
          <p>Nếu người thân đã gửi lời mời, hãy mở liên kết hoặc quét mã QR trong lời mời. Hoặc tạo gia phả mới cho dòng họ của bạn bên dưới.</p>
        </Empty>
      )}
      <ul className="list">
        {clans.data?.map(c => (
          <li key={c.id} className="row">
            <a href={href(`/clans/${c.id}`)} style={{ fontSize: '1.15rem', fontWeight: 700 }}>{c.name}</a>
            <span className="perm">{c.roles.map((r: any) => ROLE_LABEL[r.role] + (r.branchId ? ' (một chi)' : '')).join(', ')}</span>
          </li>
        ))}
      </ul>
      <div className="card" style={{ marginTop: '1.5rem' }}>
        <h2>Tạo gia phả mới</h2>
        <p className="muted">Bạn sẽ là quản trị viên đầu tiên và có thể mời người thân, chia chi, giao quyền sau.</p>
        <form onSubmit={async e => {
          e.preventDefault();
          let id = '';
          if (await a.run(async () => { id = (await post('/clans', { name, description: desc })).id; })) go(`/clans/${id}`);
        }}>
          <label htmlFor="cn">Tên dòng họ</label>
          <input id="cn" placeholder="Ví dụ: Họ Nguyễn làng Đông Ngạc" required value={name} onChange={e => setName(e.target.value)} />
          <label htmlFor="cd">Giới thiệu <span className="hint">(không bắt buộc)</span></label>
          <textarea id="cd" value={desc} onChange={e => setDesc(e.target.value)} />
          <ErrorBox error={a.error} />
          <button style={{ marginTop: '.8rem' }} disabled={a.busy}>Tạo</button>
        </form>
      </div>
    </main>
  );
}
