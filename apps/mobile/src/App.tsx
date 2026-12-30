/**
 * Gia Phả mobile (Expo / React Native). First vertical slice; uses the shared SDK for all API access,
 * validation messages, permission hints and tree layout. No business rules are implemented here:
 * the server authorises every request.
 */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { ActivityIndicator, Alert, Pressable, SafeAreaView, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import * as SecureStore from 'expo-secure-store';
import * as Linking from 'expo-linking';
import * as ImagePicker from 'expo-image-picker';
import * as Location from 'expo-location';
import * as Notifications from 'expo-notifications';
import Constants from 'expo-constants';
import {
  ApiError, FIELD_LABEL, ROLE_LABEL, SEX_LABEL, STATUS, TREE_LAYOUT as L, formatValue, layoutTree, messageFor, permissionView,
  type ApiClient, type FetchLike,
} from '@fh/client';
import type { Branch, ClanMe, ClanSummary, Person } from '@fh/contracts';
import { SERVER_KEY, checkServer, inviteTokenFrom, nativeClient, normaliseServerUrl, reminderSchedule, secureKeyValue } from './logic';

const secure = secureKeyValue(SecureStore);
const VERSION = Constants.expoConfig?.version ?? '0.1.0';
const DEFAULT_SERVER = (Constants.expoConfig?.extra as any)?.apiUrl ?? '';

type Screen =
  | { name: 'clans' } | { name: 'clan'; clanId: string } | { name: 'person'; clanId: string; personId: string }
  | { name: 'tree'; clanId: string; personId: string } | { name: 'invite'; token: string } | { name: 'settings' };

const errText = (e: unknown) => (e instanceof ApiError ? e.message : messageFor('network_error'));

export default function App() {
  const [server, setServer] = useState<string | null | undefined>(undefined);
  const [signedIn, setSignedIn] = useState<boolean | undefined>(undefined);
  const [compat, setCompat] = useState<string | null>(null);
  const [stack, setStack] = useState<Screen[]>([{ name: 'clans' }]);
  const [pendingInvite, setPendingInvite] = useState<string | null>(null);

  const api = useMemo(() => server ? nativeClient({
    baseUrl: server, fetch: fetch as unknown as FetchLike, secure, clientId: `mobile/${VERSION}`,
    onSignedOut: () => setSignedIn(false),
  }) : null, [server]);

  useEffect(() => { void secure.get(SERVER_KEY).then(s => setServer(s ?? (DEFAULT_SERVER || null))); }, []);
  useEffect(() => {
    if (!api) return;
    void checkServer(api).then(c => setCompat(c.ok ? null : c.reason));
    void api.auth.me().then(() => setSignedIn(true), () => setSignedIn(false));
  }, [api]);
  // Deep links: giapha://invite/<token>
  const url = Linking.useURL();
  useEffect(() => { const t = url ? inviteTokenFrom(url) : null; if (t) setPendingInvite(t); }, [url]);
  useEffect(() => { if (signedIn && pendingInvite) { setStack(s => [...s, { name: 'invite', token: pendingInvite }]); setPendingInvite(null); } }, [signedIn, pendingInvite]);

  const push = useCallback((s: Screen) => setStack(x => [...x, s]), []);
  const back = useCallback(() => setStack(x => (x.length > 1 ? x.slice(0, -1) : x)), []);
  const top = stack[stack.length - 1]!;

  if (server === undefined || (api && signedIn === undefined)) return <Center><ActivityIndicator size="large" /></Center>;
  if (!server || !api) return <ServerSetup onSave={async s => { await secure.set(SERVER_KEY, s); setServer(s); }} />;
  if (compat === 'upgrade_required') return <Center><Text style={st.h1}>Cần cập nhật ứng dụng</Text><Text style={st.p}>Máy chủ yêu cầu phiên bản ứng dụng mới hơn. Hãy cập nhật từ cửa hàng ứng dụng.</Text></Center>;
  if (!signedIn) return <SignIn api={api} server={server} onChangeServer={() => setServer(null)} onDone={() => setSignedIn(true)} />;

  return (
    <SafeAreaView style={st.root}>
      <StatusBar style="light" />
      <View style={st.header}>
        {stack.length > 1 ? <Btn label="‹ Quay lại" onPress={back} light /> : <Text style={st.headerTitle}>Gia Phả</Text>}
        <Btn label="Cài đặt" onPress={() => push({ name: 'settings' })} light />
      </View>
      {compat === 'unreachable' && <Text style={st.warn}>Không kết nối được máy chủ. Kiểm tra mạng.</Text>}
      <ScrollView contentContainerStyle={st.body}>
        {top.name === 'clans' && <Clans api={api} open={id => push({ name: 'clan', clanId: id })} onInvite={t => push({ name: 'invite', token: t })} />}
        {top.name === 'clan' && <Clan api={api} clanId={top.clanId} open={pid => push({ name: 'person', clanId: top.clanId, personId: pid })} />}
        {top.name === 'person' && <PersonScreen api={api} clanId={top.clanId} personId={top.personId} openTree={() => push({ name: 'tree', clanId: top.clanId, personId: top.personId })} open={pid => push({ name: 'person', clanId: top.clanId, personId: pid })} />}
        {top.name === 'tree' && <Tree api={api} clanId={top.clanId} personId={top.personId} open={pid => push({ name: 'person', clanId: top.clanId, personId: pid })} />}
        {top.name === 'invite' && <Invite api={api} token={top.token} done={clanId => setStack([{ name: 'clans' }, { name: 'clan', clanId }])} />}
        {top.name === 'settings' && <Settings api={api} server={server} signOut={async () => { await api.auth.logout().catch(() => undefined); setSignedIn(false); setStack([{ name: 'clans' }]); }} />}
      </ScrollView>
    </SafeAreaView>
  );
}

// ---- small UI kit (large text, 48dp touch targets) ----------------------------------------------
function Center({ children }: { children: ReactNode }) { return <SafeAreaView style={[st.root, st.center]}>{children}</SafeAreaView>; }
function Btn({ label, onPress, light, secondary, danger, disabled }: { label: string; onPress: () => void; light?: boolean; secondary?: boolean; danger?: boolean; disabled?: boolean }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={disabled} onPress={onPress}
      style={({ pressed }) => [st.btn, light && st.btnLight, secondary && st.btnSecondary, danger && st.btnDanger, (pressed || disabled) && { opacity: 0.6 }]}>
      <Text style={[st.btnText, light && { color: '#fff' }, secondary && { color: '#7a2e1d' }]}>{label}</Text>
    </Pressable>
  );
}
function Field({ label, ...p }: { label: string } & React.ComponentProps<typeof TextInput>) {
  return <View style={{ marginBottom: 12 }}><Text style={st.label}>{label}</Text><TextInput accessibilityLabel={label} style={st.input} placeholderTextColor="#777" {...p} /></View>;
}
function Err({ e }: { e: unknown }) { return e ? <Text accessibilityRole="alert" style={st.error}>{errText(e)}</Text> : null; }
function Badge({ status }: { status: string }) { const s = STATUS[status]; return <Text style={st.badge}>{s?.label ?? status}</Text>; }
function useLoad<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [s, set] = useState<{ data?: T; error?: unknown; loading: boolean }>({ loading: true });
  const [n, setN] = useState(0);
  useEffect(() => { let on = true; set(x => ({ ...x, loading: true })); fn().then(d => on && set({ data: d, loading: false }), e => on && set({ error: e, loading: false })); return () => { on = false; }; }, [...deps, n]); // eslint-disable-line
  return { ...s, reload: () => setN(x => x + 1) };
}

