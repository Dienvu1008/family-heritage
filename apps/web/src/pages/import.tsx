import { useState } from 'react';
import { client } from '../api';
import { href } from '../router';
import { ErrorBox, useAction } from '../ui';
import { useClan } from './clan';
import { BranchSelect } from './persons';
import { platform } from '../platform';

/** GEDCOM import: upload -> review report and matches -> commit. Imported facts await review. */
export function GedcomImport() {
  const { clanId, base } = useClan();
  const [branchId, setBranchId] = useState<string | null>(null);
  const [batch, setBatch] = useState<any>(null);
  const [merge, setMerge] = useState<Record<string, string | undefined>>({});
  const [skip, setSkip] = useState<Record<string, boolean>>({});
  const [result, setResult] = useState<any>(null);
  const a = useAction();
  const pick = () => a.run(async () => {
    const f = await platform.media?.pickFile(['genealogy']);
    if (!f) return;
    const q = new URLSearchParams({ filename: f.name, ...(branchId ? { branchId } : {}) });
    const b = await client.request<any>('POST', `/clans/${clanId}/imports?${q}`, undefined, { raw: f.data });
    setBatch(b); setResult(null);
    const m: Record<string, string> = {};
    for (const x of b.report.matches) if (x.strength === 'strong' && !m[x.xref]) m[x.xref] = x.personId;
    setMerge(m);
  });
  const commit = () => a.run(async () => {
    const decisions: Record<string, any> = {};
    for (const [x, id] of Object.entries(merge)) if (id) decisions[x] = { mergeInto: id };
    for (const [x, s] of Object.entries(skip)) if (s) decisions[x] = 'SKIP';
    setResult((await client.request<any>('POST', `/clans/${clanId}/imports/${batch.id}/commit`, { decisions })).result);
  });
  const r = batch?.report;
  return (
    <div className="card">
      <h2>Nhập tệp GEDCOM</h2>
      <p className="muted">Hỗ trợ GEDCOM 5.5/5.5.1 (UTF-8 hoặc UTF-16). Thông tin nhập vào ở trạng thái <strong>chờ duyệt</strong>, không ghi đè thông tin chính thức, và kèm nguồn là tệp đã nhập.</p>
      {!batch && (
        <div className="row">
          <label className="f" style={{ minWidth: 260 }}><span className="f-label">Đưa vào chi</span><BranchSelect value={branchId} onChange={setBranchId} action="person.edit" /></label>
          <button style={{ alignSelf: 'end' }} onClick={pick} disabled={a.busy}>{a.busy ? 'Đang đọc tệp…' : 'Chọn tệp .ged…'}</button>
        </div>
      )}
      <ErrorBox error={a.error} />
      {r && !result && (
        <>
          <p><strong>{r.counts.persons}</strong> người, <strong>{r.counts.families}</strong> gia đình, {r.counts.parentChild} quan hệ cha mẹ – con, {r.counts.spouses} quan hệ vợ chồng.
            {r.counts.errors > 0 && <span className="badge disputed"> {r.counts.errors} lỗi</span>}{r.counts.warnings > 0 && <span className="badge pending"> {r.counts.warnings} cảnh báo</span>}</p>
          {r.issues.length > 0 && <details><summary>Chi tiết lỗi và cảnh báo</summary><ul className="list">{r.issues.slice(0, 100).map((i: any, k: number) => <li key={k}><span className="hint">dòng {i.line}</span> {i.message}</li>)}</ul></details>}
          {r.inFileDuplicates.length > 0 && <p className="hint">Có {r.inFileDuplicates.length} nhóm có thể trùng nhau trong tệp (cùng tên và năm sinh). Hãy kiểm tra sau khi nhập.</p>}
          {r.matches.length > 0 && (
            <>
              <h3>Người có thể đã có trong gia phả</h3>
              <p className="hint">Chọn "gộp" để thêm thông tin từ tệp làm đề xuất cho người đã có, thay vì tạo người mới.</p>
              <table><tbody>{r.matches.slice(0, 200).map((m: any) => (
                <tr key={m.xref + m.personId}><td>{r.persons.find((p: any) => p.xref === m.xref)?.fullName ?? m.xref}</td>
                  <td><a href={href(`${base}/person/${m.personId}`)}>{m.personName}</a> <span className="hint">({m.strength === 'strong' ? 'trùng tên và năm sinh' : 'trùng tên'})</span></td>
                  <td><label style={{ display: 'flex', alignItems: 'center', fontWeight: 400 }}><input type="checkbox" checked={merge[m.xref] === m.personId}
                    onChange={e => setMerge({ ...merge, [m.xref]: e.target.checked ? m.personId : undefined })} />gộp</label></td></tr>))}</tbody></table>
            </>
          )}
          <details><summary>Bỏ qua một số người</summary><ul className="list">{r.persons.map((p: any) => (
            <li key={p.xref}><label style={{ display: 'flex', alignItems: 'center', fontWeight: 400 }}><input type="checkbox" checked={!!skip[p.xref]} onChange={e => setSkip({ ...skip, [p.xref]: e.target.checked })} />
              {p.fullName} <span className="hint">{p.birth ?? ''}</span></label></li>))}</ul></details>
          <div className="row" style={{ marginTop: '.8rem' }}>
            <button onClick={commit} disabled={a.busy}>Nhập vào gia phả</button>
            <button className="secondary" onClick={() => a.run(async () => { await client.request('POST', `/clans/${clanId}/imports/${batch.id}/discard`); setBatch(null); })}>Huỷ</button>
          </div>
        </>
      )}
      {result && (
        <div className="ok" role="status">Đã nhập: {result.personsCreated} người mới, {result.personsMerged} người gộp, {result.claimsProposed} thông tin chờ duyệt, {result.relationshipsCreated} quan hệ.
          {result.cyclesPrevented > 0 && ` Bỏ qua ${result.cyclesPrevented} quan hệ vòng lặp.`} <a href={href(`${base}/review`)}>Mở danh sách chờ duyệt</a></div>
      )}
    </div>
  );
}
