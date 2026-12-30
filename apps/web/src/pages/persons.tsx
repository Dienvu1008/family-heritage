import { useState } from 'react';
import { CLAIM_FIELDS, DATE_FIELDS, type ClaimField, type HistoricalDate } from '@fh/core';
import { get, post, patch, put } from '../api';
import { CONFIDENCE_LABEL, FIELD_LABEL, formatValue, SEX_LABEL, SOURCE_KIND_LABEL, SUBTYPE_LABEL } from '../labels';
import { go, href } from '../router';
import { Badge, Confirm, DateInput, Empty, ErrorBox, useAction, useLoad, F } from '../ui';
import { useClan } from './clan';
import { GraveList, PersonMedia, PersonNotes } from './heritage';
import { OfflineDownload } from './offline';

export function BranchSelect({ value, onChange, action, allowClan = true, id }: {
  value: string | null; onChange: (v: string | null) => void; action: string; allowClan?: boolean; id?: string;
}) {
  const { branches, can } = useClan();
  return (
    <select id={id} value={value ?? ''} onChange={e => onChange(e.target.value || null)}>
      {allowClan && <option value="" disabled={!can(action, null)}>Toàn dòng họ (không thuộc chi nào)</option>}
      {branches.map(b => <option key={b.id} value={b.id} disabled={!can(action, b.id)}>{b.name}{can(action, b.id) ? '' : ' (không có quyền)'}</option>)}
    </select>
  );
}