// ---- screens --------------------------------------------------------------------------------------
function ServerSetup({ onSave }: { onSave: (s: string) => void }) {
  const [v, setV] = useState('');
  const [err, setErr] = useState<string | null>(null);
  return (
    <Center>
      <Text style={st.h1}>Máy chủ gia phả</Text>
      <Text style={st.p}>Nhập địa chỉ trang gia phả của dòng họ (ví dụ https://giapha.example.vn).</Text>
      <Field label="Địa chỉ máy chủ" value={v} onChangeText={setV} autoCapitalize="none" keyboardType="url" />
      {err && <Text style={st.error}>{err}</Text>}
      <Btn label="Tiếp tục" onPress={() => { const s = normaliseServerUrl(v, __DEV__); if (s) onSave(s); else setErr('Địa chỉ phải bắt đầu bằng https://'); }} />
    </Center>
  );
}

function SignIn({ api, server, onDone, onChangeServer }: { api: ApiClient; server: string; onDone: () => void; onChangeServer: () => void }) {
  const [email, setEmail] = useState(''); const [password, setPassword] = useState('');
  const [challenge, setChallenge] = useState<string | null>(null); const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<unknown>(null);
  const run = async (fn: () => Promise<void>) => { setBusy(true); setErr(null); try { await fn(); } catch (e) { setErr(e); } finally { setBusy(false); } };
  return (
    <Center>
      <ScrollView contentContainerStyle={st.body}>
        <Text style={st.h1}>{challenge ? 'Xác thực hai bước' : 'Đăng nhập'}</Text>
        <Text style={st.hint}>{server}</Text>
        {challenge ? (
          <>
            <Field label="Mã 6 số hoặc mã khôi phục" value={code} onChangeText={setCode} autoCapitalize="none" autoCorrect={false} autoComplete="one-time-code" />
            <Btn label="Xác nhận" disabled={busy} onPress={() => run(async () => { await api.auth.loginMfa({ challenge, code }); onDone(); })} />
          </>
        ) : (
          <>
            <Field label="Email" value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" autoComplete="email" />
            <Field label="Mật khẩu" value={password} onChangeText={setPassword} secureTextEntry autoComplete="password" />
            <Btn label="Đăng nhập" disabled={busy} onPress={() => run(async () => { const r = await api.auth.login({ email, password }); if ('mfaRequired' in r) setChallenge(r.challenge); else onDone(); })} />
            <Btn label="Đổi máy chủ" secondary onPress={onChangeServer} />
          </>
        )}
        <Err e={err} />
        <Text style={st.hint}>Chưa có tài khoản? Hãy mở lời mời người thân gửi cho bạn hoặc đăng ký trên trang web.</Text>
      </ScrollView>
    </Center>
  );
}

function Clans({ api, open, onInvite }: { api: ApiClient; open: (id: string) => void; onInvite: (t: string) => void }) {
  const clans = useLoad<ClanSummary[]>(() => api.clans.list(), []);
  const [link, setLink] = useState('');
  return (
    <View>
      <Text style={st.h1}>Dòng họ của bạn</Text>
      <Err e={clans.error} />
      {clans.loading && <ActivityIndicator />}
      {clans.data?.length === 0 && <Text style={st.p}>Bạn chưa tham gia dòng họ nào.</Text>}
      {clans.data?.map(c => (
        <Pressable key={c.id} accessibilityRole="button" onPress={() => open(c.id)} style={st.card}>
          <Text style={st.h2}>{c.name}</Text>
          <Text style={st.hint}>{c.roles.map(r => ROLE_LABEL[r.role] + (r.branchId ? ' (một chi)' : '')).join(', ')}</Text>
        </Pressable>
      ))}
      <View style={st.card}>
        <Text style={st.h2}>Có lời mời?</Text>
        <Field label="Dán liên kết lời mời" value={link} onChangeText={setLink} autoCapitalize="none" />
        <Btn label="Mở lời mời" onPress={() => { const t = inviteTokenFrom(link); if (t) onInvite(t); else Alert.alert('Liên kết không hợp lệ'); }} />
      </View>
    </View>
  );
}

function Clan({ api, clanId, open }: { api: ApiClient; clanId: string; open: (pid: string) => void }) {
  const info = useLoad<[ClanMe, Branch[]]>(() => Promise.all([api.clans.me(clanId), api.clans.branches(clanId)]), [clanId]);
  const [q, setQ] = useState(''); const [branch, setBranch] = useState<string | null | undefined>(undefined);
  const persons = useLoad<Person[]>(() => api.persons.search(clanId, { q, limit: 50 }), [clanId, q]);
  if (!info.data) return <><Err e={info.error} />{info.loading && <ActivityIndicator />}</>;
  const [me, branches] = info.data;
  const view = permissionView(me, branches);
  const shown = (persons.data ?? []).filter(p => branch === undefined || p.branchId === branch);
  return (
    <View>
      <Text style={st.h1}>{me.clan.name}</Text>
      <Text style={st.hint}>Quyền của bạn: {me.roles.map(r => `${ROLE_LABEL[r.role]} · ${view.branchName(r.branchId)}`).join('; ')}</Text>
      <Text style={st.label}>Chi</Text>
      <View style={st.row}>
        <Chip label="Tất cả" on={branch === undefined} onPress={() => setBranch(undefined)} />
        {branches.map(b => <Chip key={b.id} label={b.name} on={branch === b.id} onPress={() => setBranch(b.id)} />)}
      </View>
      <Field label="Tìm theo tên" value={q} onChangeText={setQ} />
      <Err e={persons.error} />
      {shown.map(p => (
        <Pressable key={p.id} accessibilityRole="button" onPress={() => open(p.id)} style={st.listItem}>
          <Text style={st.p}>{p.fullName} {p.private ? '🔒' : ''}</Text>
          <Text style={st.hint}>{SEX_LABEL[p.sex]} · {view.branchName(p.branchId)}{p.isDeceased ? ' · đã mất' : ''}</Text>
        </Pressable>
      ))}
      {persons.data?.length === 0 && <Text style={st.p}>Không tìm thấy ai.</Text>}
    </View>
  );
}
function Chip({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityState={{ selected: on }} onPress={onPress} style={[st.chip, on && st.chipOn]}><Text style={[st.p, on && { color: '#fff' }]}>{label}</Text></Pressable>;
}

function PersonScreen({ api, clanId, personId, openTree, open }: { api: ApiClient; clanId: string; personId: string; openTree: () => void; open: (pid: string) => void }) {
  const d = useLoad(() => Promise.all([api.persons.get(clanId, personId), api.persons.facts(clanId, personId), api.persons.relationships(clanId, personId), api.persons.memorial(clanId, personId), api.clans.me(clanId), api.clans.branches(clanId)]), [personId]);
  const names = useLoad(async () => {
    const ids = new Set((d.data?.[2] ?? []).flatMap(r => [r.personA, r.personB]));
    const out: Record<string, string> = {};
    await Promise.all([...ids].map(async id => { try { out[id] = (await api.persons.get(clanId, id)).fullName; } catch { out[id] = '?'; } }));
    return out;
  }, [d.data]);
  const [msg, setMsg] = useState<string | null>(null); const [err, setErr] = useState<unknown>(null);
  if (!d.data) return <><Err e={d.error} />{d.loading && <ActivityIndicator />}</>;
  const [p, facts, rels, memorial, me, branches] = d.data;
  const view = permissionView(me, branches);

  const addPhoto = async (camera: boolean) => {
    setErr(null); setMsg(null);
    const perm = camera ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) { setMsg('Bạn chưa cho phép truy cập. Có thể bật lại trong Cài đặt của điện thoại.'); return; }
    const r = camera ? await ImagePicker.launchCameraAsync({ quality: 0.85, exif: false }) : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.85, exif: false });
    if (r.canceled || !r.assets[0]) return;
    try {
      const blob = await (await fetch(r.assets[0].uri)).blob();
      await api.media.upload(clanId, blob, { personId, filename: r.assets[0].fileName ?? 'anh.jpg', title: 'Ảnh từ điện thoại' });
      setMsg('Đã tải ảnh lên.');
    } catch (e) { setErr(e); }
  };
  const recordGrave = async () => {
    setErr(null); setMsg(null);
    const perm = await Location.requestForegroundPermissionsAsync();
    if (!perm.granted) { setMsg('Cần quyền vị trí để ghi toạ độ mộ.'); return; }
    try {
      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
      await api.graves.create(clanId, { personIds: [personId], branchId: p.branchId, latitude: pos.coords.latitude, longitude: pos.coords.longitude,
        accuracyM: Math.round(pos.coords.accuracy ?? 0), locationVisibility: 'RESTRICTED' });
      setMsg('Đã ghi vị trí mộ (chỉ người có quyền thấy vị trí chính xác).');
    } catch (e) { setErr(e); }
  };

  return (
    <View>
      <Text style={st.h1}>{p.fullName}</Text>
      <Text style={st.hint}>{SEX_LABEL[p.sex]} · {view.branchName(p.branchId)}{p.isDeceased ? ' · đã mất' : ''} {p.private ? '· Riêng tư' : ''}</Text>
      <Btn label="Xem cây gia phả" onPress={openTree} />
      <Text style={st.h2}>Thông tin</Text>
      {Object.keys(facts).length === 0 && <Text style={st.p}>Chưa có thông tin chính thức.</Text>}
      {Object.entries(facts).map(([field, f]) => (
        <View key={field} style={st.listItem}>
          <Text style={st.label}>{FIELD_LABEL[field]}</Text>
          <Text style={st.p}>{f!.official ? formatValue(field, f!.official.value) : 'Chưa có giá trị chính thức'} <Badge status={f!.state} /></Text>
        </View>
      ))}
      {memorial && <Text style={st.p}>Ngày giỗ: {memorial.lunarDay}/{memorial.lunarMonth}{memorial.lunarLeap ? ' nhuận' : ''} âm lịch{memorial.next[0] ? ` · lần tới ${memorial.next[0].solarDate.split('-').reverse().join('/')}` : ''}</Text>}
      <Text style={st.h2}>Quan hệ</Text>
      {rels.map(r => {
        const other = r.personA === p.id ? r.personB : r.personA;
        const label = r.type === 'SPOUSE' ? 'Vợ/chồng' : r.personA === p.id ? 'Con' : 'Cha/mẹ';
        return <Pressable key={r.id} accessibilityRole="button" onPress={() => open(other)} style={st.listItem}><Text style={st.p}>{label}: {names.data?.[other] ?? '…'}</Text></Pressable>;
      })}
      {!p.private && view.can('media.upload', p.branchId) && (
        <View style={st.row}><Btn label="Chụp ảnh" onPress={() => addPhoto(true)} /><Btn label="Chọn ảnh" onPress={() => addPhoto(false)} /></View>
      )}
      {!p.private && view.can('person.edit', p.branchId) && <Btn label="Ghi vị trí mộ tại đây" onPress={recordGrave} />}
      {msg && <Text style={st.ok}>{msg}</Text>}
      <Err e={err} />
    </View>
  );
}

