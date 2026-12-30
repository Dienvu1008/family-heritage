/**
 * API client. Same-origin requests with the HttpOnly session cookie; the CSRF header is always sent.
 * Errors are mapped to plain Vietnamese messages for non-technical users.
 */
export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}

const MESSAGES: Record<string, string> = {
  unauthenticated: 'Bạn cần đăng nhập lại.',
  invalid_credentials: 'Email hoặc mật khẩu không đúng.',
  email_taken: 'Email này đã được đăng ký.',
  forbidden: 'Bạn không có quyền thực hiện việc này.',
  not_found: 'Không tìm thấy, hoặc bạn không có quyền xem.',
  validation_failed: 'Thông tin nhập chưa hợp lệ. Vui lòng kiểm tra lại.',
  rate_limited: 'Bạn thao tác quá nhanh. Vui lòng thử lại sau ít phút.',
  relationship_cycle: 'Không thể thêm: một người không thể là tổ tiên của chính mình.',
  self_relationship: 'Không thể nối một người với chính họ.',
  duplicate_relationship: 'Quan hệ này đã tồn tại.',
  too_many_biological_parents: 'Một người chỉ có tối đa hai cha mẹ ruột. Hãy chọn loại quan hệ khác (nuôi, kế...).',
  private_person_in_relationship: 'Không thể nối với hồ sơ riêng tư. Hãy chia sẻ hồ sơ trước.',
  person_is_private: 'Hồ sơ này đang ở chế độ riêng tư.',
  invalid_date: 'Ngày tháng không tồn tại hoặc không hợp lệ.',
  last_clan_admin: 'Dòng họ phải còn ít nhất một quản trị viên.',
  invitation_used: 'Lời mời này đã được sử dụng.',
  invitation_expired: 'Lời mời đã hết hạn.',
  invitation_revoked: 'Lời mời đã bị thu hồi.',
  invitation_declined: 'Lời mời đã bị từ chối.',
  invitation_not_found: 'Lời mời không tồn tại.',
  inviter_lost_authority: 'Người mời không còn quyền mời bạn. Hãy xin lời mời mới.',
  email_mismatch: 'Lời mời này dành cho một địa chỉ email khác.',
  unsupported_media_type: 'Loại tệp không được hỗ trợ. Hãy dùng ảnh, PDF, âm thanh hoặc video.',
  no_official_death_date: 'Chưa có ngày mất chính thức để tính ngày giỗ.',
  death_date_not_exact: 'Cần ngày mất chính xác (đủ ngày, tháng) để tính ngày giỗ.',
  reset_token_invalid: 'Liên kết đặt lại mật khẩu không còn hiệu lực.',
  illegal_transition: 'Không thể chuyển trạng thái này.',
  already_linked: 'Hồ sơ hoặc tài khoản đã được liên kết.',
  verified_account_not_found: 'Không có tài khoản nào đã xác nhận email này. Hãy gửi lời mời thay vì giao quyền trực tiếp.',
  email_not_verified: 'Bạn cần xác nhận địa chỉ email trước khi nhận lời mời này.',
  verification_token_invalid: 'Liên kết xác nhận không còn hiệu lực. Hãy yêu cầu gửi lại.',
  relationship_conflict: 'Không thể thêm quan hệ này (trùng hoặc mâu thuẫn với quan hệ đã có).',
  conflict: 'Dữ liệu vừa được người khác thay đổi. Hãy tải lại trang và thử lại.',
  csrf_check_failed: 'Phiên làm việc không hợp lệ. Hãy tải lại trang.',
  internal_error: 'Đã có lỗi hệ thống. Vui lòng thử lại.',
};

export function errorText(e: unknown): string {
  if (e instanceof ApiError) return e.message;
  return 'Không kết nối được máy chủ. Kiểm tra mạng và thử lại.';
}

export async function api<T = any>(method: string, path: string, body?: unknown, raw?: { data: Blob; query?: string }): Promise<T> {
  const headers: Record<string, string> = { 'x-fh-csrf': '1' };
  let payload: BodyInit | undefined;
  if (raw) { headers['content-type'] = 'application/octet-stream'; payload = raw.data; }
  else if (body !== undefined) { headers['content-type'] = 'application/json'; payload = JSON.stringify(body); }
  const res = await fetch(path + (raw?.query ?? ''), { method, headers, body: payload, credentials: 'same-origin' });
  if (res.status === 204) return undefined as T;
  const ct = res.headers.get('content-type') ?? '';
  const data = ct.includes('json') ? await res.json() : await res.text();
  if (!res.ok) {
    const code = (data && data.error) || 'internal_error';
    throw new ApiError(res.status, code, MESSAGES[code] ?? (data?.message as string) ?? MESSAGES.internal_error!);
  }
  return data as T;
}

export const get = <T = any>(p: string) => api<T>('GET', p);
export const post = <T = any>(p: string, b?: unknown) => api<T>('POST', p, b ?? {});
export const put = <T = any>(p: string, b?: unknown) => api<T>('PUT', p, b ?? {});
export const patch = <T = any>(p: string, b?: unknown) => api<T>('PATCH', p, b ?? {});
export const del = <T = any>(p: string) => api<T>('DELETE', p);
