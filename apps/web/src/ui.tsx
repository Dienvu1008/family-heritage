import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { HistoricalDate } from '@fh/core';
import { client, errorText } from './api';
import { STATUS } from './labels';

export function Badge({ status }: { status: string }) {
  const s = STATUS[status] ?? { label: status, tone: 'muted', help: '' };
  return <span className={`badge ${s.tone}`} title={s.help}>{s.label}</span>;
}

export function ErrorBox({ error }: { error: unknown }) {
  if (!error) return null;
  if ((error as any)?.code === 'mfa_step_up_required') return <StepUp />;
  return <div className="error" role="alert">{errorText(error)}</div>;
}

/** Sensitive actions need a recent second factor: confirm here, then repeat the action. */
function StepUp() {
  const [code, setCode] = useState(''); const [done, setDone] = useState(false); const [err, setErr] = useState<unknown>(null);
  if (done) return <div className="ok" role="status">Đã xác nhận. Hãy thực hiện lại thao tác.</div>;
  return (
    <div className="error" role="alert">
      Thao tác này cần xác nhận bằng mã xác thực hai bước.
      <div className="row" style={{ marginTop: '.4rem' }}>
        <input aria-label="Mã xác thực" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={e => setCode(e.target.value)} style={{ maxWidth: 160 }} />
        <button type="button" onClick={async () => { try { await client.auth.mfaVerify(code); setDone(true); } catch (e) { setErr(e); } }}>Xác nhận</button>
      </div>
      {!!err && <div>{errorText(err)}</div>}
    </div>
  );
}

/** Form field: the control is nested in its <label>, so the label is always programmatically associated. */
export function F({ label, children }: { label: ReactNode; children: ReactNode }) {
  return <label className="f"><span className="f-label">{label}</span>{children}</label>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}

/** Load data with loading/error state; `reload` re-runs the loader. */
export function useLoad<T>(loader: () => Promise<T>, deps: unknown[]): { data: T | undefined; error: unknown; loading: boolean; reload: () => void } {
  const [state, setState] = useState<{ data?: T; error?: unknown; loading: boolean }>({ loading: true });
  const [n, setN] = useState(0);
  useEffect(() => {
    let alive = true;
    setState(s => ({ ...s, loading: true }));
    loader().then(data => alive && setState({ data, loading: false }), error => alive && setState({ error, loading: false }));
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, n]);
  return { data: state.data, error: state.error, loading: state.loading, reload: useCallback(() => setN(x => x + 1), []) };
}

/** Run an action with busy + error state. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const run = useCallback(async (fn: () => Promise<unknown>) => {
    setBusy(true); setError(null);
    try { await fn(); return true; } catch (e) { setError(e); return false; } finally { setBusy(false); }
  }, []);
  return { busy, error, run, setError };
}

/** Confirmation dialog for destructive or consequential actions. */
export function Confirm({ open, title, children, confirmLabel = 'Đồng ý', danger, onConfirm, onCancel }: {
  open: boolean; title: string; children: ReactNode; confirmLabel?: string; danger?: boolean; onConfirm: () => void; onCancel: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current; if (!d) return; if (open && !d.open) d.showModal(); if (!open && d.open) d.close(); }, [open]);
  return (
    <dialog ref={ref} onCancel={onCancel} aria-labelledby="confirm-title">
      <h2 id="confirm-title">{title}</h2>
      <div>{children}</div>
      <div className="row" style={{ marginTop: '1rem', justifyContent: 'flex-end' }}>
        <button className="secondary" onClick={onCancel}>Huỷ</button>
        <button className={danger ? 'danger' : ''} onClick={onConfirm}>{confirmLabel}</button>
      </div>
    </dialog>
  );
}

/** Editor for a genealogical date with calendar, precision, qualifier and original text. */
export function DateInput({ value, onChange }: { value: HistoricalDate; onChange: (d: HistoricalDate) => void }) {
  const num = (s: string) => (s === '' ? null : Number(s));
  return (
    <div className="grid2">
      <div>
        <F label={<>Lịch</>}>
        <select value={value.calendar} onChange={e => onChange({ ...value, calendar: e.target.value as any, leap: false })}>
          <option value="SOLAR">Dương lịch</option><option value="LUNAR">Âm lịch</option>
        </select></F>
      </div>
      <div>
        <F label={<>Mức chắc chắn của ngày</>}>
        <select value={value.qualifier} onChange={e => onChange({ ...value, qualifier: e.target.value as any })}>
          <option value="EXACT">Chính xác</option><option value="ABOUT">Khoảng</option><option value="BEFORE">Trước</option><option value="AFTER">Sau</option>
        </select></F>
      </div>
      <div className="row" style={{ flexWrap: 'nowrap' }}>
        <div><F label={<>Ngày</>}><input inputMode="numeric" value={value.day ?? ''} onChange={e => onChange({ ...value, day: num(e.target.value) })} /></F></div>
        <div><F label={<>Tháng</>}><input inputMode="numeric" value={value.month ?? ''} onChange={e => onChange({ ...value, month: num(e.target.value) })} /></F></div>
        <div><F label={<>Năm</>}><input inputMode="numeric" required value={value.year || ''} onChange={e => onChange({ ...value, year: Number(e.target.value) })} /></F></div>
      </div>
      {value.calendar === 'LUNAR' && (
        <label style={{ display: 'flex', alignItems: 'center' }}>
          <input type="checkbox" checked={!!value.leap} onChange={e => onChange({ ...value, leap: e.target.checked })} /> Tháng nhuận
        </label>
      )}
      <div style={{ gridColumn: '1 / -1' }}>
        <F label={<>Ghi đúng như nguồn <span className="hint">(không bắt buộc, ví dụ "mùng 3 tháng Chạp năm Canh Ngọ")</span></>}>
        <input value={value.original ?? ''} onChange={e => onChange({ ...value, original: e.target.value || null })} /></F>
      </div>
    </div>
  );
}