function Tree({ api, clanId, personId, open }: { api: ApiClient; clanId: string; personId: string; open: (pid: string) => void }) {
  const t = useLoad(async () => layoutTree(await api.persons.ancestors(clanId, personId, 4), await api.persons.descendants(clanId, personId, 4)), [personId]);
  if (!t.data) return <><Err e={t.error} />{t.loading && <ActivityIndicator />}</>;
  const pos = new Map(t.data.nodes.map(n => [n.id, n]));
  return (
    <ScrollView horizontal>
      {/* Drawn with plain Views (orthogonal connectors): no SVG dependency, and every node is a native accessible button. */}
      <View style={{ width: t.data.width, height: t.data.height }} accessibilityLabel="Sơ đồ gia phả">
        {t.data.edges.map(e => {
          const a = pos.get(e.parentId), b = pos.get(e.childId);
          if (!a || !b) return null;
          const dashed = e.subtype !== 'BIOLOGICAL' || e.certainty === 'UNCERTAIN' || e.certainty === 'DISPUTED';
          const line = { position: 'absolute' as const, borderColor: dashed ? '#8a5a00' : '#5c534d', borderStyle: dashed ? 'dashed' as const : 'solid' as const };
          const ax = a.x + L.nodeWidth / 2, bx = b.x + L.nodeWidth / 2;
          const top = a.y + L.nodeHeight, mid = top + (b.y - top) / 2;
          const k = e.parentId + e.childId;
          return [
            <View key={k + 'a'} style={[line, { left: ax - 1, top, height: mid - top, borderLeftWidth: 2 }]} />,
            <View key={k + 'b'} style={[line, { left: Math.min(ax, bx) - 1, top: mid - 1, width: Math.abs(bx - ax) + 2, borderTopWidth: 2 }]} />,
            <View key={k + 'c'} style={[line, { left: bx - 1, top: mid, height: b.y - mid, borderLeftWidth: 2 }]} />,
          ];
        })}
        {t.data.nodes.map(n => {
          const self = n.id === personId;
          return (
            <Pressable key={n.id} onPress={() => open(n.id)} accessibilityRole="button" accessibilityLabel={n.fullName}
              style={{ position: 'absolute', left: n.x, top: n.y, width: L.nodeWidth, height: L.nodeHeight, borderRadius: 8, borderWidth: 1,
                borderColor: '#7a2e1d', backgroundColor: self ? '#7a2e1d' : '#f3f0ea', alignItems: 'center', justifyContent: 'center', padding: 4 }}>
              <Text numberOfLines={2} style={{ fontSize: 14, fontWeight: 'bold', textAlign: 'center', color: self ? '#fff' : '#1f1a17' }}>{n.fullName}</Text>
            </Pressable>
          );
        })}
      </View>
    </ScrollView>
  );
}