export function PersonList() {
  const { base, clanId, can, branchName, branches } = useClan();
  const [q, setQ] = useState('');
  const list = useLoad(() => get<any[]>(`/clans/${clanId}/persons?q=${encodeURIComponent(q)}`), [clanId, q]);
  const [f, setF] = useState({ fullName: '', sex: 'UNKNOWN', branchId: null as string | null, state: 'SHARED' });
  const a = useAction();
  const canEditSomewhere = can('person.edit');
  return (
    <>
      <h1>Thành viên trong gia phả</h1>
      <label htmlFor="q">Tìm theo tên</label>
      <input id="q" type="search" placeholder="Nhập tên…" value={q} onChange={e => setQ(e.target.value)} />
      <ErrorBox error={list.error} />
      {list.data?.length === 0 && <Empty>{q ? 'Không tìm thấy ai với tên này.' : 'Gia phả chưa có ai. Hãy thêm người đầu tiên, thường là cụ tổ hoặc chính bạn.'}</Empty>}
      <ul className="list">
        {list.data?.map(p => (
          <li key={p.id} className="row">
            <a href={href(`${base}/person/${p.id}`)} style={{ fontWeight: 600 }}>{p.fullName}</a>
            <span className="muted">{SEX_LABEL[p.sex]} · {branchName(p.branchId)}</span>
            {p.private && <Badge status="PERSONAL" />}
            {p.isDeceased && <span className="muted">(đã mất)</span>}
          </li>
        ))}
      </ul>
      <div className="card" style={{ marginTop: '1.5rem' }}>
        <h2>Thêm người</h2>
        <form onSubmit={async e => {
          e.preventDefault();
          let id = '';
          if (await a.run(async () => { id = (await post(`/clans/${clanId}/persons`, f)).id; })) go(`${base}/person/${id}`);
        }}>
          <div className="grid2">
            <div><label htmlFor="fn">Họ và tên</label><input id="fn" required value={f.fullName} onChange={e => setF({ ...f, fullName: e.target.value })} /></div>
            <div><label htmlFor="sx">Giới tính</label>
              <select id="sx" value={f.sex} onChange={e => setF({ ...f, sex: e.target.value })}>
                {Object.entries(SEX_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select></div>
            <div><label htmlFor="vis">Ai được thấy?</label>
              <select id="vis" value={f.state} onChange={e => setF({ ...f, state: e.target.value })}>
                <option value="SHARED" disabled={!canEditSomewhere}>Chia sẻ trong gia phả{canEditSomewhere ? '' : ' (cần quyền biên tập)'}</option>
                <option value="PERSONAL">Riêng tư - chỉ mình tôi (nghiên cứu cá nhân)</option>
              </select></div>
            <div><label htmlFor="br">Thuộc chi</label>
              <BranchSelect id="br" value={f.branchId} onChange={v => setF({ ...f, branchId: v })} action={f.state === 'SHARED' ? 'person.edit' : 'person.read'} /></div>
          </div>
          <ErrorBox error={a.error} />
          <button style={{ marginTop: '.8rem' }} disabled={a.busy}>Thêm</button>
        </form>
      </div>
      <OfflineDownload clanId={clanId} branches={branches} />
    </>
  );
}

const emptyDate = (): HistoricalDate => ({ calendar: 'SOLAR', year: 0, month: null, day: null, leap: false, qualifier: 'EXACT', original: null });

function ClaimForm({ person, onDone }: { person: any; onDone: () => void }) {
  const { clanId, can } = useClan();
  const [field, setField] = useState<ClaimField>('BIRTH_DATE');
  const [date, setDate] = useState<HistoricalDate>(emptyDate());
  const [text, setText] = useState(''); const [sex, setSex] = useState('MALE'); const [num, setNum] = useState('');
  const [confidence, setConfidence] = useState('REPORTED'); const [note, setNote] = useState('');
  const [mode, setMode] = useState<'PROPOSED' | 'PERSONAL' | 'APPROVE'>(person.private ? 'PERSONAL' : 'PROPOSED');
  const [reason, setReason] = useState('');
  const [sourceId, setSourceId] = useState(''); const [newSource, setNewSource] = useState({ kind: 'GENEALOGY_BOOK', title: '' });
  const sources = useLoad(() => get<any[]>(`/clans/${clanId}/sources`), [clanId]);
  const a = useAction();
  const reviewer = can('claim.review', person.branchId);
  const value = DATE_FIELDS.has(field) ? { date } : field === 'SEX' ? { sex } : field === 'GENERATION_NUMBER' || field === 'ORDER_AMONG_SIBLINGS' ? { number: Number(num) } : { text };
  return (
    <form className="card" onSubmit={async e => {
      e.preventDefault();
      const ok = await a.run(async () => {
        let sid = sourceId;
        if (sid === 'new') sid = (await post(`/clans/${clanId}/sources`, newSource)).id;
        await post(`/clans/${clanId}/persons/${person.id}/claims`, {
          field, value, confidence, note, status: mode === 'PERSONAL' ? 'PERSONAL' : 'PROPOSED',
          sources: sid ? [{ sourceId: sid }] : [], ...(mode === 'APPROVE' ? { approveReason: reason } : {}),
        });
      });
      if (ok) onDone();
    }}>
      <h3>Bổ sung thông tin</h3>
      <p className="hint">Thông tin không ghi đè trực tiếp. Mỗi giá trị kèm nguồn và độ tin cậy; giá trị chính thức chỉ thay đổi khi được duyệt, và giá trị cũ luôn được giữ lại.</p>
      <div className="grid2">
        <div><F label={<>Loại thông tin</>}>
          <select value={field} onChange={e => setField(e.target.value as ClaimField)}>
            {CLAIM_FIELDS.map(f => <option key={f} value={f}>{FIELD_LABEL[f]}</option>)}
          </select></F></div>
        <div><F label={<>Độ tin cậy</>}>
          <select value={confidence} onChange={e => setConfidence(e.target.value)}>
            {Object.entries(CONFIDENCE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select></F></div>
      </div>
      {DATE_FIELDS.has(field) ? <DateInput value={date} onChange={setDate} />
        : field === 'SEX' ? <F label={<>Giới tính</>}><select value={sex} onChange={e => setSex(e.target.value)}>{Object.entries(SEX_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></F>
        : field === 'GENERATION_NUMBER' || field === 'ORDER_AMONG_SIBLINGS' ? <><F label={<>Số</>}><input inputMode="numeric" required value={num} onChange={e => setNum(e.target.value)} /></F></>
        : <F label="Nội dung">{field === 'BIOGRAPHY' ? <textarea required value={text} onChange={e => setText(e.target.value)} /> : <input required value={text} onChange={e => setText(e.target.value)} />}</F>}
      <F label={<>Nguồn</>}>
      <select value={sourceId} onChange={e => setSourceId(e.target.value)}>
        <option value="">(Không có nguồn)</option>
        {sources.data?.map(s => <option key={s.id} value={s.id}>{SOURCE_KIND_LABEL[s.kind]}: {s.title}</option>)}
        <option value="new">+ Nguồn mới…</option>
      </select></F>
      {sourceId === 'new' && (
        <div className="grid2">
          <select aria-label="Loại nguồn" value={newSource.kind} onChange={e => setNewSource({ ...newSource, kind: e.target.value })}>
            {Object.entries(SOURCE_KIND_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          <input placeholder="Tên nguồn, ví dụ: Gia phả chép tay năm 1950" required value={newSource.title} onChange={e => setNewSource({ ...newSource, title: e.target.value })} />
        </div>
      )}
      <F label={<>Ghi chú</>}><input value={note} onChange={e => setNote(e.target.value)} /></F>
      <F label={<>Lưu như thế nào?</>}>
      <select value={mode} onChange={e => setMode(e.target.value as any)}>
        <option value="PERSONAL">Riêng tư - chỉ lưu cho tôi</option>
        {!person.private && <option value="PROPOSED">Gửi đề xuất để duyệt</option>}
        {!person.private && reviewer && <option value="APPROVE">Ghi nhận chính thức ngay (bạn có quyền duyệt)</option>}
      </select></F>
      {mode === 'APPROVE' && <><F label={<>Lý do / căn cứ</>}><input required value={reason} onChange={e => setReason(e.target.value)} /></F></>}
      <ErrorBox error={a.error} />
      <button style={{ marginTop: '.8rem' }} disabled={a.busy}>Lưu</button>
    </form>
  );
}

function RelationshipForm({ person, onDone }: { person: any; onDone: () => void }) {
  const { clanId } = useClan();
  const [kind, setKind] = useState<'parent' | 'child' | 'spouse'>('parent');
  const [q, setQ] = useState(''); const [other, setOther] = useState('');
  const [subtype, setSubtype] = useState('BIOLOGICAL'); const [certainty, setCertainty] = useState('REPORTED'); const [start, setStart] = useState('');
  const results = useLoad(() => (q.length >= 1 ? get<any[]>(`/clans/${clanId}/persons?q=${encodeURIComponent(q)}&limit=10`) : Promise.resolve([])), [q]);
  const a = useAction();
  const spouse = kind === 'spouse';
  return (
    <form className="card" onSubmit={async e => {
      e.preventDefault();
      const body = spouse
        ? { type: 'SPOUSE', personA: person.id, personB: other, subtype: subtype === 'BIOLOGICAL' ? 'MARRIAGE' : subtype, certainty, startDate: start || null }
        : { type: 'PARENT_CHILD', personA: kind === 'parent' ? other : person.id, personB: kind === 'parent' ? person.id : other, subtype, certainty };
      if (await a.run(() => post(`/clans/${clanId}/relationships`, body))) { setOther(''); setQ(''); onDone(); }
    }}>
      <h3>Thêm quan hệ</h3>
      <div className="grid2">
        <div><F label={<>{person.fullName} có…</>}>
          <select value={kind} onChange={e => { setKind(e.target.value as any); setSubtype(e.target.value === 'spouse' ? 'MARRIAGE' : 'BIOLOGICAL'); }}>
            <option value="parent">Cha / mẹ</option><option value="child">Con</option><option value="spouse">Vợ / chồng</option>
          </select></F></div>
        <div><F label={<>Loại</>}>
          <select value={subtype} onChange={e => setSubtype(e.target.value)}>
            {(spouse ? ['MARRIAGE', 'PARTNERSHIP', 'UNKNOWN'] : ['BIOLOGICAL', 'ADOPTIVE', 'STEP', 'FOSTER', 'UNKNOWN']).map(s => <option key={s} value={s}>{SUBTYPE_LABEL[s]}</option>)}
          </select></F></div>
        <div><F label={<>Mức chắc chắn</>}>
          <select value={certainty} onChange={e => setCertainty(e.target.value)}>
            <option value="REPORTED">Được kể lại / ghi chép</option><option value="UNCERTAIN">Chưa chắc chắn</option><option value="DISPUTED">Có tranh chấp</option>
          </select></F></div>
        {spouse && <div><F label={<>Năm kết hôn <span className="hint">(phân biệt các lần kết hôn)</span></>}><input value={start} onChange={e => setStart(e.target.value)} /></F></div>}
      </div>
      <F label={<>Tìm người</>}>
      <input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="Nhập tên người cần nối…" /></F>
      <ul className="list">
        {results.data?.filter(r => r.id !== person.id).map(r => (
          <li key={r.id}><label style={{ fontWeight: 400, display: 'flex', alignItems: 'center' }}>
            <input type="radio" name="other" checked={other === r.id} onChange={() => setOther(r.id)} disabled={r.private} />
            {r.fullName} {r.private && <Badge status="PERSONAL" />}
          </label></li>
        ))}
      </ul>
      <ErrorBox error={a.error} />
      <button disabled={a.busy || !other}>Thêm quan hệ</button>
    </form>
  );
}

function Memorial({ person }: { person: any }) {
  const { clanId, can } = useClan();
  const m = useLoad(() => get<any>(`/clans/${clanId}/persons/${person.id}/memorial`), [person.id]);
  const [manual, setManual] = useState({ lunarMonth: 1, lunarDay: 1, lunarLeap: false });
  const a = useAction();
  const editable = !person.private && can('person.edit', person.branchId);
  return (
    <div className="card">
      <h2>Ngày giỗ</h2>
      {m.data ? (
        <>
          <p><strong>Ngày {m.data.lunarDay} tháng {m.data.lunarMonth}{m.data.lunarLeap ? ' nhuận' : ''} âm lịch</strong>
            {m.data.derivedFromClaim && <span className="muted"> (tính từ ngày mất chính thức)</span>}</p>
          <ul className="list">{m.data.next.map((o: any) => (
            <li key={o.solarDate}>{o.solarDate.split('-').reverse().join('/')} dương lịch
              {o.adjustment !== 'NONE' && <span className="hint"> · {{
                LEAP_TO_REGULAR_MONTH: 'năm nay không có tháng nhuận tương ứng, cúng vào tháng thường',
                DAY30_TO_DAY29: 'tháng thiếu, cúng ngày 29', DAY30_TO_NEXT_MONTH_DAY1: 'tháng thiếu, cúng mùng 1 tháng sau',
              }[o.adjustment as string]}</span>}
            </li>))}</ul>
        </>
      ) : <p className="muted">Chưa có ngày giỗ.</p>}
      {editable && (
        <>
          <div className="row">
            <button className="secondary" disabled={a.busy} onClick={() => a.run(async () => { await put(`/clans/${clanId}/persons/${person.id}/memorial`, { source: 'DEATH_CLAIM' }); m.reload(); })}>
              Tính từ ngày mất chính thức</button>
          </div>
          <form className="row" style={{ marginTop: '.5rem' }} onSubmit={async e => { e.preventDefault(); await a.run(async () => { await put(`/clans/${clanId}/persons/${person.id}/memorial`, { source: 'MANUAL', ...manual }); m.reload(); }); }}>
            <span>Hoặc nhập:</span>
            <label style={{ display: 'flex', alignItems: 'center', gap: '.3rem', fontWeight: 400 }}>ngày giỗ (âm)<input style={{ width: '5rem' }} inputMode="numeric" value={manual.lunarDay} onChange={e => setManual({ ...manual, lunarDay: Number(e.target.value) })} /></label>
            <label style={{ display: 'flex', alignItems: 'center', gap: '.3rem', fontWeight: 400 }}>tháng giỗ (âm)<input style={{ width: '5rem' }} inputMode="numeric" value={manual.lunarMonth} onChange={e => setManual({ ...manual, lunarMonth: Number(e.target.value) })} /></label>
            <label style={{ display: 'flex', alignItems: 'center', fontWeight: 400 }}><input type="checkbox" checked={manual.lunarLeap} onChange={e => setManual({ ...manual, lunarLeap: e.target.checked })} />nhuận</label>
            <button className="secondary" disabled={a.busy}>Lưu</button>
          </form>
        </>
      )}
      <ErrorBox error={a.error} />
    </div>
  );
}

export function PersonPage({ personId }: { personId: string }) {
  const { clanId, base, can, branchName } = useClan();
  const person = useLoad(() => get<any>(`/clans/${clanId}/persons/${personId}`), [personId]);
  const facts = useLoad(() => get<any>(`/clans/${clanId}/persons/${personId}/facts`), [personId]);
  const claims = useLoad(() => get<any[]>(`/clans/${clanId}/persons/${personId}/claims`), [personId]);
  const rels = useLoad(() => get<any[]>(`/clans/${clanId}/persons/${personId}/relationships`), [personId]);
  const names = useLoad(async () => {
    const ids = new Set<string>((rels.data ?? []).flatMap(r => [r.personA, r.personB]));
    const out: Record<string, string> = {};
    await Promise.all([...ids].map(async id => { try { out[id] = (await get(`/clans/${clanId}/persons/${id}`)).fullName; } catch { out[id] = '?'; } }));
    return out;
  }, [rels.data]);
  const [showHistory, setShowHistory] = useState(false);
  const [confirmPublish, setConfirmPublish] = useState(false);
  const a = useAction();
  const reloadAll = () => { facts.reload(); claims.reload(); person.reload(); };
  if (person.error) return <ErrorBox error={person.error} />;
  const p = person.data;
  if (!p) return <p>Đang tải…</p>;
  const nameOf = (id: string) => names.data?.[id] ?? '…';
  return (
    <>
      <div className="row"><h1 style={{ margin: 0 }}>{p.fullName}</h1>{p.private ? <Badge status="PERSONAL" /> : <Badge status="SHARED" />}</div>
      <p className="muted">{SEX_LABEL[p.sex]} · {branchName(p.branchId)} {p.isDeceased ? '· đã mất' : ''}</p>
      <div className="row">
        <a className="button secondary" href={href(`${base}/tree/${p.id}`)}>Xem cây gia phả</a>
        {p.private && <button className="secondary" onClick={() => setConfirmPublish(true)}>Chia sẻ vào gia phả</button>}
        {!p.private && <button className="secondary" onClick={() => a.run(() => post(`/clans/${clanId}/persons/${p.id}/link-requests`))}>Đây là tôi</button>}
      </div>
      <ErrorBox error={a.error} />
      <Confirm open={confirmPublish} title="Chia sẻ hồ sơ này?" confirmLabel="Chia sẻ"
        onCancel={() => setConfirmPublish(false)}
        onConfirm={async () => { setConfirmPublish(false); if (await a.run(() => patch(`/clans/${clanId}/persons/${p.id}`, { state: 'SHARED' }))) person.reload(); }}>
        <p>Mọi thành viên có quyền xem {branchName(p.branchId)} sẽ thấy tên người này. Các thông tin bạn đã ghi riêng tư vẫn giữ riêng tư.</p>
      </Confirm>

      <h2>Thông tin</h2>
      {facts.data && Object.keys(facts.data).length === 0 && <Empty>Chưa có thông tin chính thức hay đề xuất nào.</Empty>}
      <table><tbody>
        {facts.data && Object.entries<any>(facts.data).map(([field, f]) => (
          <tr key={field}><th style={{ width: '30%' }}>{FIELD_LABEL[field]}</th>
            <td>{f.official ? formatValue(field, f.official.value) : <span className="muted">Chưa có giá trị chính thức</span>}</td>
            <td><Badge status={f.state} /> {f.official && <span className="hint">{CONFIDENCE_LABEL[f.official.confidence]}</span>}
              {f.pendingCount > 0 && <span className="hint"> · {f.pendingCount} đề xuất chờ duyệt</span>}</td></tr>
        ))}
      </tbody></table>
      <button className="secondary" style={{ marginTop: '.5rem' }} onClick={() => setShowHistory(!showHistory)}>{showHistory ? 'Ẩn' : 'Xem'} tất cả nguồn và lịch sử</button>
      {showHistory && (
        <ul className="list">{claims.data?.map(c => (
          <li key={c.id}>
            <div className="row"><strong>{FIELD_LABEL[c.field]}:</strong> {formatValue(c.field, c.value)} <Badge status={c.status} /> <span className="hint">{CONFIDENCE_LABEL[c.confidence]}</span></div>
            {c.value?.date?.original && <div className="hint">Nguyên văn: “{c.value.date.original}”</div>}
            {c.evidence.map((e: any) => <div key={e.sourceId} className="hint">Nguồn: {SOURCE_KIND_LABEL[e.kind]} - {e.title}</div>)}
            {c.reviews.map((r: any, i: number) => <div key={i} className="hint">{r.decision === 'APPROVE' ? 'Duyệt' : 'Từ chối'}: {r.reason}</div>)}
            {c.status === 'PERSONAL' && !p.private && <button className="secondary" onClick={() => a.run(async () => { await post(`/clans/${clanId}/claims/${c.id}/submit`); reloadAll(); })}>Gửi duyệt</button>}
            {c.status === 'PROPOSED' && c.authorId && <button className="secondary" onClick={() => a.run(async () => { await post(`/clans/${clanId}/claims/${c.id}/withdraw`); reloadAll(); })}>Rút lại</button>}
          </li>))}
        </ul>
      )}
      <ClaimForm person={p} onDone={reloadAll} />

      <h2>Quan hệ gia đình</h2>
      {rels.data?.length === 0 && <Empty>Chưa có quan hệ nào.</Empty>}
      <ul className="list">
        {rels.data?.map(r => {
          const other = r.personA === p.id ? r.personB : r.personA;
          const label = r.type === 'SPOUSE' ? 'Vợ/chồng' : r.personA === p.id ? 'Con' : 'Cha/mẹ';
          return (
            <li key={r.id} className="row">
              <span>{label} ({SUBTYPE_LABEL[r.subtype]}{r.startDate ? `, ${r.startDate}` : ''}):</span>
              <a href={href(`${base}/person/${other}`)}>{nameOf(other)}</a>
              {r.certainty !== 'OFFICIAL' && <Badge status={r.certainty} />}
            </li>
          );
        })}
      </ul>
      {!p.private && can('relationship.edit') && <RelationshipForm person={p} onDone={rels.reload} />}
      <Memorial person={p} />
      <GraveList personId={p.id} />
      <PersonMedia person={p} />
      <PersonNotes person={p} />
    </>
  );
}
