import { createContext, useContext, type ReactElement } from 'react';
import { client } from '../api';
import { permissionView } from '@fh/client';
import type { Branch, ClanMe } from '@fh/contracts';
import { ROLE_LABEL } from '../labels';
import { href } from '../router';
import { ErrorBox, useLoad } from '../ui';
import { PersonList, PersonPage } from './persons';
import { TreePage } from './tree';
import { Memorials, Graves, Media, Notes } from './heritage';
import { Review, Admin, Audit } from './governance';

export type { Branch };
export type ClanInfo = ClanMe;
interface Ctx { clanId: string; info: ClanInfo; branches: Branch[]; reloadBranches: () => void; base: string;
  /** UI hint only: whether the user holds `action` at a branch (or anywhere if branchId is undefined). */
  can: (action: string, branchId?: string | null) => boolean; branchName: (id: string | null) => string }
const ClanCtx = createContext<Ctx | null>(null);
export const useClan = () => useContext(ClanCtx)!;

export function ClanShell({ clanId, rest }: { clanId: string; rest: string[] }) {
  const info = useLoad(() => client.clans.me(clanId), [clanId]);
  const branches = useLoad(() => client.clans.branches(clanId), [clanId]);
  if (info.error) return <main><ErrorBox error={info.error} /><a href={href('/')}>Về danh sách dòng họ</a></main>;
  if (!info.data || !branches.data) return <main><p>Đang tải…</p></main>;
  // Permission hints come from the shared client logic; the server enforces every action.
  const { can, branchName } = permissionView(info.data, branches.data);
  const base = `/clans/${clanId}`;
  const ctx: Ctx = { clanId, info: info.data, branches: branches.data, reloadBranches: branches.reload, base, can, branchName };

  const [section = '', id] = rest;
  const tabs: Array<[string, string, boolean]> = [
    ['', 'Thành viên', true], ['tree', 'Cây gia phả', true], ['memorials', 'Ngày giỗ', true], ['graves', 'Mộ phần', true],
    ['media', 'Tư liệu', can('media.read')], ['notes', 'Sổ tay riêng', true], ['review', 'Duyệt', can('claim.review')],
    ['admin', 'Quản lý & phân quyền', can('invite.create') || can('branch.manage') || can('grant.create')], ['audit', 'Nhật ký', can('audit.read', null)],
  ];
  let page: ReactElement;
  switch (section) {
    case 'person': page = <PersonPage personId={id!} key={id} />; break;
    case 'tree': page = <TreePage personId={id} />; break;
    case 'memorials': page = <Memorials />; break;
    case 'graves': page = <Graves />; break;
    case 'media': page = <Media />; break;
    case 'notes': page = <Notes />; break;
    case 'review': page = <Review />; break;
    case 'admin': page = <Admin />; break;
    case 'audit': page = <Audit />; break;
    default: page = <PersonList />;
  }
  return (
    <ClanCtx.Provider value={ctx}>
      <nav className="tabs" aria-label="Mục">
        <strong style={{ alignSelf: 'center', marginRight: '.5rem' }}>{info.data.clan.name}</strong>
        {tabs.filter(t => t[2]).map(([s, label]) => (
          <a key={s} href={href(`${base}${s ? '/' + s : ''}`)} className={section === s || (s === 'tree' && section === 'tree') ? 'active' : ''}
            aria-current={section === s ? 'page' : undefined}>{label}</a>
        ))}
      </nav>
      <main>
        <p className="perm">Quyền của bạn: {info.data.roles.map(r => `${ROLE_LABEL[r.role]} · ${branchName(r.branchId)}`).join('; ')}</p>
        {page}
      </main>
    </ClanCtx.Provider>
  );
}