function Invite({ api, token, done }: { api: ApiClient; token: string; done: (clanId: string) => void }) {
  const pv = useLoad(() => api.invitations.preview(token), [token]);
  const [err, setErr] = useState<unknown>(null);
  if (!pv.data) return <><Err e={pv.error} />{pv.loading && <ActivityIndicator />}</>;
  const i = pv.data;
  return (
    <View>
      <Text style={st.h1}>Lời mời tham gia gia phả</Text>
      <Text style={st.p}>{i.inviterName} mời bạn tham gia {i.clanName}{i.branchName ? ` (chi ${i.branchName})` : ''} với vai trò {ROLE_LABEL[i.role]}.</Text>
      {i.message ? <Text style={st.p}>“{i.message}”</Text> : null}
      {i.status !== 'PENDING' ? <Text style={st.error}>Lời mời không còn hiệu lực.</Text> : (
        <View style={st.row}>
          <Btn label="Nhận lời mời" onPress={async () => { try { done((await api.invitations.accept({ token, linkPerson: true })).clanId); } catch (e) { setErr(e); } }} />
          <Btn label="Từ chối" danger onPress={async () => { try { await api.invitations.decline(token); pv.reload(); } catch (e) { setErr(e); } }} />
        </View>
      )}
      <Err e={err} />
    </View>
  );
}

function Settings({ api, server, signOut }: { api: ApiClient; server: string; signOut: () => void }) {
  const me = useLoad(() => api.auth.me(), []);
  const sessions = useLoad(() => api.auth.sessions(), []);
  const [msg, setMsg] = useState<string | null>(null); const [err, setErr] = useState<unknown>(null);
  const scheduleReminders = async () => {
    setErr(null);
    const perm = await Notifications.requestPermissionsAsync();
    if (!perm.granted) { setMsg('Chưa được phép gửi thông báo. Bạn vẫn có thể nhận nhắc qua email.'); return; }
    try {
      await Notifications.cancelAllScheduledNotificationsAsync();
      let n = 0;
      for (const c of await api.clans.list()) {
        for (const r of reminderSchedule(await api.memorials.upcoming(c.id, { days: 60 }), 3)) {
          await Notifications.scheduleNotificationAsync({ identifier: r.id, content: { title: r.title, body: r.body }, trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: r.at } });
          n++;
        }
      }
      setMsg(`Đã đặt ${n} lời nhắc ngày giỗ trong 60 ngày tới (trên điện thoại này).`);
    } catch (e) { setErr(e); }
  };
  return (
    <View>
      <Text style={st.h1}>Cài đặt</Text>
      {me.data && <Text style={st.p}>{me.data.displayName} · {me.data.email}{me.data.mfaEnabled ? ' · xác thực hai bước: bật' : ''}</Text>}
      <Text style={st.hint}>Máy chủ: {server} · Phiên bản {VERSION}</Text>
      <Btn label="Nhắc ngày giỗ trên điện thoại" onPress={scheduleReminders} />
      <Text style={st.h2}>Thiết bị đang đăng nhập</Text>
      {sessions.data?.map(s => (
        <View key={s.id} style={st.listItem}>
          <Text style={st.p}>{s.clientLabel || s.kind}{s.current ? ' (thiết bị này)' : ''}</Text>
          {!s.current && <Btn label="Đăng xuất thiết bị" danger onPress={async () => { try { await api.auth.revokeSession(s.id); sessions.reload(); } catch (e) { setErr(e); } }} />}
        </View>
      ))}
      {msg && <Text style={st.ok}>{msg}</Text>}
      <Err e={err || sessions.error} />
      <Btn label="Đăng xuất" danger onPress={signOut} />
    </View>
  );
}

const st = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#fbf8f3' },
  center: { justifyContent: 'center', padding: 20 },
  header: { backgroundColor: '#7a2e1d', flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 8 },
  headerTitle: { color: '#fff', fontSize: 20, fontWeight: '700' },
  body: { padding: 16, gap: 8 },
  h1: { fontSize: 26, fontWeight: '700', color: '#1f1a17', marginBottom: 8 },
  h2: { fontSize: 21, fontWeight: '700', color: '#1f1a17', marginTop: 12 },
  p: { fontSize: 18, color: '#1f1a17', lineHeight: 26 },
  hint: { fontSize: 15, color: '#5c534d' },
  label: { fontSize: 17, fontWeight: '600', color: '#1f1a17', marginBottom: 4 },
  input: { fontSize: 18, borderWidth: 1, borderColor: '#d9d0c7', borderRadius: 8, paddingHorizontal: 12, minHeight: 48, backgroundColor: '#fff', color: '#1f1a17' },
  btn: { backgroundColor: '#7a2e1d', borderRadius: 8, minHeight: 48, paddingHorizontal: 16, justifyContent: 'center', alignItems: 'center', marginVertical: 4 },
  btnLight: { backgroundColor: 'transparent', borderWidth: 1, borderColor: 'rgba(255,255,255,0.7)' },
  btnSecondary: { backgroundColor: '#fff', borderWidth: 1, borderColor: '#7a2e1d' },
  btnDanger: { backgroundColor: '#a3261b' },
  btnText: { color: '#fff', fontSize: 18, fontWeight: '600' },
  card: { backgroundColor: '#fff', borderColor: '#d9d0c7', borderWidth: 1, borderRadius: 10, padding: 14, marginVertical: 6 },
  listItem: { paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#d9d0c7', minHeight: 48 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { borderWidth: 1, borderColor: '#7a2e1d', borderRadius: 999, paddingHorizontal: 14, minHeight: 44, justifyContent: 'center' },
  chipOn: { backgroundColor: '#7a2e1d' },
  error: { color: '#7a1b12', backgroundColor: '#fde8e6', padding: 10, borderRadius: 8, fontSize: 17 },
  ok: { color: '#1e4d2b', backgroundColor: '#e6f4ea', padding: 10, borderRadius: 8, fontSize: 17 },
  warn: { color: '#7a1b12', backgroundColor: '#fde8e6', padding: 8, fontSize: 16 },
  badge: { fontSize: 14, color: '#1e6b3a', fontWeight: '700' },
});
